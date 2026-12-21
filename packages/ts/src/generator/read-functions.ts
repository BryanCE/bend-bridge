/**
 * The TypeScript frontend of the translation: the app's selected functions (tagged `@bend-ts`, or
 * exported from a file listed under "prove" in bend-ts.json) and its `law(...)` declarations, read into core's language-neutral host IR (`HostFn`, `HostLaw`). Core owns what
 * the IR means in Bend; this module owns what TypeScript means, and refuses every form whose
 * JavaScript meaning the IR can't keep. Every name is resolved through the checker, never by its
 * spelling, and every problem is collected with where, why and the fix.
 *
 * @module
 */
import { basename } from "node:path";
import { SignatureKind, SymbolFlags } from "typescript/async";
import type { Symbol as TsSymbol } from "typescript/async";
import { ModifierFlags, SyntaxKind, getCombinedModifierFlags, getJSDocTags } from "typescript/ast";
import type { CallExpression, Expression, FunctionDeclaration, Identifier, Node, Statement, SwitchStatement } from "typescript/ast";
import {
  isArrowFunction,
  isBinaryExpression,
  isBlock,
  isBreakStatement,
  isCallExpression,
  isCaseClause,
  isFunctionDeclaration,
  isIdentifier,
  isIfStatement,
  isImportSpecifier,
  isNumericLiteral,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isSwitchStatement,
  isVariableStatement,
  isNoSubstitutionTemplateLiteral,
  isImportDeclaration,
} from "typescript/ast/is";
import type { Decl, HostFn, HostLaw, K, Problem, Stmt, Value, Where } from "@bend-bridge/core";
import type { KindOf } from "./read-types.ts";
import { isLawsFile, listed, type ProveEntry } from "./select.ts";
import type { TsProject } from "./ts-project.ts";

/** The JSDoc tag that selects one function for translation. */
export const TARGET_TAG = "bend-ts";

/** A function the app selected, by its tag or its file: where it is (its declaration's and its name's start), and the symbol every reference to it resolves to. */
export type Target = { readonly id: string; readonly file: string; readonly name: string; readonly symbol: TsSymbol; readonly start: number; readonly nameStart: number };

/** A law the app declared, and the file and export it lives in. */
export type DeclaredLaw = HostLaw & { readonly file: string };

/** What the frontend read: the targets as host functions, the laws, and every problem. */
export type Frontend = {
  readonly targets: readonly Target[];
  readonly fns: readonly HostFn[];
  readonly laws: readonly DeclaredLaw[];
  readonly problems: readonly Problem[];
};

const isExported = (st: Statement): boolean => st.getModifiers()?.some((m) => m.kind === SyntaxKind.ExportKeyword) ?? false;
const hasTag = (n: Node): boolean => getJSDocTags(n).some((t) => t.tagName.text === TARGET_TAG);

/** What a TS form the translator doesn't keep is called in a refusal, and how to write it instead. */
type Refusal = { readonly what: string; readonly fix: string };

const arithmetic = (op: string): Refusal => ({
  what: `arithmetic (\`${op}\`)`,
  fix: "bend-ts doesn't prove arithmetic yet: JavaScript rounds past 2^53 where Bend doesn't, so a law could pass and be false in your app. Keep the arithmetic outside the proven function for now",
});
const comparisonOrLogic = (op: string): Refusal => ({ what: `this operator (\`${op}\`)`, fix: "branch on a tag; arithmetic and comparisons are translated next" });

