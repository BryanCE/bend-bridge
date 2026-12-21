/**
 * The TypeScript frontend of the translation: the app's selected functions (tagged `@bend-ts`, or
 * exported from a file listed under "prove" in bend-ts.json), the app functions they call, and its
 * `law(...)` declarations, read into core's language-neutral host IR (`HostFn`, `HostLaw`). Core owns what the IR means in Bend;
 * this module owns what TypeScript means, and refuses every form whose
 * JavaScript meaning the IR can't keep. Every name is resolved through the checker, never by its
 * spelling, and every problem is collected with where, why and the fix.
 *
 * @module
 */
import { basename } from "node:path";
import { SignatureKind, SymbolFlags } from "typescript/async";
import type { Symbol as TsSymbol } from "typescript/async";
import { ModifierFlags, NodeFlags, SyntaxKind, getCombinedModifierFlags, getJSDocTags } from "typescript/ast";
import type { ArrowFunction, CallExpression, Expression, FunctionDeclaration, Identifier, IfStatement, Node, Statement, SwitchStatement, VariableDeclarationList, VariableStatement } from "typescript/ast";
import {
  isArrowFunction,
  isBinaryExpression,
  isBlock,
  isBreakStatement,
  isCallExpression,
  isCaseClause,
  isExportDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isIfStatement,
  isImportSpecifier,
  isNamedExports,
  isNumericLiteral,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isSourceFile,
  isStringLiteral,
  isSwitchStatement,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  isNoSubstitutionTemplateLiteral,
  isImportDeclaration,
} from "typescript/ast/is";
import { OPS } from "@bend-bridge/core";
import type { Decl, HostFn, HostLaw, K, OpName, Problem, Stmt, Value, Where } from "@bend-bridge/core";
import type { KindOf } from "./read-types.ts";
import { isLawsFile, listed, type ProveEntry } from "./select.ts";
import type { SourceFile, TsProject } from "./ts-project.ts";

/** The JSDoc tag that selects one function for translation. */
export const TARGET_TAG = "bend-ts";

/** An app function bend-ts translates, selected or called by one that is: where it is (its declaration's and its name's start), and the symbol every reference to it resolves to. */
export type Target = { readonly id: string; readonly file: string; readonly name: string; readonly symbol: TsSymbol; readonly start: number; readonly nameStart: number };

/** A law the app declared, the file it lives in, and the conditions it holds under (each `implies`, from the outside in). */
export type DeclaredLaw = HostLaw & { readonly file: string; readonly given: readonly Value[] };

/** What the frontend read: the functions, the laws, and every problem. */
export type Frontend = {
  /** The functions the app selected, by a tag or a file. */
  readonly targets: readonly Target[];
  /** The app functions those call, at any depth, that aren't selected themselves. */
  readonly helpers: readonly Target[];
  /** The targets and the helpers, as host functions. */
  readonly fns: readonly HostFn[];
  readonly laws: readonly DeclaredLaw[];
  readonly problems: readonly Problem[];
};

const isExported = (st: Statement): boolean => st.getModifiers()?.some((m) => m.kind === SyntaxKind.ExportKeyword) ?? false;
const hasTag = (n: Node): boolean => getJSDocTags(n).some((t) => t.tagName.text === TARGET_TAG);
const isConst = (list: VariableDeclarationList): boolean => (list.flags & NodeFlags.Const) !== 0 && (list.flags & NodeFlags.Using) === 0;

/** A function as the app wrote it: its name, the function itself, and the statement that holds its tag and doc. */
type Written = { readonly name: Identifier; readonly fn: FunctionDeclaration | ArrowFunction; readonly st: Statement };

/** The named functions a statement declares: `function name(...)`, or each `name = (...) => ...` of a `const`. */
const writtenIn = (st: Statement): readonly Written[] => {
  if (isFunctionDeclaration(st)) return st.name ? [{ name: st.name, fn: st, st }] : [];
  if (!isVariableStatement(st) || !isConst(st.declarationList)) return [];
  return st.declarationList.declarations.flatMap((d) => (isIdentifier(d.name) && d.initializer && isArrowFunction(d.initializer) ? [{ name: d.name, fn: d.initializer, st }] : []));
};

/** The named function `declared` declares at the top level of its file, else undefined. */
const writtenAt = (declared: Node): Written | undefined => {
  const list = isVariableDeclaration(declared) && isVariableDeclarationList(declared.parent) ? declared.parent : undefined;
  const st = list ? list.parent : declared;
  if (!(isFunctionDeclaration(st) || isVariableStatement(st)) || !isSourceFile(st.parent)) return undefined;
  const start = declared.getStart();
  return writtenIn(st).find((w) => (list ? w.name.getStart() === start : true));
};

/** The module that the import or export holding `part` names; undefined when it names none. */
const moduleNamedAt = (part: Node): string | undefined => {
  for (let n: Node | undefined = part; n; n = n.parent)
    if (isImportDeclaration(n) || isExportDeclaration(n)) return n.moduleSpecifier && isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : undefined;
  return undefined;
};

/** The package a module name belongs to (`@scope/name` for `@scope/name/part`); undefined for a relative path. */
const packageNamed = (module: string): string | undefined => (/^\.{0,2}(\/|$)/.test(module) ? undefined : module.split("/").slice(0, module.startsWith("@") ? 2 : 1).join("/"));

