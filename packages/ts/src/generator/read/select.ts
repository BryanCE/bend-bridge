/**
 * Which functions are translated: the ones the app selects, the ones those call, and the signature of each.
 *
 * @module
 */
import { SignatureKind, SymbolFlags } from "typescript/async";
import type { Signature as TsSignature, Symbol as TsSymbol, Type } from "typescript/async";
import { ModifierFlags, getCombinedModifierFlags } from "typescript/ast";
import type { CallExpression, Expression, Identifier, Node, ParameterDeclaration, Statement, VariableDeclaration, VariableStatement } from "typescript/ast";
import { isArrowFunction, isExportAssignment, isExportDeclaration, isFunctionDeclaration, isIdentifier, isNamedExports, isPropertyAccessExpression, isSourceFile, isVariableDeclaration, isVariableDeclarationList, isVariableStatement } from "typescript/ast/is";
import type { K } from "@bend-bridge/core";
import { listed, type ProveEntry } from "../select.ts";
import type { SourceFile } from "../ts-project.ts";
import { NONE_STANDING } from "../type-parameters.ts";
import { constantIn, fixedIn } from "./constants.ts";
import { type Advice, type Context, emptyScope, final, type Found, type Param, type Signature, type Written } from "./context.ts";
import { absentIn, neverUndefined, noneOf } from "./optional.ts";
import { isSetType } from "./receivers.ts";
import { SET_PARAMETER, SET_RESULT } from "./sets.ts";
import { bare, isConst, isDefault, isExported, isTagged, moduleNamedAt, placeAt, strayTags } from "./syntax.ts";

/** Why a tag is refused on anything but a function that a file declares at its top level. */
const notNamed = (tag: string): Advice => [`@${tag} marks something that isn't a named function`, `put @${tag} on \`export function name(...)\` or \`export const name = (...) => ...\``];

/** The function that `declared`, one of the constants of `st`, is set to: `name = (...) => ...`, in parentheses or not; undefined for any other constant. */
const heldIn = ({ name, initializer }: VariableDeclaration, st: VariableStatement): Written | undefined => {
  const fn = initializer && bare(initializer);
  return isIdentifier(name) && fn && isArrowFunction(fn) ? { name, fn, st } : undefined;
};

/** The named functions a statement declares: `function name(...)`, or each one of a `const` ({@link heldIn}). */
const writtenIn = (st: Statement): readonly Written[] => {
  if (isFunctionDeclaration(st)) return st.name ? [{ name: st.name, fn: st, st }] : [];
  if (!isVariableStatement(st) || !isConst(st.declarationList)) return [];
  return st.declarationList.declarations.flatMap((declared) => heldIn(declared, st) ?? []);
};

/** The named function `declared` declares at the top level of its file, else undefined. */
const writtenAt = (declared: Node): Written | undefined => {
  const list = isVariableDeclaration(declared) && isVariableDeclarationList(declared.parent) ? declared.parent : undefined;
  const st = list ? list.parent : declared;
  if (!(isFunctionDeclaration(st) || isVariableStatement(st)) || !isSourceFile(st.parent)) return undefined;
  const start = declared.getStart();
  return writtenIn(st).find((w) => (list ? w.name.getStart() === start : true));
};

/** The package a module name belongs to (`@scope/name` for `@scope/name/part`); undefined for a relative path. */
const packageNamed = (module: string): string | undefined => (/^\.{0,2}(\/|$)/.test(module) ? undefined : module.split("/").slice(0, module.startsWith("@") ? 2 : 1).join("/"));

/** The leftmost name of `a.b.c`, or `a` itself. */
const rootOf = (e: Expression): Identifier | undefined => (isPropertyAccessExpression(e) ? rootOf(e.expression) : isIdentifier(e) ? e : undefined);