/** The refusal of each binary operator, by its token. */
const REFUSED_OPERATORS: ReadonlyMap<SyntaxKind, Refusal> = new Map([
  [SyntaxKind.PlusToken, arithmetic("+")],
  [SyntaxKind.MinusToken, arithmetic("-")],
  [SyntaxKind.AsteriskToken, arithmetic("*")],
  [SyntaxKind.SlashToken, arithmetic("/")],
  [SyntaxKind.PercentToken, arithmetic("%")],
  [SyntaxKind.AsteriskAsteriskToken, arithmetic("**")],
  [SyntaxKind.LessThanToken, comparisonOrLogic("<")],
  [SyntaxKind.LessThanEqualsToken, comparisonOrLogic("<=")],
  [SyntaxKind.GreaterThanToken, comparisonOrLogic(">")],
  [SyntaxKind.GreaterThanEqualsToken, comparisonOrLogic(">=")],
  [SyntaxKind.EqualsEqualsEqualsToken, comparisonOrLogic("===")],
  [SyntaxKind.ExclamationEqualsEqualsToken, comparisonOrLogic("!==")],
  [SyntaxKind.EqualsEqualsToken, comparisonOrLogic("==")],
  [SyntaxKind.ExclamationEqualsToken, comparisonOrLogic("!=")],
  [SyntaxKind.AmpersandAmpersandToken, comparisonOrLogic("&&")],
  [SyntaxKind.BarBarToken, comparisonOrLogic("||")],
  [SyntaxKind.QuestionQuestionToken, comparisonOrLogic("??")],
]);

/** The refusal of every other form. A new form adds a row. */
const REFUSED: ReadonlyMap<SyntaxKind, Refusal> = new Map([
  [SyntaxKind.VariableStatement, { what: "a local variable (`const` or `let`)", fix: "write the value where it is used, or move the work into another @bend-ts function" }],
  [SyntaxKind.ExpressionStatement, { what: "a statement with no result (a call, an assignment or `void`)", fix: "Bend is pure: compute a value and return it" }],
  [SyntaxKind.ForStatement, { what: "a `for` loop", fix: "recurse over a list instead (loops are translated next)" }],
  [SyntaxKind.ForOfStatement, { what: "a `for...of` loop", fix: "recurse over the list instead (loops are translated next)" }],
  [SyntaxKind.ForInStatement, { what: "a `for...in` loop", fix: "iterate a Map or Record outside the proven function" }],
  [SyntaxKind.WhileStatement, { what: "a `while` loop", fix: "recurse on a value that shrinks each step" }],
  [SyntaxKind.DoStatement, { what: "a `do...while` loop", fix: "recurse on a value that shrinks each step" }],
  [SyntaxKind.ThrowStatement, { what: "`throw`", fix: "return a union case for the error instead (e.g. `{ status: \"failed\" }`)" }],
  [SyntaxKind.TryStatement, { what: "`try`", fix: "keep error handling in TypeScript, outside the proven function" }],
  [SyntaxKind.ConditionalExpression, { what: "`?:`", fix: "use `if` on a tag with a `return` in each branch" }],
  [SyntaxKind.PrefixUnaryExpression, { what: "this operator", fix: "branch on a tag; arithmetic and `!` are translated next" }],
  [SyntaxKind.ArrowFunction, { what: "a function value", fix: "write a named @bend-ts function and call it" }],
  [SyntaxKind.FunctionExpression, { what: "a function value", fix: "write a named @bend-ts function and call it" }],
  [SyntaxKind.ArrayLiteralExpression, { what: "an array literal", fix: "pass the list in as a parameter (lists are translated next)" }],
  [SyntaxKind.TemplateExpression, { what: "a template string", fix: "build the text in TypeScript, outside the proven function" }],
  [SyntaxKind.AsExpression, { what: "a cast (`as`)", fix: "remove the cast: the translation keeps only what the types prove" }],
  [SyntaxKind.NonNullExpression, { what: "a non-null assertion (`!`)", fix: "branch on the value instead of asserting it" }],
  [SyntaxKind.ElementAccessExpression, { what: "indexing (`x[i]`)", fix: "read a named field, or recurse over the list" }],
  [SyntaxKind.AwaitExpression, { what: "`await`", fix: "await in TypeScript and pass the resolved value in" }],
]);

/** A declaration's doc comment as lines, without its `@` tags. */
const docOf = (n: Node): string[] =>
  (n.jsDoc ?? []).flatMap((d) => (d.comment ?? []).map((c) => c.text).join("").split(/\r?\n/)).map((l) => l.trim()).filter(Boolean);