/** The leftmost name of `a.b.c`, or `a` itself. */
const rootOf = (e: Expression): Identifier | undefined => (isPropertyAccessExpression(e) ? rootOf(e.expression) : isIdentifier(e) ? e : undefined);

/** What `arrow` returns, when that is all it does. */
const returnedBy = ({ body }: ArrowFunction): Expression | undefined => {
  if (!isBlock(body)) return body;
  const [only, ...rest] = body.statements;
  return only && !rest.length && isReturnStatement(only) ? only.expression : undefined;
};

/** What a file's `export { a, b as c }` lists export: each name of the file's own, and the names it is exported under. */
const exportLists = (file: SourceFile): ReadonlyMap<string, readonly string[]> => {
  const names = new Map<string, string[]>();
  for (const st of file.statements) {
    if (!isExportDeclaration(st) || st.isTypeOnly || st.moduleSpecifier || !st.exportClause || !isNamedExports(st.exportClause)) continue;
    for (const e of st.exportClause.elements) {
      const own = (e.propertyName ?? e.name).text;
      if (!e.isTypeOnly) names.set(own, [...(names.get(own) ?? []), e.name.text]);
    }
  }
  return names;
};

/** What a TS form the translator doesn't keep is called in a refusal, and how to write it instead. */
type Refusal = { readonly what: string; readonly fix: string };

const arithmetic = (op: string): Refusal => ({
  what: `arithmetic (\`${op}\`)`,
  fix: "bend-ts doesn't prove arithmetic yet: JavaScript rounds past 2^53 where Bend doesn't, so a law could pass and be false in your app. Keep the arithmetic outside the proven function for now",
});
const looseEquality = (op: string): Refusal => ({ what: `this operator (\`${op}\`)`, fix: "use === or !==" });

/** The operation each operator reads as, by its token. The operands each one takes are core's to say ({@link OPS}). */
const OPERATIONS: ReadonlyMap<SyntaxKind, OpName> = new Map([
  [SyntaxKind.LessThanToken, "nat.lt"],
  [SyntaxKind.LessThanEqualsToken, "nat.le"],
  [SyntaxKind.GreaterThanToken, "nat.gt"],
  [SyntaxKind.GreaterThanEqualsToken, "nat.ge"],
  [SyntaxKind.EqualsEqualsEqualsToken, "nat.eq"],
  [SyntaxKind.ExclamationEqualsEqualsToken, "nat.ne"],
  [SyntaxKind.AmpersandAmpersandToken, "bool.and"],
  [SyntaxKind.BarBarToken, "bool.or"],
  [SyntaxKind.ExclamationToken, "bool.not"],
]);

/** The refusal of each other binary operator, by its token. */
const REFUSED_OPERATORS: ReadonlyMap<SyntaxKind, Refusal> = new Map([
  [SyntaxKind.PlusToken, arithmetic("+")],
  [SyntaxKind.MinusToken, arithmetic("-")],
  [SyntaxKind.AsteriskToken, arithmetic("*")],
  [SyntaxKind.SlashToken, arithmetic("/")],
  [SyntaxKind.PercentToken, arithmetic("%")],
  [SyntaxKind.AsteriskAsteriskToken, arithmetic("**")],
  [SyntaxKind.EqualsEqualsToken, looseEquality("==")],
  [SyntaxKind.ExclamationEqualsToken, looseEquality("!=")],
  [SyntaxKind.QuestionQuestionToken, { what: "this operator (`??`)", fix: "resolve the missing value in TypeScript, and pass the result in" }],
]);

/** The refusal of every other form. A new form adds a row. */
const REFUSED: ReadonlyMap<SyntaxKind, Refusal> = new Map([
  [SyntaxKind.ExpressionStatement, { what: "a statement with no result (a call, an assignment or `void`)", fix: "Bend is pure: compute a value and return it" }],
  [SyntaxKind.ForStatement, { what: "a `for` loop", fix: "recurse over a list instead (loops are translated next)" }],
  [SyntaxKind.ForOfStatement, { what: "a `for...of` loop", fix: "recurse over the list instead (loops are translated next)" }],
  [SyntaxKind.ForInStatement, { what: "a `for...in` loop", fix: "iterate a Map or Record outside the proven function" }],
  [SyntaxKind.WhileStatement, { what: "a `while` loop", fix: "recurse on a value that shrinks each step" }],
  [SyntaxKind.DoStatement, { what: "a `do...while` loop", fix: "recurse on a value that shrinks each step" }],
  [SyntaxKind.ThrowStatement, { what: "`throw`", fix: "return a union case for the error instead (e.g. `{ status: \"failed\" }`)" }],
  [SyntaxKind.TryStatement, { what: "`try`", fix: "keep error handling in TypeScript, outside the proven function" }],
  [SyntaxKind.ConditionalExpression, { what: "`?:`", fix: "use `if` with a `return` in each branch" }],
  [SyntaxKind.PrefixUnaryExpression, { what: "this operator", fix: "compute the value in TypeScript, outside the proven function (`!` is the only prefix operator translated)" }],
  [SyntaxKind.ArrowFunction, { what: "a function value", fix: "write a named function and call it" }],
  [SyntaxKind.FunctionExpression, { what: "a function value", fix: "write a named function and call it" }],
  [SyntaxKind.ArrayLiteralExpression, { what: "an array literal", fix: "pass the list in as a parameter (lists are translated next)" }],
  [SyntaxKind.TemplateExpression, { what: "a template string", fix: "build the text in TypeScript, outside the proven function" }],
  [SyntaxKind.AsExpression, { what: "a cast (`as`)", fix: "remove the cast: the translation keeps only what the types prove" }],
  [SyntaxKind.NonNullExpression, { what: "a non-null assertion (`!`)", fix: "branch on the value instead of asserting it" }],
  [SyntaxKind.ElementAccessExpression, { what: "indexing (`x[i]`)", fix: "read a named field, or recurse over the list" }],
  [SyntaxKind.AwaitExpression, { what: "`await`", fix: "await in TypeScript and pass the resolved value in" }],
]);