/** What a file's `export { a, b as c }` lists, its `export default a` and its `export default function a` export: each name of the file's own, and the names it is exported under. */
const exportLists = (file: SourceFile): ReadonlyMap<string, readonly string[]> => {
  const names = new Map<string, string[]>();
  for (const st of file.statements) {
    const byDefault = isExportAssignment(st) ? st.expression : isFunctionDeclaration(st) && isDefault(st) ? st.name : undefined;
    if (byDefault && isIdentifier(byDefault)) names.set(byDefault.text, [...(names.get(byDefault.text) ?? []), "default"]);
    if (!isExportDeclaration(st) || st.isTypeOnly || st.moduleSpecifier || !st.exportClause || !isNamedExports(st.exportClause)) continue;
    for (const e of st.exportClause.elements) {
      const own = (e.propertyName ?? e.name).text;
      if (!e.isTypeOnly) names.set(own, [...(names.get(own) ?? []), e.name.text]);
    }
  }
  return names;
};

/** `written`, whose name resolves to `symbol`, as a function to translate. A generic one is translated as its instances. */
const found = (cx: Context, written: Written, symbol: TsSymbol): Found => {
  const { name, st } = written;
  const file = name.getSourceFile().fileName;
  return { written, target: { id: `${cx.show(file)}#${name.text}`, file, name: name.text, declared: name.text, start: st.getStart(), nameStart: name.getStart() }, symbol, standing: NONE_STANDING };
};

/** Refuse each tag inside `st`, such as one on a method: only a function at the top level of its file is translated. */
const refuseTagsInside = (cx: Context, st: Statement): void => {
  const visit = (n: Node): void => {
    if (isTagged(n, cx.tag)) cx.refuse(n, ...notNamed(cx.tag));
    n.forEachChild(visit);
  };
  st.forEachChild(visit);
};

/** Refuse each tag in a comment of `file` that TypeScript gives to nothing the file declares, such as `// @bend-ts`: it would select nothing. */
const refuseStrayTags = (cx: Context, file: SourceFile, inListedFile: boolean): void => {
  const fix = inListedFile ? "remove it: every exported function in a listed file is proven" : `write it in a doc comment right above the function: \`/** @${cx.tag} */\``;
  for (const at of strayTags(file, cx.tag)) cx.problems.push({ where: placeAt(file, at, cx.show), problem: `this @${cx.tag} is in no function's doc comment, so it selects nothing`, fix });
};

/** The functions of `st` that the app selects, by a tag or by listing the file, as `st` declares and exports them. A tag is for every constant of a `const`, so each has to be a function. */
const selectedIn = (cx: Context, st: Statement, file: SourceFile, inListedFile: boolean, exportedAs: ReadonlyMap<string, readonly string[]>): readonly Written[] => {
  const tagged = isTagged(st, cx.tag);
  if (!tagged && !inListedFile) return [];
  const functions = writtenIn(st);
  if (!functions.length) {
    if (tagged) cx.refuse(st, ...notNamed(cx.tag));
    else if (isFunctionDeclaration(st) && isExported(st)) cx.refuse(st, `${cx.show(file.fileName)} is listed under "prove" in bend-ts.json, and this exported function has no name`, "name it: `export function name(...)`");
  }
  if (tagged && functions.length && isVariableStatement(st))
    for (const declared of st.declarationList.declarations) if (!heldIn(declared, st)) cx.refuse(declared, ...notNamed(cx.tag));
  return functions.filter((written) => {
    const name = written.name.text;
    if (tagged && inListedFile)
      cx.refuse(st, `${name} is tagged @${cx.tag}, and ${cx.show(file.fileName)} is already listed under "prove" in bend-ts.json`, "remove the tag: every exported function in a listed file is proven");
    const others = exportedAs.get(name) ?? [];
    const exported = (isExported(st) && !isDefault(st)) || others.includes(name);
    if (!exported && others.length) cx.refuse(st, `${name} is exported only as ${others.join(", ")}, and its laws need its own name`, `export it as \`${name}\``);
    else if (!exported && !inListedFile) cx.refuse(st, `${name} is marked @${cx.tag} but isn't exported`, "export it: its laws import it");
    return exported;
  });
};