/** The name a source file and its laws file share: `payments` for payments.ts and payments.laws.ts. */
const stemOf = (file: string): string => basename(file).replace(/(\.laws)?\.[cm]?tsx?$/, "");

/**
 * Read every selected function and every law in the app's sources.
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

  // 1. Targets: exported function declarations, tagged or in a listed file.
  const targets: Target[] = [];
  const selected: { node: FunctionDeclaration; target: Target }[] = [];
  for (const file of project.appFiles) {
    const inListedFile = listed(prove, file.fileName);
    for (const st of file.statements) {
      const tagged = hasTag(st);
      if (!tagged && !(inListedFile && isFunctionDeclaration(st) && isExported(st))) continue;
      if (!isFunctionDeclaration(st) || !st.name) {
        if (tagged) refuse(st, `@${TARGET_TAG} marks something that isn't a named function declaration`, `put @${TARGET_TAG} on \`export function name(...)\``);
        else refuse(st, `${show(file.fileName)} is listed under "prove" in bend-ts.json, and this exported function has no name`, "name it: `export function name(...)`");
        continue;
      }
      if (tagged && inListedFile)
        refuse(st, `${st.name.text} is tagged @${TARGET_TAG}, and ${show(file.fileName)} is already listed under "prove" in bend-ts.json`, "remove the tag: every exported function in a listed file is proven");
      if (!isExported(st)) {
        if (!inListedFile) refuse(st, `${st.name.text} is marked @${TARGET_TAG} but isn't exported`, "export it: its laws import it");
        continue;
      }
      const symbol = await checker.getSymbolAtLocation(st.name);
      // An overloaded function is one symbol with several declarations: one target.
      if (!symbol || targets.some((t) => t.symbol.id === symbol.id)) continue;
      const target = { id: `${show(file.fileName)}#${st.name.text}`, file: file.fileName, name: st.name.text, symbol, start: st.getStart(), nameStart: st.name.getStart() };
      targets.push(target);
      selected.push({ node: st, target });
    }
  }
  const targetOf = new Map(targets.map((t) => [t.symbol.id, t]));

  const appFileNames = new Set<string>(project.appFiles.map((f) => f.fileName));

  /** What a call's callee resolves to, through imports: a target, an app function that isn't selected, or neither (undefined). */
  type Callee = { readonly is: "target"; readonly target: Target } | { readonly is: "unselected"; readonly name: string; readonly file: string };
  const calleeOf = async (call: CallExpression): Promise<Callee | undefined> => {
    if (!isIdentifier(call.expression)) return undefined;
    const s = await final(await checker.getSymbolAtLocation(call.expression));
    if (!s) return undefined;
    const target = targetOf.get(s.id);
    if (target) return { is: "target", target };
    const declared = await s.declarations[0]?.resolve();
    if (!declared || !isFunctionDeclaration(declared) || !declared.name) return undefined;
    const file = declared.getSourceFile().fileName;
    return appFileNames.has(file) ? { is: "unselected", name: declared.name.text, file } : undefined;
  };

  // 2. Values and statements, in a scope: host variable names by symbol id, and the law they are in (undefined in a function).
  type Scope = { readonly names: ReadonlyMap<number, string>; readonly law: string | undefined };
  const nameIn = async (id: Identifier, scope: Scope): Promise<string | undefined> => {
    const s = await checker.getSymbolAtLocation(id);
    return s && scope.names.get(s.id);
  };

  const fieldsOfCase = (k: K, tag: string | undefined): ReadonlyMap<string, K> => {
    const d = k.k === "ref" ? decls.get(k.name) : undefined;
    const fields = d?.kind === "union" ? d.cases.find((c) => c.tag === tag)?.fields : d?.kind === "record" ? d.fields : undefined;
    return new Map((fields ?? []).map((f) => [f.ts, f.type]));
  };

  const value = async (e: Expression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
    if (isParenthesizedExpression(e)) return value(e.expression, want, scope);
    const at = where(e);
    if (isIdentifier(e)) {
      const name = await nameIn(e, scope);
      return name ? { v: "var", name, at } : refuse(e, `\`${e.text}\` isn't a parameter of this function`, "use only the function's parameters (locals and module constants aren't translated yet)");
    }
    if (isPropertyAccessExpression(e)) {
      if (!isIdentifier(e.expression)) return refuse(e, "only a field of a parameter can be read", "read the field of a parameter, e.g. `state.amountCents`");
      const of = await nameIn(e.expression, scope);
      if (e.questionDotToken) return refuse(e, "`?.` isn't translated yet", "branch on the value first");
      return of ? { v: "field", of, field: e.name.text, at } : refuse(e, `\`${e.expression.text}\` isn't a parameter of this function`, "read fields of the function's parameters");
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
      if (callee?.is === "unselected" && scope.law !== undefined) {
        const file = show(callee.file);
        return refuse(e, `law ${scope.law} calls ${callee.name}, which isn't selected for proving`, `add @${TARGET_TAG} above ${callee.name} in ${file}, or list ${file} under "prove" in bend-ts.json`);
      }
      if (callee?.is !== "target") return refuse(e, `\`${e.expression.getText()}\` isn't a function bend-ts translates`, `mark it @${TARGET_TAG} too, or compute the value without it`);
      const t = callee.target;
      const params = sigOf.get(t.id)?.params ?? [];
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
    const r = (isBinaryExpression(e) ? REFUSED_OPERATORS.get(e.operatorToken.kind) : REFUSED.get(e.kind)) ?? { what: "this expression", fix: "return parameters, their fields, object literals, literals and calls of translated functions" };
    return refuse(e, `${r.what} isn't translated yet`, r.fix);
  };

  /** `x.tag === "a"` (or `!==`, or `||` / `&&` of those on one variable): the variable, its tags, and whether the test is true for them. */
  const tagTest = async (e: Expression, tagKeyOf: (name: string) => string | undefined, scope: Scope): Promise<{ on: string; tags: string[]; when: boolean } | undefined> => {
    if (isParenthesizedExpression(e)) return tagTest(e.expression, tagKeyOf, scope);
    if (!isBinaryExpression(e)) return undefined;
    const op = e.operatorToken.kind;
    if (op === SyntaxKind.BarBarToken || op === SyntaxKind.AmpersandAmpersandToken) {
      const [l, r] = [await tagTest(e.left, tagKeyOf, scope), await tagTest(e.right, tagKeyOf, scope)];
      const join = op === SyntaxKind.BarBarToken;
      // a || b on one variable is true for both sets; a && b of two "not" tests is false for both.
      return l && r && l.on === r.on && l.when === join && r.when === join ? { on: l.on, tags: [...l.tags, ...r.tags], when: join } : undefined;
    }
    if (op !== SyntaxKind.EqualsEqualsEqualsToken && op !== SyntaxKind.ExclamationEqualsEqualsToken) return undefined;
    const [read, lit] = isStringLiteral(e.right) ? [e.left, e.right] : isStringLiteral(e.left) ? [e.right, e.left] : [undefined, undefined];
    if (!read || !lit) return undefined;
    const subject = isPropertyAccessExpression(read) && isIdentifier(read.expression) ? read.expression : isIdentifier(read) ? read : undefined;
    const on = subject && (await nameIn(subject, scope));
    if (!on) return undefined;
    const key = tagKeyOf(on);
    if (isPropertyAccessExpression(read) ? read.name.text !== key : key !== undefined) return undefined;
    return { on, tags: [lit.text], when: op === SyntaxKind.EqualsEqualsEqualsToken };
  };

  const stmts = async (list: readonly Statement[], ret: K, scope: Scope, tagKeyOf: (name: string) => string | undefined): Promise<Stmt[] | undefined> => {
    const out: Stmt[] = [];
    for (const st of list) {
      const at = where(st);
      if (isBlock(st)) {
        const inner = await stmts(st.statements, ret, scope, tagKeyOf);
        if (!inner) return undefined;
        out.push(...inner);
      } else if (isReturnStatement(st)) {
        if (!st.expression) return refuse(st, "a `return` without a value", "return a value of the function's type");
        const v = await value(st.expression, ret, scope);
        if (!v) return undefined;
        out.push({ s: "return", value: v, at });
      } else if (isIfStatement(st)) {
        const test = await tagTest(st.expression, tagKeyOf, scope);
        if (!test) return refuse(st.expression, "only a test of a union's tag (`x.type === \"pay\"`, `!==`, `||`) is translated as a condition", "branch on the tag of a tagged union parameter");
        const then = await stmts([st.thenStatement], ret, scope, tagKeyOf);
        const otherwise = st.elseStatement ? await stmts([st.elseStatement], ret, scope, tagKeyOf) : [];
        if (!then || !otherwise) return undefined;
        out.push({ s: "branch", on: test.on, arms: [{ tags: test.tags, body: test.when ? then : otherwise }], otherwise: test.when ? otherwise : then, at });
      } else if (isSwitchStatement(st)) {
        const b = await switchOf(st, ret, scope, tagKeyOf);
        if (!b) return undefined;
        out.push(b);
      } else {
        const r = REFUSED.get(st.kind) ?? { what: "this statement", fix: "use return, if on a tag, and switch on a tag" };
        return refuse(st, `${r.what} isn't translated yet`, r.fix);
      }
    }
    return out;
  };

  /** A switch on a tag. A clause falls through into the next until one ends with `break` (dropped) or returns, as in JavaScript. */
  const switchOf = async (st: SwitchStatement, ret: K, scope: Scope, tagKeyOf: (name: string) => string | undefined): Promise<Stmt | undefined> => {
    const subj = st.expression;
    const read = isPropertyAccessExpression(subj) && isIdentifier(subj.expression) ? subj.expression : isIdentifier(subj) ? subj : undefined;
    const on = read && (await nameIn(read, scope));
    const key = on && tagKeyOf(on);
    if (!on || (isPropertyAccessExpression(subj) ? subj.name.text !== key : key !== undefined))
      return refuse(subj, "only a switch on a union's tag (or on a set of string literals) is translated", "switch on the tag field, e.g. `switch (state.status)`");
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
      const body = await stmts(bodyFrom(i), ret, scope, tagKeyOf);
      if (!body) return undefined;
      if (!isCaseClause(c)) { otherwise = body; continue; }
      if (!isStringLiteral(c.expression) && !isNoSubstitutionTemplateLiteral(c.expression)) return refuse(c.expression, "a case label must be a string literal", "write the tag, e.g. `case \"paid\":`");
      arms.push({ tags: [c.expression.text], body });
    }
    return { s: "branch", on, arms, otherwise, at: where(st) };
  };

  // 3. Each target's signature, then its body.
  const sigOf = new Map<string, { params: K[]; ret: K }>();
  const signatures: { t: (typeof selected)[number]; params: { name: string; k: K; symbol: TsSymbol }[]; ret: K }[] = [];
  for (const t of selected) {
    const fn = t.node;
    if (fn.typeParameters?.length) { refuse(fn, `${t.target.name} is generic`, "translate a concrete version (generic functions aren't translated yet)"); continue; }
    if (fn.asteriskToken || (getCombinedModifierFlags(fn) & ModifierFlags.Async) !== 0) { refuse(fn, `${t.target.name} is async or a generator`, "Bend is pure: translate the pure part, and await or iterate in TypeScript"); continue; }
    const sym = t.target.symbol;
    if ((sym.declarations ?? []).length > 1) { refuse(fn, `${t.target.name} has overloads`, "translate one signature"); continue; }
    const params: { name: string; k: K; symbol: TsSymbol }[] = [];
    let ok = true;
    for (const p of fn.parameters) {
      if (!isIdentifier(p.name) || p.dotDotDotToken || p.questionToken || p.initializer) { refuse(p, "only plain required parameters are translated (no destructuring, rest, optional or default)", "take the value as a plain parameter"); ok = false; continue; }
      const k = await kindAt(p.name, `parameter ${p.name.text}`);
      const psym = await checker.getSymbolAtLocation(p.name);
      if (!k || !psym) { ok = false; continue; }
      params.push({ name: p.name.text, k, symbol: psym });
    }
    const [signature] = await checker.getSignaturesOfType(await checker.getTypeOfSymbol(sym), SignatureKind.Call);
    const ret = signature && (await kOf(await checker.getReturnTypeOfSignature(signature), `${where(fn)} ${t.target.name}'s result`));
    if (ret && "problems" in ret) { problems.push(...ret.problems); ok = false; }
    if (!ok || !ret || !("k" in ret)) continue;
    sigOf.set(t.target.id, { params: params.map((p) => p.k), ret: ret.k });
    signatures.push({ t, params, ret: ret.k });
  }
  const fns: HostFn[] = [];
  for (const { t, params, ret } of signatures) {
    const scope: Scope = { names: new Map(params.map((p) => [p.symbol.id, p.name])), law: undefined };
    const tagKeys = new Map(params.map((p) => {
      const d = p.k.k === "ref" ? decls.get(p.k.name) : undefined;
      return [p.name, d?.kind === "union" ? d.tagKey : undefined] as const;
    }));
    const body = t.node.body && isBlock(t.node.body) ? await stmts(t.node.body.statements, ret, scope, (n) => tagKeys.get(n)) : refuse(t.node, `${t.target.name} has no body`, "give it a body");
    if (body) fns.push({ id: t.target.id, name: t.target.name, doc: docOf(t.node), params: params.map(({ name, k }) => ({ name, k })), ret, body, at: where(t.node) });
  }

  // 4. Laws: `export const name = law((params) => eq(lhs, rhs))`, with law and eq imported from the runtime, in the laws file beside a source file.
  const fromRuntime = async (callee: Expression, name: string): Promise<boolean> => {
    if (!isIdentifier(callee)) return false;
    const s = await checker.getSymbolAtLocation(callee);
    const spec = s && s.flags & SymbolFlags.Alias ? await (s.declarations?.[0])?.resolve() : undefined;
    if (!spec || !isImportSpecifier(spec)) return false;
    let decl: Node = spec;
    while (!isImportDeclaration(decl)) decl = decl.parent;
    const exported = (spec.propertyName ?? spec.name).text;
    return exported === name && isStringLiteral(decl.moduleSpecifier) && decl.moduleSpecifier.text === runtime;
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
        const body = isBlock(arrow.body) ? (arrow.body.statements.length === 1 && isReturnStatement(arrow.body.statements[0]!) ? arrow.body.statements[0].expression : undefined) : arrow.body;
        if (!body || !isCallExpression(body) || !(await fromRuntime(body.expression, "eq")) || body.arguments.length !== 2) { refuse(arrow, `law ${name} doesn't return eq(lhs, rhs)`, "end the law with `eq(lhs, rhs)`"); continue; }
        const params: { name: string; k: K; symbol: TsSymbol }[] = [];
        for (const p of arrow.parameters) {
          const k = isIdentifier(p.name) ? await kindAt(p.name, `law ${name} parameter ${p.name.text}`) : refuse(p, "a law parameter must be a plain name", "name it, e.g. `(a: Nat)`");
          const psym = isIdentifier(p.name) ? await checker.getSymbolAtLocation(p.name) : undefined;
          if (k && psym && isIdentifier(p.name)) params.push({ name: p.name.text, k, symbol: psym });
        }
        if (params.length !== arrow.parameters.length) continue;
        const [lhsNode, rhsNode] = [body.arguments[0]!, body.arguments[1]!];
        const k = await kindAt(lhsNode, `law ${name}'s left side`);
        if (!k) continue;
        const scope: Scope = { names: new Map(params.map((p) => [p.symbol.id, p.name])), law: name };
        const [lhs, rhs] = [await value(lhsNode, k, scope), await value(rhsNode, k, scope)];
        if (lhs && rhs) laws.push({ name, doc: docOf(st), params: params.map(({ name: n, k: pk }) => ({ name: n, k: pk })), lhs, rhs, k, at: where(st), file: file.fileName });
      }
    }
  }
  return { targets, fns, laws, problems };
}