/** A type as a message names it. */
const kindName = (k: K): string => (k.k === "num" ? k.bend : k.k === "ref" ? k.name : k.k === "bool" ? "boolean" : k.k === "date" ? "Date" : k.k);

/** A declaration's doc comment as lines, without its `@` tags. */
const docOf = (n: Node): string[] =>
  (n.jsDoc ?? []).flatMap((d) => (d.comment ?? []).map((c) => c.text).join("").split(/\r?\n/)).map((l) => l.trim()).filter(Boolean);

/** The name a source file and its laws file share: `payments` for payments.ts and payments.laws.ts. */
const stemOf = (file: string): string => basename(file).replace(/(\.laws)?\.[cm]?tsx?$/, "");

/**
 * Read every selected function, the app functions they call, and every law in the app's sources.
 * @param runtime the runtime package's name: `law` and `eq` count only when imported from it
 * @param show a file's path as messages show it
 * @param prove the files and folders whose every exported function is selected
 */
export async function readFunctions(project: TsProject, kOf: KindOf, decls: ReadonlyMap<string, Decl>, runtime: string, show: (file: string) => string, prove: readonly ProveEntry[]): Promise<Frontend> {
  const { checker } = project;
  const problems: Problem[] = [];
  const where = (n: Node): Where => {
    const sf = n.getSourceFile();
    return `${show(sf.fileName)}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
  };
  const refuse = (n: Node, problem: string, fix: string): undefined => {
    problems.push({ where: where(n), problem, fix });
    return undefined;
  };
  const final = async (s: TsSymbol | undefined): Promise<TsSymbol | undefined> => (s && s.flags & SymbolFlags.Alias ? await checker.getAliasedSymbol(s) : s);
  const kindAt = async (n: Node, label: string): Promise<K | undefined> => {
    const r = await kOf(await checker.getTypeAtLocation(n), `${where(n)} ${label}`);
    if ("k" in r) return r.k;
    problems.push(...r.problems);
    return undefined;
  };

  // 1. Targets: exported functions, tagged or in a listed file.
  for (const entry of prove)
    if (!project.appFiles.some((f) => listed([entry], f.fileName)))
      problems.push({ where: "bend-ts.json", problem: `"prove" lists ${show(entry.path)}${entry.kind === "folder" ? "/**" : ""}, and no source file is there`, fix: "fix the path, or remove the entry" });
  type Found = { readonly written: Written; readonly target: Target };
  const found = (written: Written, symbol: TsSymbol): Found => {
    const { name, st } = written;
    const file = name.getSourceFile().fileName;
    return { written, target: { id: `${show(file)}#${name.text}`, file, name: name.text, symbol, start: st.getStart(), nameStart: name.getStart() } };
  };
  const selected: Found[] = [];
  const select = async (written: Written): Promise<void> => {
    const symbol = await checker.getSymbolAtLocation(written.name);
    // An overloaded function is one symbol with several declarations: one target.
    if (symbol && !selected.some((f) => f.target.symbol.id === symbol.id)) selected.push(found(written, symbol));
  };
  for (const file of project.appFiles) {
    const inListedFile = listed(prove, file.fileName);
    const exportedAs = exportLists(file);
    for (const st of file.statements) {
      const tagged = hasTag(st);
      if (!tagged && !inListedFile) continue;
      const functions = writtenIn(st);
      if (!functions.length) {
        if (tagged) refuse(st, `@${TARGET_TAG} marks something that isn't a named function`, `put @${TARGET_TAG} on \`export function name(...)\` or \`export const name = (...) => ...\``);
        else if (isFunctionDeclaration(st) && isExported(st)) refuse(st, `${show(file.fileName)} is listed under "prove" in bend-ts.json, and this exported function has no name`, "name it: `export function name(...)`");
        continue;
      }
      for (const written of functions) {
        const name = written.name.text;
        if (tagged && inListedFile)
          refuse(st, `${name} is tagged @${TARGET_TAG}, and ${show(file.fileName)} is already listed under "prove" in bend-ts.json`, "remove the tag: every exported function in a listed file is proven");
        const others = exportedAs.get(name) ?? [];
        const exported = isExported(st) || others.includes(name);
        if (!exported && others.length) refuse(st, `${name} is exported only as ${others.join(", ")}, and its laws need its own name`, `export it as \`${name}\``);
        else if (!exported && !inListedFile) refuse(st, `${name} is marked @${TARGET_TAG} but isn't exported`, "export it: its laws import it");
        if (exported) await select(written);
      }
    }
  }
  const selectedBy = new Map(selected.map((f) => [f.target.symbol.id, f]));
  /** The app functions a selected one calls, at any depth, by id, in the order they are first called. */
  const helpers = new Map<string, Found>();

  const appFileNames = new Set<string>(project.appFiles.map((f) => f.fileName));
  const inApp = (n: Node): boolean => appFileNames.has(n.getSourceFile().fileName);

  /** The package `name` is imported from, through any re-exports of the app's; undefined when it isn't from one. */
  const packageOf = async (name: Identifier): Promise<string | undefined> => {
    let module: string | undefined;
    let s: TsSymbol | undefined = await checker.getSymbolAtLocation(name);
    while (s) {
      const declared: Node | undefined = await s.declarations[0]?.resolve();
      if (!declared || !inApp(declared)) break;
      if (!(s.flags & SymbolFlags.Alias)) return undefined;
      module = moduleNamedAt(declared) ?? module;
      s = await checker.getImmediateAliasedSymbol(s);
    }
    return module === undefined ? undefined : packageNamed(module);
  };

  /** What a call's callee resolves to, through imports: a selected function, another function of the app, a package's function, or none of them (undefined). */
  type Callee = ({ readonly is: "selected" | "unselected" } & Found) | { readonly is: "package"; readonly name: string };
  const calleeOf = async ({ expression }: CallExpression): Promise<Callee | undefined> => {
    const root = rootOf(expression);
    if (!root) return undefined;
    const s = await final(await checker.getSymbolAtLocation(isPropertyAccessExpression(expression) ? expression.name : expression));
    const target = s && selectedBy.get(s.id);
    if (target) return { is: "selected", ...target };
    const declared = await s?.declarations[0]?.resolve();
    const written = declared && inApp(declared) ? writtenAt(declared) : undefined;
    if (s && written) return { is: "unselected", ...found(written, s) };
    const name = await packageOf(root);
    return name === undefined ? undefined : { is: "package", name };
  };

  // 2. Values and statements, in a scope.
  /**
   * What is in scope: host variable names by symbol id, each name's type, and the law they are in (undefined in a function).
   * `given` holds the name of every variable of the whole function: the IR binds a name once, so a shadowing `x` is named `x2`.
   */
  type Scope = { readonly names: ReadonlyMap<number, string>; readonly kinds: ReadonlyMap<string, K>; readonly given: Map<number, string>; readonly law: string | undefined };
  const bind = (scope: Scope, symbol: TsSymbol, written: string, k: K): { readonly name: string; readonly scope: Scope } => {
    const used = new Set(scope.given.values());
    let name = scope.given.get(symbol.id) ?? written;
    if (!scope.given.has(symbol.id)) for (let i = 2; used.has(name); i++) name = `${written}${i}`;
    scope.given.set(symbol.id, name);
    return { name, scope: { ...scope, names: new Map(scope.names).set(symbol.id, name), kinds: new Map(scope.kinds).set(name, k) } };
  };
  const scopeOf = (params: readonly { readonly name: string; readonly k: K; readonly symbol: TsSymbol }[], law: string | undefined): Scope =>
    params.reduce<Scope>((scope, p) => bind(scope, p.symbol, p.name, p.k).scope, { names: new Map(), kinds: new Map(), given: new Map(), law });
  const nameIn = async (id: Identifier, scope: Scope): Promise<string | undefined> => {
    // In `{ amount }` the name is the property's own; what it reads is a symbol of its own.
    const s = isShorthandPropertyAssignment(id.parent) ? await checker.getShorthandAssignmentValueSymbol(id.parent) : await checker.getSymbolAtLocation(id);
    return s && scope.names.get(s.id);
  };

  const declOf = (k: K | undefined): Decl | undefined => (k?.k === "ref" ? decls.get(k.name) : undefined);
  const fieldsOfCase = (k: K, tag: string | undefined): ReadonlyMap<string, K> => {
    const d = declOf(k);
    const fields = d?.kind === "union" ? d.cases.find((c) => c.tag === tag)?.fields : d?.kind === "record" ? d.fields : undefined;
    return new Map((fields ?? []).map((f) => [f.ts, f.type]));
  };

  const value = async (e: Expression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
    if (isParenthesizedExpression(e)) return value(e.expression, want, scope);
    const at = where(e);
    if (isIdentifier(e)) {
      const name = await nameIn(e, scope);
      return name ? { v: "var", name, at } : refuse(e, `\`${e.text}\` isn't a parameter or a const of this function`, "use only the function's parameters and the consts declared before this line (module constants aren't translated yet)");
    }
    if (isPropertyAccessExpression(e)) {
      if (!isIdentifier(e.expression)) return refuse(e, "only a field of a parameter or a const can be read", "read the field of a parameter, e.g. `state.amountCents`, or name the value with a const first");
      const of = await nameIn(e.expression, scope);
      if (e.questionDotToken) return refuse(e, "`?.` isn't translated yet", "branch on the value first");
      return of ? { v: "field", of, field: e.name.text, at } : refuse(e, `\`${e.expression.text}\` isn't a parameter or a const of this function`, "read fields of the function's parameters and consts");
    }
    if (isObjectLiteralExpression(e)) {
      if (want?.k !== "ref") return refuse(e, "this object's type isn't one of your declared types", "give it a declared type (a return type, a parameter type, or a typed variable)");
      const d = decls.get(want.name);
      const tagKey = d?.kind === "union" ? d.tagKey : undefined;
      let tag: string | undefined;
      const given: [string, Expression][] = [];
      for (const p of e.properties) {
        const key = isPropertyAssignment(p) || isShorthandPropertyAssignment(p) ? p.name : undefined;
        if (isShorthandPropertyAssignment(p) && key && isIdentifier(key)) given.push([key.text, key]);
        else if (isPropertyAssignment(p) && key && (isIdentifier(key) || isStringLiteral(key))) given.push([key.text, p.initializer]);
        else return refuse(p, "only plain `field: value` entries are translated (no spreads, methods or computed keys)", "write each field as `name: value`");
      }
      const fields = new Map<string, Value>();
      for (const [name, init] of given) {
        if (name === tagKey) {
          if (!isStringLiteral(init) && !isNoSubstitutionTemplateLiteral(init)) return refuse(init, `the tag ${tagKey} must be a string literal`, `write the case, e.g. \`${tagKey}: "paid"\``);
          tag = init.text;
          continue;
        }
      }
      const fieldKs = fieldsOfCase(want, tag);
      for (const [name, init] of given) {
        if (name === tagKey) continue;
        const v = await value(init, fieldKs.get(name), scope);
        if (!v) return undefined;
        fields.set(name, v);
      }
      return { v: "make", type: want, tag, fields, at };
    }
    if (isCallExpression(e)) {
      const callee = await calleeOf(e);
      if (!callee) return refuse(e, `\`${e.expression.getText()}\` isn't a function bend-ts translates`, "call a named function declared at the top level of one of your files, or compute the value outside the proven function and pass it in");
      if (callee.is === "package") return refuse(e, `${e.expression.getText()} comes from ${callee.name}, which bend-ts doesn't read`, "call it outside the proven function and pass its result in");
      const t = callee.target;
      if (callee.is === "unselected" && scope.law !== undefined) {
        const file = show(t.file);
        return refuse(e, `law ${scope.law} calls ${t.name}, which isn't selected for proving`, `add @${TARGET_TAG} above ${t.name} in ${file}, or list ${file} under "prove" in bend-ts.json`);
      }
      if (callee.is === "unselected" && !helpers.has(t.id)) helpers.set(t.id, callee);
      const params = (await signatureOf(callee))?.params.map((p) => p.k);
      if (!params) return undefined;
      const args: Value[] = [];
      for (const [i, a] of e.arguments.entries()) {
        const v = await value(a, params[i], scope);
        if (!v) return undefined;
        args.push(v);
      }
      return { v: "call", fn: t.id, args, at };
    }
    if (isNumericLiteral(e)) return { v: "lit", k: want ?? { k: "num", bend: "Nat" }, value: Number(e.text), at };
    if (isStringLiteral(e) || isNoSubstitutionTemplateLiteral(e)) {
      const d = want?.k === "ref" ? decls.get(want.name) : undefined;
      return d?.kind === "enum" && want ? { v: "make", type: want, tag: e.text, fields: new Map(), at } : { v: "lit", k: { k: "string" }, value: e.text, at };
    }
    if (e.kind === SyntaxKind.TrueKeyword || e.kind === SyntaxKind.FalseKeyword) return { v: "lit", k: { k: "bool" }, value: e.kind === SyntaxKind.TrueKeyword, at };
    const token = isBinaryExpression(e) ? e.operatorToken.kind : isPrefixUnaryExpression(e) ? e.operator : undefined;
    const op = token === undefined ? undefined : OPERATIONS.get(token);
    if (op && isBinaryExpression(e)) return operation(e, op, e.operatorToken.getText(), [e.left, e.right], scope);
    if (op && isPrefixUnaryExpression(e)) return operation(e, op, "!", [e.operand], scope);
    const r = (isBinaryExpression(e) ? REFUSED_OPERATORS.get(e.operatorToken.kind) : REFUSED.get(e.kind)) ?? { what: "this expression", fix: "return parameters, their fields, object literals, literals and calls of translated functions" };
    return refuse(e, `${r.what} isn't translated yet`, r.fix);
  };

  /** The type of `v`, which was read from `e`; undefined when it has none (already reported). */
  const kindOf = async (v: Value, e: Expression, scope: Scope): Promise<K | undefined> => {
    switch (v.v) {
      case "var": return scope.kinds.get(v.name);
      case "field": return kindOfField(v, e, scope);
      case "make": return v.type;
      case "call": return signatures.get(v.fn)?.ret;
      case "op": return OPS[v.op].ret;
      case "lit": return v.k;
    }
  };

  /** A field's declared type. The checker is asked only when a union's cases disagree on it, because it narrows a compared field to a literal. */
  const kindOfField = async (v: Extract<Value, { v: "field" }>, e: Expression, scope: Scope): Promise<K | undefined> => {
    const d = declOf(scope.kinds.get(v.of));
    const text = e.getText();
    if (d?.kind === "union" && d.tagKey === v.field) return refuse(e, `\`${text}\` is a union's tag, and it is read here as a value`, "test the tag in an `if` or `switch` of its own, and put the rest inside it");
    const fields = d?.kind === "union" ? d.cases.flatMap((c) => c.fields) : d?.kind === "record" ? d.fields : [];
    const kinds = new Map(fields.filter((f) => f.ts === v.field).map((f) => [JSON.stringify(f.type), f.type]));
    if (kinds.size > 1) return kindAt(e, text);
    const [k] = kinds.values();
    return k ?? refuse(e, `\`${text}\` isn't a field of one of your declared types`, "read a field your types file declares");
  };

  /** `e` read as a boolean. JavaScript also takes any other value as a condition; Bend doesn't. */
  const condition = async (e: Expression, scope: Scope): Promise<Value | undefined> => {
    const v = await value(e, undefined, scope);
    const k = v && (await kindOf(v, e, scope));
    if (!k) return undefined;
    return k.k === "bool" ? v : refuse(e, `\`${e.getText()}\` is used as a condition, and it is a ${kindName(k)}, not a boolean`, "write the comparison, e.g. `amount !== 0`");
  };

  const comparand = async (operand: Expression, of: Expression, token: string, scope: Scope): Promise<Value | undefined> => {
    const v = await value(operand, undefined, scope);
    const k = v && (await kindOf(v, operand, scope));
    if (!k) return undefined;
    return k.k === "num" && k.bend === "Nat" ? v : refuse(of, `${token} on ${kindName(k)} isn't translated yet (only Nat is)`, "compare Nat values, or branch on a tag");
  };

  const operation = async (e: Expression, op: OpName, token: string, operands: readonly Expression[], scope: Scope): Promise<Value | undefined> => {
    const args: Value[] = [];
    for (const [i, operand] of operands.entries()) {
      const v = OPS[op].args[i]?.k === "bool" ? await condition(operand, scope) : await comparand(operand, e, token, scope);
      if (!v) return undefined;
      args.push(v);
    }
    return { v: "op", op, args, at: where(e) };
  };

  /** The variable whose tag `read` reads: `x.tag` of a union, or `x` itself when it is a set of string literals. */
  const tagReadBy = async (read: Expression, scope: Scope): Promise<string | undefined> => {
    const subject = isPropertyAccessExpression(read) && !read.questionDotToken ? read.expression : read;
    const on = isIdentifier(subject) ? await nameIn(subject, scope) : undefined;
    const d = on === undefined ? undefined : declOf(scope.kinds.get(on));
    const readsTag = isPropertyAccessExpression(read) ? d?.kind === "union" && d.tagKey === read.name.text : d?.kind === "enum";
    return readsTag ? on : undefined;
  };

  /** `x.tag === "a"` (or `!==`, or `||` / `&&` of those on one variable): the variable, its tags, and whether the test is true for them. */
  const tagTest = async (e: Expression, scope: Scope): Promise<{ on: string; tags: string[]; when: boolean } | undefined> => {
    if (isParenthesizedExpression(e)) return tagTest(e.expression, scope);
    if (!isBinaryExpression(e)) return undefined;
    const op = e.operatorToken.kind;
    if (op === SyntaxKind.BarBarToken || op === SyntaxKind.AmpersandAmpersandToken) {
      const [l, r] = [await tagTest(e.left, scope), await tagTest(e.right, scope)];
      const join = op === SyntaxKind.BarBarToken;
      // a || b on one variable is true for both sets; a && b of two "not" tests is false for both.
      return l && r && l.on === r.on && l.when === join && r.when === join ? { on: l.on, tags: [...l.tags, ...r.tags], when: join } : undefined;
    }
    if (op !== SyntaxKind.EqualsEqualsEqualsToken && op !== SyntaxKind.ExclamationEqualsEqualsToken) return undefined;
    const [read, lit] = isStringLiteral(e.right) ? [e.left, e.right] : isStringLiteral(e.left) ? [e.right, e.left] : [undefined, undefined];
    const on = read && (await tagReadBy(read, scope));
    return on && lit ? { on, tags: [lit.text], when: op === SyntaxKind.EqualsEqualsEqualsToken } : undefined;
  };

  /** A `const` statement's bindings, and the scope after them. */
  const lets = async (st: VariableStatement, scope: Scope): Promise<{ readonly stmts: readonly Stmt[]; readonly scope: Scope } | undefined> => {
    if (!isConst(st.declarationList)) return refuse(st, "a reassignable local (`let` or `var`) isn't translated yet", "declare it with const: bend-ts translates locals that are bound once");
    const out: Stmt[] = [];
    let here = scope;
    for (const d of st.declarationList.declarations) {
      if (!isIdentifier(d.name)) return refuse(d, "destructuring isn't translated yet", "bind one name per const");
      if (!d.initializer) return refuse(d, `\`${d.name.text}\` has no value`, "give the const its value where it is declared");
      const declared = d.type ? await kindAt(d.name, `const ${d.name.text}`) : undefined;
      if (d.type && !declared) return undefined;
      const v = await value(d.initializer, declared, here);
      const k = declared ?? (v && (await kindOf(v, d.initializer, here)));
      const symbol = await checker.getSymbolAtLocation(d.name);
      if (!v || !k || !symbol) return undefined;
      const bound = bind(here, symbol, d.name.text, k);
      out.push({ s: "let", name: bound.name, k, value: v, at: where(d) });
      here = bound.scope;
    }
    return { stmts: out, scope: here };
  };

  const ifOf = async (st: IfStatement, ret: K, scope: Scope): Promise<Stmt | undefined> => {
    const at = where(st);
    const test = await tagTest(st.expression, scope);
    const cond = test ? undefined : await condition(st.expression, scope);
    if (!test && !cond) return undefined;
    const yes = await stmts([st.thenStatement], ret, scope);
    const no = st.elseStatement ? await stmts([st.elseStatement], ret, scope) : [];
    if (!yes || !no) return undefined;
    if (test) return { s: "branch", on: test.on, arms: [{ tags: test.tags, body: test.when ? yes : no }], otherwise: test.when ? no : yes, at };
    return cond && { s: "if", cond, yes, no, at };
  };

  const stmts = async (list: readonly Statement[], ret: K, scope: Scope): Promise<Stmt[] | undefined> => {
    const out: Stmt[] = [];
    let here = scope;
    for (const st of list) {
      if (isBlock(st)) {
        const inner = await stmts(st.statements, ret, here);
        if (!inner) return undefined;
        out.push(...inner);
      } else if (isReturnStatement(st)) {
        if (!st.expression) return refuse(st, "a `return` without a value", "return a value of the function's type");
        const v = await value(st.expression, ret, here);
        if (!v) return undefined;
        out.push({ s: "return", value: v, at: where(st) });
      } else if (isVariableStatement(st)) {
        const bound = await lets(st, here);
        if (!bound) return undefined;
        out.push(...bound.stmts);
        here = bound.scope;
      } else if (isIfStatement(st) || isSwitchStatement(st)) {
        const b = isIfStatement(st) ? await ifOf(st, ret, here) : await switchOf(st, ret, here);
        if (!b) return undefined;
        out.push(b);
      } else {
        const r = REFUSED.get(st.kind) ?? { what: "this statement", fix: "use const, return, if, and switch on a tag" };
        return refuse(st, `${r.what} isn't translated yet`, r.fix);
      }
    }
    return out;
  };

  /** An arrow's expression body: one `return` of it. */
  const returned = async (e: Expression, ret: K, scope: Scope): Promise<Stmt[] | undefined> => {
    const v = await value(e, ret, scope);
    return v && [{ s: "return", value: v, at: where(e) }];
  };

  /** A switch on a tag. A clause falls through into the next until one ends with `break` (dropped) or returns, as in JavaScript. */
  const switchOf = async (st: SwitchStatement, ret: K, scope: Scope): Promise<Stmt | undefined> => {
    const subj = st.expression;
    const on = await tagReadBy(subj, scope);
    if (!on) return refuse(subj, "only a switch on a union's tag (or on a set of string literals) is translated", "switch on the tag field, e.g. `switch (state.status)`");
    const clauses = st.caseBlock.clauses;
    const bodyFrom = (i: number): Statement[] => {
      const body: Statement[] = [];
      for (const c of clauses.slice(i)) {
        const last = c.statements.at(-1);
        if (last && isBreakStatement(last)) return [...body, ...c.statements.slice(0, -1)];
        body.push(...c.statements);
      }
      return body;
    };
    const arms: { tags: string[]; body: Stmt[] }[] = [];
    let otherwise: Stmt[] = [];
    for (const [i, c] of clauses.entries()) {
      if (c.statements.some((s, j) => isBreakStatement(s) && j < c.statements.length - 1)) return refuse(c, "a `break` before the end of a case isn't translated", "end the case with its `break` or `return`");
      const body = await stmts(bodyFrom(i), ret, scope);
      if (!body) return undefined;
      if (!isCaseClause(c)) { otherwise = body; continue; }
      if (!isStringLiteral(c.expression) && !isNoSubstitutionTemplateLiteral(c.expression)) return refuse(c.expression, "a case label must be a string literal", "write the tag, e.g. `case \"paid\":`");
      arms.push({ tags: [c.expression.text], body });
    }
    return { s: "branch", on, arms, otherwise, at: where(st) };
  };

  // 3. Each function's signature, then its body. Reading a body finds the helpers it calls.
  type Signature = { readonly params: readonly { readonly name: string; readonly k: K; readonly symbol: TsSymbol }[]; readonly ret: K };
  const readSignature = async ({ written: { fn, st }, target: { name, symbol } }: Found): Promise<Signature | undefined> => {
    if (fn.typeParameters?.length) return refuse(st, `${name} is generic`, "translate a concrete version (generic functions aren't translated yet)");
    if ((isFunctionDeclaration(fn) && fn.asteriskToken) || (getCombinedModifierFlags(fn) & ModifierFlags.Async) !== 0) return refuse(st, `${name} is async or a generator`, "Bend is pure: translate the pure part, and await or iterate in TypeScript");
    if (symbol.declarations.length > 1) return refuse(st, `${name} has overloads`, "translate one signature");
    const params: Signature["params"][number][] = [];
    for (const p of fn.parameters) {
      if (!isIdentifier(p.name) || p.dotDotDotToken || p.questionToken || p.initializer) { refuse(p, "only plain required parameters are translated (no destructuring, rest, optional or default)", "take the value as a plain parameter"); continue; }
      const k = await kindAt(p.name, `parameter ${p.name.text}`);
      const psym = await checker.getSymbolAtLocation(p.name);
      if (k && psym) params.push({ name: p.name.text, k, symbol: psym });
    }
    const [signature] = await checker.getSignaturesOfType(await checker.getTypeOfSymbol(symbol), SignatureKind.Call);
    const ret = signature && (await kOf(await checker.getReturnTypeOfSignature(signature), `${where(st)} ${name}'s result`));
    if (ret && "problems" in ret) problems.push(...ret.problems);
    return ret && "k" in ret && params.length === fn.parameters.length ? { params, ret: ret.k } : undefined;
  };
  /** Each function's signature by its id, read once; undefined when it has a problem (already reported). */
  const signatures = new Map<string, Signature | undefined>();
  const signatureOf = async (f: Found): Promise<Signature | undefined> => {
    const { id } = f.target;
    if (!signatures.has(id)) signatures.set(id, await readSignature(f));
    return signatures.get(id);
  };

  const fns: HostFn[] = [];
  const readBody = async (f: Found): Promise<void> => {
    const { written: { fn, st }, target: { id, name } } = f;
    const signature = await signatureOf(f);
    if (!signature) return;
    const { params, ret } = signature;
    const scope = scopeOf(params, undefined);
    const body = !fn.body ? refuse(st, `${name} has no body`, "give it a body") : isBlock(fn.body) ? await stmts(fn.body.statements, ret, scope) : await returned(fn.body, ret, scope);
    if (body) fns.push({ id, name, doc: docOf(st), params: params.map((p) => ({ name: p.name, k: p.k })), ret, body, at: where(st) });
  };
  for (const f of selected) await signatureOf(f);
  for (const f of selected) await readBody(f);
  // A helper's body can add helpers, and a Map's iteration reaches those too.
  for (const f of helpers.values()) await readBody(f);

  // 4. Laws: `export const name = law((params) => eq(lhs, rhs))`, or the `eq` inside `implies(when, () => ...)`, all imported from the runtime, in the laws file beside a source file.
  const fromRuntime = async (callee: Expression, name: string): Promise<boolean> => {
    if (!isIdentifier(callee)) return false;
    const s = await checker.getSymbolAtLocation(callee);
    const spec = s && s.flags & SymbolFlags.Alias ? await (s.declarations?.[0])?.resolve() : undefined;
    if (!spec || !isImportSpecifier(spec)) return false;
    return (spec.propertyName ?? spec.name).text === name && moduleNamedAt(spec) === runtime;
  };
  /** The claim `e` makes: the two sides of its `eq`, and the condition of each `implies` around it, from the outside in. */
  type ClaimNodes = { readonly given: readonly Expression[]; readonly lhs: Expression; readonly rhs: Expression };
  const claimIn = async (e: Expression | undefined): Promise<ClaimNodes | undefined> => {
    if (!e || !isCallExpression(e) || e.arguments.length !== 2) return undefined;
    const [first, second] = [e.arguments[0]!, e.arguments[1]!];
    if (await fromRuntime(e.expression, "eq")) return { given: [], lhs: first, rhs: second };
    if (!isArrowFunction(second) || !(await fromRuntime(e.expression, "implies"))) return undefined;
    const inner = await claimIn(returnedBy(second));
    return inner && { ...inner, given: [first, ...inner.given] };
  };
  const laws: DeclaredLaw[] = [];
  for (const file of project.appFiles) {
    const stem = stemOf(file.fileName);
    const besideItsSource = isLawsFile(file.fileName) && appFileNames.has(file.fileName.replace(/\.laws\.ts$/, ".ts"));
    for (const st of file.statements) {
      if (!isVariableStatement(st)) continue;
      for (const d of st.declarationList.declarations) {
        const init = d.initializer;
        if (!init || !isCallExpression(init) || !(await fromRuntime(init.expression, "law"))) continue;
        if (!isIdentifier(d.name) || !isExported(st)) { refuse(d, "a law must be exported under its own name", "write `export const law_name = law(...)`"); continue; }
        const name = d.name.text;
        if (!besideItsSource) refuse(d, `law ${name} is declared in ${show(file.fileName)}; laws live in ${stem}.laws.ts beside ${stem}.ts`, "move it to a .laws.ts file beside the function it is about");
        const arrow = init.arguments[0];
        if (!arrow || !isArrowFunction(arrow)) { refuse(init, `law ${name} doesn't take an arrow function`, "write `law((a: Nat) => eq(lhs, rhs))`"); continue; }
        const claim = await claimIn(returnedBy(arrow));
        if (!claim) { refuse(arrow, `law ${name} doesn't return eq(lhs, rhs)`, "end the law with `eq(lhs, rhs)`, on its own or inside `implies(when, () => ...)`"); continue; }
        const params: { name: string; k: K; symbol: TsSymbol }[] = [];
        for (const p of arrow.parameters) {
          const k = isIdentifier(p.name) ? await kindAt(p.name, `law ${name} parameter ${p.name.text}`) : refuse(p, "a law parameter must be a plain name", "name it, e.g. `(a: Nat)`");
          const psym = isIdentifier(p.name) ? await checker.getSymbolAtLocation(p.name) : undefined;
          if (k && psym && isIdentifier(p.name)) params.push({ name: p.name.text, k, symbol: psym });
        }
        if (params.length !== arrow.parameters.length) continue;
        const k = await kindAt(claim.lhs, `law ${name}'s left side`);
        if (!k) continue;
        const scope = scopeOf(params, name);
        const given: Value[] = [];
        for (const when of claim.given) {
          const v = await condition(when, scope);
          if (v) given.push(v);
        }
        const [lhs, rhs] = [await value(claim.lhs, k, scope), await value(claim.rhs, k, scope)];
        if (!lhs || !rhs || given.length !== claim.given.length) continue;
        if (given.length) refuse(d, `law ${name} has a condition (implies), which bend-ts can test but not prove yet`, "it is still tested on generated inputs; proving it comes next");
        laws.push({ name, doc: docOf(st), params: params.map(({ name: n, k: pk }) => ({ name: n, k: pk })), given, lhs, rhs, k, at: where(st), file: file.fileName });
      }
    }
  }
  const targetsOf = (list: Iterable<Found>): Target[] => [...list].map((f) => f.target);
  return { targets: targetsOf(selected), helpers: targetsOf(helpers.values()), fns, laws, problems };
}