/** Where `file` exports `symbol`, which its module has as `name`: the `name` in an export list, or the `export *` that passes it on. */
const exportedAt = async (cx: Context, file: SourceFile, symbol: TsSymbol, name: string): Promise<Node> => {
  const declared = (await Promise.all(symbol.declarations.map(cx.inApp))).find((node) => node?.getSourceFile().fileName === file.fileName);
  if (declared) return declared;
  for (const st of file.statements) {
    if (!isExportDeclaration(st) || st.exportClause || !st.moduleSpecifier) continue;
    const module = await cx.checker.getSymbolAtLocation(st.moduleSpecifier);
    if (module && (await cx.checker.getMemberInModuleExports(module, name))) return st;
  }
  return file.statements[0] ?? file;
};

/** A function that a file exports as `exported`: what that resolves to, and the node that declares it, where the app does. */
type ExportedFunction = { readonly exported: TsSymbol; readonly symbol: TsSymbol; readonly declared: Node | undefined };

/** The functions that `file` exports and that aren't selected. */
const unselectedIn = async (cx: Context, file: SourceFile): Promise<readonly ExportedFunction[]> => {
  const module = await cx.checker.getSymbolOfSourceFile(file.fileName);
  const exports = module ? await cx.checker.getExportsOfModule(module) : [];
  const functions = await Promise.all(exports.map(async (exported): Promise<ExportedFunction | undefined> => {
    const symbol = await final(cx, exported);
    if (!symbol || !(symbol.flags & SymbolFlags.Value) || cx.selected.has(symbol.id)) return undefined;
    const calls = await cx.checker.getSignaturesOfType(await cx.checker.getTypeOfSymbol(symbol), SignatureKind.Call);
    return calls.length ? { exported, symbol, declared: await cx.inApp(symbol.declarations[0]) } : undefined;
  }));
  return functions.filter((found) => found !== undefined);
};

/** Refuse `functions`, which `file` exports, and `prove` lists: each is written in a form bend-ts doesn't read, or declared in another file. */
const refuseUnselected = async (cx: Context, file: SourceFile, functions: readonly ExportedFunction[]): Promise<void> => {
  const listed = cx.show(file.fileName);
  for (const { exported, symbol, declared } of functions) {
    const { name } = exported;
    const from = declared?.getSourceFile().fileName;
    if (declared && from === file.fileName) {
      // One with its own name in the file is refused above, for how it is exported.
      if (writtenAt(declared) || (isFunctionDeclaration(declared) && isExported(declared))) continue;
      const own = name === "default" ? "the default export" : name;
      cx.refuse(declared, `${own} is a function that ${listed} exports, which "prove" in bend-ts.json lists, and it isn't written in a form bend-ts reads`, `write it as \`export function ${name === "default" ? "name" : name}(...)\``);
    } else {
      const source = from === undefined ? "a package" : cx.show(from);
      cx.refuse(await exportedAt(cx, file, exported, name), `${name} is a function that ${listed} exports, which "prove" in bend-ts.json lists, and it is declared in ${source}, where it isn't selected`, from === undefined ? `export it from a file that "prove" doesn't list` : `list ${source} under "prove" too, or add @${cx.tag} above ${symbol.name} there`);
    }
  }
};

/** Find every selected function: exported, and tagged or in a file `prove` lists. */
export const selectTargets = async (cx: Context, prove: readonly ProveEntry[]): Promise<void> => {
  for (const entry of prove)
    if (!cx.appFiles.some((f) => listed([entry], f.fileName)))
      cx.problems.push({ where: "bend-ts.json", problem: `"prove" lists ${cx.show(entry.path)}${entry.kind === "folder" ? "/**" : ""}, and no source file is there`, fix: "fix the path, include the file in tsconfig.json, or remove the entry" });
  const files = await cx.parsed(cx.appFiles.filter(({ fileName, text }) => listed(prove, fileName) || text.includes(`@${cx.tag}`)));
  const functions = files.flatMap((file) => {
    const inListedFile = listed(prove, file.fileName);
    const exportedAs = exportLists(file);
    refuseStrayTags(cx, file, inListedFile);
    return file.statements.flatMap((st) => {
      refuseTagsInside(cx, st);
      return selectedIn(cx, st, file, inListedFile, exportedAs);
    });
  });
  const symbols = await Promise.all(functions.map(({ name }) => cx.checker.getSymbolAtLocation(name)));
  for (const [i, written] of functions.entries()) {
    const symbol = symbols[i];
    // An overloaded function is one symbol with several declarations: one target.
    if (symbol && !cx.selected.has(symbol.id)) cx.selected.set(symbol.id, found(cx, written, symbol));
  }
  const provenFiles = files.filter(({ fileName }) => listed(prove, fileName));
  const unselected = await Promise.all(provenFiles.map(async (file) => ({ file, functions: await unselectedIn(cx, file) })));
  for (const { file, functions: left } of unselected) await refuseUnselected(cx, file, left);
};

/** The package `name` is imported from, through any re-exports of the app's; undefined when it isn't from one. */
const packageOf = async (cx: Context, name: Identifier): Promise<string | undefined> => {
  let module: string | undefined;
  let s: TsSymbol | undefined = await cx.checker.getSymbolAtLocation(name);
  while (s) {
    const declared: Node | undefined = await cx.inApp(s.declarations[0]);
    if (!declared) break;
    if (!(s.flags & SymbolFlags.Alias)) return undefined;
    module = moduleNamedAt(declared) ?? module;
    s = await cx.checker.getImmediateAliasedSymbol(s);
  }
  return module === undefined ? undefined : packageNamed(module);
};

/** What the callee of a call, or a function passed by its name, resolves to, through imports: a selected function, another function of the app, a package's function, or none of them (undefined). */
type Callee = ({ readonly is: "selected" | "unselected" } & Found) | { readonly is: "package"; readonly name: string };

export const calleeOf = async (cx: Context, { expression }: Pick<CallExpression, "expression">): Promise<Callee | undefined> => {
  const root = rootOf(expression);
  if (!root) return undefined;
  const s = await final(cx, await cx.checker.getSymbolAtLocation(isPropertyAccessExpression(expression) ? expression.name : expression));
  const target = s && cx.selected.get(s.id);
  if (target) return { is: "selected", ...target };
  const declared = await cx.inApp(s?.declarations[0]);
  const written = declared && writtenAt(declared);
  if (s && written) return { is: "unselected", ...found(cx, written, s) };
  const name = await packageOf(cx, root);
  return name === undefined ? undefined : { is: "package", name };
};

/** Whether `e` is written out, or names a constant or an enum member: what a default can be. */
const isFixed = async (cx: Context, e: Expression): Promise<boolean> => ((await fixedIn(cx, e)) ?? (await constantIn(cx, e))) !== undefined || (await absentIn(cx, e)) === "null";

/** Parameter `p` of type `k`, with what a call that leaves it out passes; undefined when its default is refused. */
const paramOf = async (cx: Context, { name, questionToken, initializer }: ParameterDeclaration, k: K): Promise<Param | undefined> => {
  if (initializer) {
    if (!(await isFixed(cx, initializer))) return cx.refuse(initializer, "a default that is computed isn't translated yet", "take the value as a plain parameter");
    const plain = neverUndefined(k);
    const value = await cx.read.value(cx, initializer, plain, emptyScope(undefined));
    return value && { name, k: plain, leftOut: { by: "default", value } };
  }
  const none = questionToken && noneOf(cx, name, "undefined", k);
  return { name, k, leftOut: none && { by: "question", value: none } };
};

/** Whether a function has type parameters, so it is translated as its instances. */
export const isGeneric = ({ written: { fn } }: Found): boolean => (fn.typeParameters?.length ?? 0) > 0;

/** The signature of a function with no type parameters, as it declares it. */
const declaredSignature = async (cx: Context, { symbol }: Found): Promise<TsSignature | undefined> => (await cx.checker.getSignaturesOfType(await cx.checker.getTypeOfSymbol(symbol), SignatureKind.Call))[0];

/** Whether `type`, where it is present, is a `Set`. */
const isSet = async (cx: Context, type: Type): Promise<boolean> => isSetType(cx, await cx.checker.getNonNullableType(type));

/** The types in the signature of a function. A rest parameter has none, and is refused. */
type SignatureTypes = { readonly params: readonly ({ readonly type: Type; readonly isSet: boolean } | undefined)[]; readonly result: { readonly type: Type; readonly isSet: boolean } };

/** The types that `resolved`, or else its declaration, gives the parameters and the result of a function; undefined when TypeScript has no signature for it. */
export const signatureTypes = async (cx: Context, f: Found, resolved?: TsSignature): Promise<SignatureTypes | undefined> => {
  const signature = resolved ?? (await declaredSignature(cx, f));
  if (!signature) return undefined;
  const told = async (type: Promise<Type>) => ({ type: await type, isSet: await isSet(cx, await type) });
  const [params, result] = await Promise.all([
    Promise.all(f.written.fn.parameters.map((p, i) => (p.dotDotDotToken ? Promise.resolve(undefined) : told(cx.checker.getParameterType(signature, i))))),
    told(cx.checker.getReturnTypeOfSignature(signature)),
  ]);
  return { params, result };
};

/** The parameters and result of a function, whose types are `types`. */
const readSignature = async (cx: Context, { written: { fn, st }, target: { declared: name }, symbol }: Found, types: SignatureTypes | undefined): Promise<Signature | undefined> => {
  if ((isFunctionDeclaration(fn) && fn.asteriskToken) || (getCombinedModifierFlags(fn) & ModifierFlags.Async) !== 0) return cx.refuse(st, `${name} is async or a generator`, "Bend is pure: translate the pure part, and await or iterate in TypeScript");
  if (symbol.declarations.length > 1) return cx.refuse(st, `${name} has overloads`, "translate one signature");
  const params: Param[] = [];
  for (const [i, p] of fn.parameters.entries()) {
    if (p.dotDotDotToken) { cx.refuse(p, "a rest parameter isn't translated yet", "take an array as a plain parameter"); continue; }
    const given = types?.params[i];
    if (given?.isSet) { cx.refuse(p, ...SET_PARAMETER); continue; }
    const k = given && (await cx.kindOfType(given.type, `${cx.where(p.name)} parameter ${p.name.getText()}`, `${name}'s signature`, { owner: name, part: p.name.getText() }));
    const param = k && (await paramOf(cx, p, k));
    if (param) params.push(param);
  }
  const result = types?.result;
  if (result?.isSet) return cx.refuse(st, ...SET_RESULT);
  const ret = result && (await cx.kindOfType(result.type, `${cx.where(st)} ${name}'s result`, `${name}'s signature`, { owner: name, part: "result" }));
  return ret && params.length === fn.parameters.length ? { params, ret } : undefined;
};

/** The signature of `f`, read once. An instance of a generic function has the one TypeScript resolved at the call that asked for it, in `resolved`. */
export const signatureOf = async (cx: Context, f: Found, resolved?: TsSignature): Promise<Signature | undefined> => {
  const { id } = f.target;
  if (!cx.signatures.has(id)) cx.signatures.set(id, await readSignature(cx, f, await signatureTypes(cx, f, resolved)));
  return cx.signatures.get(id);
};
