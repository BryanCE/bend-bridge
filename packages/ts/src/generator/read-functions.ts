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
import type { Symbol as TsSymbol, Type } from "typescript/async";
import { ModifierFlags, NodeFlags, SyntaxKind, getCombinedModifierFlags, getJSDocTags } from "typescript/ast";
import type { ArrayLiteralExpression, ArrowFunction, BinaryExpression, BindingElement, BindingName, CallExpression, ConditionalExpression, Expression, ExpressionStatement, ForOfStatement, FunctionDeclaration, Identifier, IfStatement, Node, ObjectLiteralExpression, PrefixUnaryExpression, PropertyAccessExpression, Statement, SwitchStatement, TemplateExpression, VariableDeclaration, VariableDeclarationList, VariableStatement } from "typescript/ast";
import {
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isBinaryExpression,
  isBlock,
  isBreakStatement,
  isCallExpression,
  isCaseClause,
  isConditionalExpression,
  isConstTypeReference,
  isDefaultClause,
  isElementAccessExpression,
  isExportDeclaration,
  isExpressionStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isIdentifier,
  isIfStatement,
  isImportSpecifier,
  isNamedExports,
  isNumericLiteral,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isSwitchStatement,
  isTemplateExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  isNoSubstitutionTemplateLiteral,
  isImportDeclaration,
} from "typescript/ast/is";
import { bendTypeOf, checkLawRanges, checkRanges, OPS, SAFE_MAX } from "@bend-bridge/core";
import type { Decl, HostFn, HostLaw, K, OpName, Problem, RangeFinding, Stmt, Value, Where } from "@bend-bridge/core";
import type { KindOf } from "./read-types.ts";
import { isLawsFile, listed, type ProveEntry } from "./select.ts";
import type { SourceFile, TsProject } from "./ts-project.ts";

/** The JSDoc tag that selects one function for translation. */
export const TARGET_TAG = "bend-ts";

/** An app function bend-ts translates, selected or called by one that is: where it is (its declaration's and its name's start), and the symbol every reference to it resolves to. */
export type Target = { readonly id: string; readonly file: string; readonly name: string; readonly symbol: TsSymbol; readonly start: number; readonly nameStart: number };

/** A law the app declared, and the file it lives in. */
export type DeclaredLaw = HostLaw & { readonly file: string };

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
/** How a list declares its names; undefined for `var` and `using`, which bend-ts refuses. */
const declaredBy = ({ flags }: VariableDeclarationList): "const" | "let" | undefined => (flags & NodeFlags.Using ? undefined : flags & NodeFlags.Const ? "const" : flags & NodeFlags.Let ? "let" : undefined);
const isConst = (list: VariableDeclarationList): boolean => declaredBy(list) === "const";

/** `e` without the parentheses around it. */
const bare = (e: Expression): Expression => (isParenthesizedExpression(e) ? bare(e.expression) : e);

/** The text `e` writes out, as a string literal; undefined for any other expression. */
const textIn = (e: Expression): string | undefined => {
  const text = bare(e);
  return isStringLiteral(text) || isNoSubstitutionTemplateLiteral(text) ? text.text : undefined;
};

/** The number `-5` writes out; undefined for any other expression. Bend has one zero, so `-0` is 0. */
const negativeIn = (e: Expression): number | undefined => {
  const written = bare(e);
  const digits = isPrefixUnaryExpression(written) && written.operator === SyntaxKind.MinusToken ? bare(written.operand) : undefined;
  return digits && isNumericLiteral(digits) ? 0 - Number(digits.text) : undefined;
};

/** The number, text or boolean `e` writes out, without an `as const` on it; undefined for any other expression. */
const literalIn = (e: Expression): Expression | undefined => {
  const written = bare(e);
  if (isAsExpression(written)) return isConstTypeReference(written.type) ? literalIn(written.expression) : undefined;
  const isLiteral = isNumericLiteral(written) || negativeIn(written) !== undefined || textIn(written) !== undefined || written.kind === SyntaxKind.TrueKeyword || written.kind === SyntaxKind.FalseKeyword;
  return isLiteral ? written : undefined;
};

/** Two expressions of one type: the one that says which type, and the other, which takes it. `swapped` when the one that says it is the second. */
type Sides = { readonly typed: Expression; readonly other: Expression; readonly swapped: boolean };

/** The name one element of an object pattern binds, and the field it takes; or what the element is called, when it does more than that. */
const takenBy = ({ name, propertyName, dotDotDotToken, initializer }: BindingElement): { readonly name: Identifier; readonly field: string } | string => {
  if (dotDotDotToken) return "a rest pattern (`...others`)";
  if (initializer) return "a default in a pattern (`qty = 0`)";
  if (!name || !isIdentifier(name)) return "a nested pattern";
  const key = propertyName ?? name;
  return (isIdentifier(key) || isStringLiteral(key)) ? { name, field: key.text } : "a computed name in a pattern";
};

/** The `xs.name` that `xs.name(...)` calls; undefined for any other expression. */
const methodIn = (e: Expression): PropertyAccessExpression | undefined => (isCallExpression(e) && isPropertyAccessExpression(e.expression) ? e.expression : undefined);

/** The `a / b` that is all a call is given; undefined for any other call. */
const divisionIn = ({ arguments: [only, ...rest] }: CallExpression): BinaryExpression | undefined => {
  const division = only && !rest.length ? bare(only) : undefined;
  return division && isBinaryExpression(division) && division.operatorToken.kind === SyntaxKind.SlashToken ? division : undefined;
};

/** What `e` reads a field of; `e` itself when it reads none. */
const objectIn = (e: Expression): Expression => {
  const read = bare(e);
  return isPropertyAccessExpression(read) ? read.expression : read;
};

/** Whether a `break` at `n` ends a switch's case, and not a loop. */
const leavesSwitch = ({ parent }: Node): boolean => isCaseClause(parent) || isDefaultClause(parent) || ((isBlock(parent) || isIfStatement(parent)) && leavesSwitch(parent));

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

/** What an array method's callback names its item, and the expression it gives for it; or what the callback is called, when it is any other kind. */
const callbackIn = (e: Expression): { readonly item: Identifier; readonly gives: Expression } | string => {
  const written = bare(e);
  if (isIdentifier(written) || isPropertyAccessExpression(written)) return `a function passed by name (\`${written.getText()}\`)`;
  if (!isArrowFunction(written)) return "a callback that isn't an arrow function";
  if ((getCombinedModifierFlags(written) & ModifierFlags.Async) !== 0) return "an async callback";
  const [param, ...more] = written.parameters;
  if (!param) return "a callback that doesn't take the item";
  if (more.length) return "a callback with an index parameter";
  if (!isIdentifier(param.name) || param.dotDotDotToken || param.questionToken || param.initializer) return "a callback parameter that isn't a plain name";
  const gives = returnedBy(written);
  return gives ? { item: param.name, gives } : "a callback with more than a `return` in its body";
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

/** `x++` or `x--` used as a value, by the operator it repeats. */
const stepAsValue = (op: "+" | "-"): Refusal => ({ what: `\`${op}${op}\``, fix: `write \`x ${op}= 1\` on a line of its own` });
const bitwise = (op: string): Refusal => ({ what: `this operator (\`${op}\`)`, fix: "compute the value in TypeScript, outside the proven function, and pass it in" });
const looseEquality = (op: string): Refusal => ({ what: `this operator (\`${op}\`)`, fix: "use === or !==" });
const conditionalAssignment = (op: string): Refusal => ({ what: `this operator (\`${op}\`)`, fix: "write an `if` with a plain assignment inside it" });

const ASSIGNED_VALUE: Refusal = { what: "an assignment used as a value", fix: "put the assignment on a line of its own, and use the local after it" };

/** The operation on booleans each operator reads as, by its token. */
const CONNECTIVES: ReadonlyMap<SyntaxKind, OpName> = new Map([
  [SyntaxKind.AmpersandAmpersandToken, "bool.and"],
  [SyntaxKind.BarBarToken, "bool.or"],
  [SyntaxKind.ExclamationToken, "bool.not"],
]);

type Comparison = "eq" | "ne" | "lt" | "le" | "gt" | "ge";

/** The comparison each operator makes, by its token. Its operands' type picks the operation ({@link comparing}). */
const COMPARISONS: ReadonlyMap<SyntaxKind, Comparison> = new Map([
  [SyntaxKind.LessThanToken, "lt"],
  [SyntaxKind.LessThanEqualsToken, "le"],
  [SyntaxKind.GreaterThanToken, "gt"],
  [SyntaxKind.GreaterThanEqualsToken, "ge"],
  [SyntaxKind.EqualsEqualsEqualsToken, "eq"],
  [SyntaxKind.ExclamationEqualsEqualsToken, "ne"],
]);

/** The numbers with operations of their own, and how the names of those begin. */
const FAMILIES = { Nat: "nat", U32: "u32", Int: "int" } as const;

/** How two values of type `k` are compared: the operation, and whether its answer is negated. Undefined when bend-ts has none. */
const comparing = (k: K, by: Comparison): { readonly op: OpName; readonly negated: boolean } | undefined => {
  if (k.k === "string") return by === "eq" || by === "ne" ? { op: "string.eq", negated: by === "ne" } : undefined;
  return k.k === "num" && k.bend !== "F32" ? { op: `${FAMILIES[k.bend]}.${by}`, negated: false } : undefined;
};

type Arithmetic = "add" | "sub" | "mul" | "div" | "mod";

/** The arithmetic each operator does, by its token; undefined when bend-ts has none. Its operands' type picks the operation ({@link calculating}). `/` has one only inside `Math.floor`. */
const ARITHMETIC: ReadonlyMap<SyntaxKind, Arithmetic | undefined> = new Map<SyntaxKind, Arithmetic | undefined>([
  [SyntaxKind.PlusToken, "add"],
  [SyntaxKind.MinusToken, "sub"],
  [SyntaxKind.AsteriskToken, "mul"],
  [SyntaxKind.SlashToken, "div"],
  [SyntaxKind.PercentToken, "mod"],
  [SyntaxKind.AsteriskAsteriskToken, undefined],
]);

/** The operation that does `by` on two values of type `k`; undefined when bend-ts has none. */
const calculating = (k: K, by: Arithmetic | undefined): OpName | undefined => {
  if (k.k === "string") return by === "add" ? "string.concat" : undefined;
  if (k.k !== "num" || by === undefined) return undefined;
  if (k.bend === "Nat") return `nat.${by}`;
  return k.bend === "Int" && by !== "div" && by !== "mod" ? `int.${by}` : undefined;
};

/** The arithmetic operator in each compound assignment, by the assignment's token. */
const COMPOUND: ReadonlyMap<SyntaxKind, SyntaxKind> = new Map([
  [SyntaxKind.PlusEqualsToken, SyntaxKind.PlusToken],
  [SyntaxKind.MinusEqualsToken, SyntaxKind.MinusToken],
  [SyntaxKind.AsteriskEqualsToken, SyntaxKind.AsteriskToken],
  [SyntaxKind.SlashEqualsToken, SyntaxKind.SlashToken],
  [SyntaxKind.PercentEqualsToken, SyntaxKind.PercentToken],
  [SyntaxKind.AsteriskAsteriskEqualsToken, SyntaxKind.AsteriskAsteriskToken],
]);

/** What `x++`, `++x`, `x--` or `--x` changes by 1, and which way; undefined for any other expression. */
const stepIn = (e: Expression): { readonly target: Expression; readonly by: "+" | "-" } | undefined => {
  if (!isPostfixUnaryExpression(e) && !isPrefixUnaryExpression(e)) return undefined;
  if (e.operator === SyntaxKind.PlusPlusToken) return { target: e.operand, by: "+" };
  return e.operator === SyntaxKind.MinusMinusToken ? { target: e.operand, by: "-" } : undefined;
};

const BOOL: K = { k: "bool" };
const STRING: K = { k: "string" };
const NAT: K = { k: "num", bend: "Nat" };
const INT: K = { k: "num", bend: "Int" };
const isInt = (k: K): boolean => k.k === "num" && k.bend === "Int";

/** A problem and its fix. */
type Advice = readonly [problem: string, fix: string];

/** Why arithmetic operator `token` on a value of type `k` is refused. */
const noArithmetic = (token: string, k: K): Advice => [
  `${token} on ${kindName(k)} isn't translated yet (only +, -, *, % and Math.floor(a / b) on Nat are, +, - and * on Int, and + on string)`,
  "write it with those, or compute it outside the proven function and pass the result in",
];

/** Why `token` on values of types `left` and `right` is refused: they are different, and one is an Int. Undefined when that isn't so. */
const mixing = (token: string, left: K, right: K): Advice | undefined =>
  left.k === "num" && right.k === "num" && left.bend !== right.bend && (isInt(left) || isInt(right)) ? [`${token} mixes ${left.bend} and ${right.bend}`, "convert with a typed local"] : undefined;

/** Why comparing a `left` with a `right` by `token` is refused; undefined when they are one type. */
const unlike = (token: string, left: K, right: K): Advice | undefined =>
  kindName(left) === kindName(right) ? undefined : (mixing(token, left, right) ?? [`${token} compares a ${kindName(left)} with a ${kindName(right)}`, "compare two values of the same type"]);

/** Why comparing two values of type `k` by `token` is refused, when no operation does it. */
const noComparison = (token: string, k: K): Advice => [`${token} on ${kindName(k)} isn't translated yet (only Nat and U32 are, and string with === and !==)`, "compare Nat or U32 values, or branch on a tag"];

/** Why comparing two values of union type `k` by `token` is refused, when neither is a literal. */
const noLiteral = (token: string, k: K): Advice => [`${token} compares two values of the union type ${kindName(k)}`, "compare each against a literal"];

const CONVERT_OUTSIDE = "convert it outside the proven function";

/** The operation `token`, which does `by`, is on a `left` and a `right`; or why it is refused. */
const operationOn = (token: string, by: Arithmetic | undefined, left: K, right: K): OpName | Advice => {
  if (by === "add" && left.k !== right.k && (left.k === "string" || right.k === "string")) return [`${token} joins a ${kindName(left)} and a ${kindName(right)}, and only two strings can be joined`, CONVERT_OUTSIDE];
  const op = calculating(left, by);
  if (!op) return noArithmetic(token, left);
  return calculating(right, by) ? (mixing(token, left, right) ?? op) : noArithmetic(token, right);
};

/** What is wrong with `?.`, and the fix. */
const OPTIONAL_READ: Advice = ["`?.` isn't translated yet", "branch on the value first"];

/** The array methods that read as an `over` of the same name. */
type CallbackMethod = "some" | "every" | "filter" | "map";
const isCallbackMethod = (name: string): name is CallbackMethod => name === "some" || name === "every" || name === "filter" || name === "map";

const WRITE_CALLBACK = "write the callback as (x) => <expression>";
const PASS_RESULT = "compute it outside the proven function and pass the result in";

/** The array methods a loop does the work of. */
const LOOPED: ReadonlySet<string> = new Set(["reduce", "find", "forEach"]);

/** Why array method `name` is refused; undefined for one that is translated. */
const noMethod = (name: string): Advice | undefined => name === "includes" || isCallbackMethod(name) ? undefined : [`\`${name}\` on an array isn't translated yet`, LOOPED.has(name) ? "write a for...of loop" : PASS_RESULT];

/** The subtraction that guard `a >= b` makes safe. The guard spells an operator between spaces, and one inside an operand only in brackets, so with those blanked out the `>=` left is its own. */
const subtractionIn = (guard: string): string => {
  const blank = (text: string): string => text.replace(/"(?:[^"\\]|\\.)*"|\([^()"]*\)|\[[^[\]"]*\]|\{[^{}"]*\}/g, (part) => "_".repeat(part.length));
  let outer = guard;
  for (let next = blank(outer); next !== outer; next = blank(outer)) outer = next;
  const cut = outer.indexOf(" >= ");
  const from = cut + " >= ".length;
  const taken = guard.slice(from);
  return `${guard.slice(0, cut)} - ${outer.includes(" ", from) ? `(${taken})` : taken}`;
};

/** How a function, and a law, does something only where `condition` holds. */
const inFunction = (condition: string): string => `if (${condition}) { ... }`;
const inLaw = (condition: string): string => `implies(${condition}, () => eq(...))`;

/** What is wrong with an operation JavaScript and Bend can compute differently, and the condition that fixes it, written by `under`. */
const rangeProblem = (found: RangeFinding, under: (condition: string) => string): Advice => {
  switch (found.kind) {
    case "may-exceed": {
      const { lo, hi } = found.range;
      const reached = hi > SAFE_MAX ? `${hi}, past 2^53 - 1 (${SAFE_MAX})` : `${lo}, below -(2^53 - 1) (-${SAFE_MAX})`;
      return [`this can reach ${reached}, where JavaScript stops being exact`, `bound an operand first, e.g. ${under(lo < 0n ? "x >= -1000000 && x <= 1000000" : "x <= 1000000")}`];
    }
    case "needs-guard": {
      const { guard } = found;
      const problem = found.op === "nat.sub" ? `${subtractionIn(guard)} can go below zero, where JavaScript gives a negative number and Bend stops at 0` : `${guard.replace(/ !== 0$/, "")} can be zero here`;
      return [problem, `guard it: ${under(guard)}`];
    }
  }
};

/** The refusal of each other binary operator, by its token. */
const REFUSED_OPERATORS: ReadonlyMap<SyntaxKind, Refusal> = new Map([
  [SyntaxKind.EqualsEqualsToken, looseEquality("==")],
  [SyntaxKind.ExclamationEqualsToken, looseEquality("!=")],
  [SyntaxKind.QuestionQuestionToken, { what: "this operator (`??`)", fix: "resolve the missing value in TypeScript, and pass the result in" }],
  ...[SyntaxKind.EqualsToken, ...COMPOUND.keys()].map((token) => [token, ASSIGNED_VALUE] as const),
  [SyntaxKind.LessThanLessThanEqualsToken, bitwise("<<=")],
  [SyntaxKind.GreaterThanGreaterThanEqualsToken, bitwise(">>=")],
  [SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken, bitwise(">>>=")],
  [SyntaxKind.AmpersandEqualsToken, bitwise("&=")],
  [SyntaxKind.BarEqualsToken, bitwise("|=")],
  [SyntaxKind.CaretEqualsToken, bitwise("^=")],
  [SyntaxKind.AmpersandAmpersandEqualsToken, conditionalAssignment("&&=")],
  [SyntaxKind.BarBarEqualsToken, conditionalAssignment("||=")],
  [SyntaxKind.QuestionQuestionEqualsToken, conditionalAssignment("??=")],
]);

/** How to write a pattern bend-ts refuses. */
const NAME_THE_VALUE = "name the value and read its fields";

const LEAVE_LOOP = "return from the function, or move the loop into its own function";

/** What is wrong with a `break` that isn't its case's last statement, and the fix. */
const EARLY_BREAK = ["a `break` before the end of a case isn't translated", "end the case with its `break` or `return`"] as const;

/** The refusal of every other form. A new form adds a row. */
const REFUSED: ReadonlyMap<SyntaxKind, Refusal> = new Map([
  [SyntaxKind.ExpressionStatement, { what: "a statement with no result (a call or `void`)", fix: "Bend is pure: compute a value, and return it or assign it to a `let` local" }],
  [SyntaxKind.ForStatement, { what: "a `for` loop", fix: "loop over an array with `for (const x of xs)`" }],
  [SyntaxKind.ForInStatement, { what: "a `for...in` loop", fix: "iterate a Map or Record outside the proven function" }],
  [SyntaxKind.WhileStatement, { what: "a `while` loop", fix: "recurse on a value that shrinks each step" }],
  [SyntaxKind.DoStatement, { what: "a `do...while` loop", fix: "recurse on a value that shrinks each step" }],
  [SyntaxKind.BreakStatement, { what: "`break`", fix: LEAVE_LOOP }],
  [SyntaxKind.ContinueStatement, { what: "`continue`", fix: LEAVE_LOOP }],
  [SyntaxKind.ThrowStatement, { what: "`throw`", fix: "return a union case for the error instead (e.g. `{ status: \"failed\" }`)" }],
  [SyntaxKind.TryStatement, { what: "`try`", fix: "keep error handling in TypeScript, outside the proven function" }],
  [SyntaxKind.PrefixUnaryExpression, { what: "this operator", fix: "compute the value in TypeScript, outside the proven function (`!` and `-` are the only prefix operators translated)" }],
  [SyntaxKind.ArrowFunction, { what: "a function value", fix: "write a named function and call it" }],
  [SyntaxKind.FunctionExpression, { what: "a function value", fix: "write a named function and call it" }],
  [SyntaxKind.AsExpression, { what: "a cast (`as`)", fix: "remove the cast: the translation keeps only what the types prove" }],
  [SyntaxKind.NonNullExpression, { what: "a non-null assertion (`!`)", fix: "branch on the value instead of asserting it" }],
  [SyntaxKind.ElementAccessExpression, { what: "indexing (`x[i]`)", fix: "read a named field, or loop over the array with `for (const x of xs)`" }],
  [SyntaxKind.AwaitExpression, { what: "`await`", fix: "await in TypeScript and pass the resolved value in" }],
]);

/** Why the operator or form `e` is, which has no translation, is refused. */
const refusalOf = (e: Expression): Refusal | undefined => {
  if (isBinaryExpression(e)) return REFUSED_OPERATORS.get(e.operatorToken.kind);
  const step = stepIn(e);
  return step ? stepAsValue(step.by) : REFUSED.get(e.kind);
};

/** A type as a message names it. */
const kindName = (k: K): string => (k.k === "array" ? `${kindName(k.item)}[]` : k.k === "num" ? k.bend : k.k === "ref" ? k.name : k.k === "bool" ? "boolean" : k.k === "date" ? "Date" : k.k);

/** The name a value of type `k` goes by when the app takes it apart where it would name it: `lineItem` for a `LineItem`. */
const nameFor = (k: K): string => kindName(k).replace(/^./, (first) => first.toLowerCase());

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
  /** The type at `n`. `label` says what `n` is, and `mentionedBy` what uses its type, when that is more than `n` itself. */
  const kindAt = async (n: Node, label: string, mentionedBy = label): Promise<K | undefined> => {
    const r = await kOf(await checker.getTypeAtLocation(n), `${where(n)} ${label}`, mentionedBy);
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
   * What is in scope: host variable names by symbol id, each name's type and how it was declared, and the law they are in (undefined in a function).
   * `given` holds the name of every variable of the whole function by symbol id, and `used` every name taken, with those the app didn't write:
   * the IR binds a name once, so a shadowing `x` is named `x2`.
   * `tested` holds each union variable whose tag was tested as a value, with the cases it could be there: TypeScript narrows the
   * variable by such a test and Bend doesn't. A branch on the variable, or a new value for it, takes it out.
   */
  type Local = { readonly k: K; readonly by: "parameter" | "const" | "let" };
  type Scope = { readonly names: ReadonlyMap<number, string>; readonly locals: ReadonlyMap<string, Local>; readonly given: Map<number, string>; readonly used: Set<string>; readonly tested: Map<string, ReadonlySet<string>>; readonly law: string | undefined };
  type Named = { readonly name: string; readonly scope: Scope };
  /** A new variable, named `written` or, when the function already uses that, the first of `written2`, `written3`... that it doesn't. */
  const hold = (scope: Scope, written: string, local: Local): Named => {
    let name = written;
    for (let i = 2; scope.used.has(name); i++) name = `${written}${i}`;
    scope.used.add(name);
    return { name, scope: { ...scope, locals: new Map(scope.locals).set(name, local) } };
  };
  const bind = (scope: Scope, symbol: TsSymbol, written: string, local: Local): Named => {
    const known = scope.given.get(symbol.id);
    const { name, scope: after } = known === undefined ? hold(scope, written, local) : { name: known, scope: { ...scope, locals: new Map(scope.locals).set(known, local) } };
    scope.given.set(symbol.id, name);
    return { name, scope: { ...after, names: new Map(scope.names).set(symbol.id, name) } };
  };
  const emptyScope = (law: string | undefined): Scope => ({ names: new Map(), locals: new Map(), given: new Map(), used: new Set(), tested: new Map(), law });
  // In `{ amount }` the name is the property's own; what it reads is a symbol of its own.
  const symbolRead = (id: Identifier): Promise<TsSymbol | undefined> => (isShorthandPropertyAssignment(id.parent) ? checker.getShorthandAssignmentValueSymbol(id.parent) : checker.getSymbolAtLocation(id));
  const nameIn = async (id: Identifier, scope: Scope): Promise<string | undefined> => {
    const s = await symbolRead(id);
    return s && scope.names.get(s.id);
  };

  const unknownName = (id: Identifier): undefined => refuse(id, `\`${id.text}\` isn't a parameter or a local of this function`, "use only the function's parameters, the locals declared before this line, and top-level constants set to a literal");

  /** A top-level `const` of the app's: its declaration, and the literal it is set to; undefined when it is set to anything else. */
  type Constant = { readonly declared: VariableDeclaration; readonly literal: Expression | undefined };
  const constantOf = async (s: TsSymbol): Promise<Constant | undefined> => {
    const declared = await s.declarations[0]?.resolve();
    if (!declared || !inApp(declared) || !isVariableDeclaration(declared) || !declared.initializer || isArrowFunction(declared.initializer)) return undefined;
    const list = declared.parent;
    if (!isVariableDeclarationList(list) || !isConst(list) || !isVariableStatement(list.parent) || !isSourceFile(list.parent.parent)) return undefined;
    return { declared, literal: literalIn(declared.initializer) };
  };
  /** Each name's constant by its symbol's id, looked up once. */
  const constants = new Map<number, Constant | undefined>();
  /** The constant `e` names, through imports; undefined when it names none. */
  const constantIn = async (e: Expression): Promise<Constant | undefined> => {
    const id = bare(e);
    const s = isIdentifier(id) ? await final(await symbolRead(id)) : undefined;
    if (!s) return undefined;
    if (!constants.has(s.id)) constants.set(s.id, await constantOf(s));
    return constants.get(s.id);
  };
  /** The text `e` writes out, or names by a constant; undefined for any other expression. */
  const textOf = async (e: Expression): Promise<string | undefined> => textIn((await constantIn(e))?.literal ?? e);

  /** Whether `e` is written out, or names a constant, with no type of its own: its place decides its type. */
  const typedByPlace = async (e: Expression): Promise<boolean> => {
    const written = bare(e);
    if (isConditionalExpression(written)) return (await typedByPlace(written.whenTrue)) && (await typedByPlace(written.whenFalse));
    if (literalIn(written) || isArrayLiteralExpression(written) || isObjectLiteralExpression(written)) return true;
    const constant = await constantIn(written);
    return constant?.literal !== undefined && !constant.declared.type;
  };
  /** Which of two expressions says their type. A constant with a type says it only beside a literal: any other value does before it. */
  const sidesOf = async (left: Expression, right: Expression): Promise<Sides> => {
    const swapped = (await typedByPlace(left)) || ((await constantIn(left)) !== undefined && !(await typedByPlace(right)));
    return swapped ? { typed: right, other: left, swapped } : { typed: left, other: right, swapped };
  };

  /** The name `id`, which is no variable in scope, read as the literal its constant is set to. */
  const constantValue = async (id: Identifier, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
    const constant = await constantIn(id);
    if (!constant) return unknownName(id);
    const { declared, literal } = constant;
    if (!literal) return refuse(id, `\`${id.text}\` is a top-level constant, and its value isn't a number, string or boolean literal`, "pass it in as a parameter");
    const k = declared.type ? await kindAt(declared.name, `const ${id.text}`) : want;
    if (declared.type && !k) return undefined;
    const v = await value(literal, k, scope);
    return v && { ...v, at: where(id) };
  };

  const declOf = (k: K | undefined): Decl | undefined => (k?.k === "ref" ? decls.get(k.name) : undefined);
  const fieldsOfCase = (k: K, tag: string | undefined): ReadonlyMap<string, K> => {
    const d = declOf(k);
    const fields = d?.kind === "union" ? d.cases.find((c) => c.tag === tag)?.fields : d?.kind === "record" ? d.fields : undefined;
    return new Map((fields ?? []).map((f) => [f.ts, f.type]));
  };
  /** Whether two types are one type in Bend. */
  const sameKind = (a: K, b: K): boolean => bendTypeOf(a, decls) === bendTypeOf(b, decls);

  const value = async (e: Expression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
    if (isParenthesizedExpression(e)) return value(e.expression, want, scope);
    const at = where(e);
    if (isIdentifier(e)) {
      const name = await nameIn(e, scope);
      return name ? { v: "var", name, at } : constantValue(e, want, scope);
    }
    if (isPropertyAccessExpression(e)) return fieldOf(e, scope);
    if (isConditionalExpression(e)) return picked(e, want, scope);
    if (isObjectLiteralExpression(e)) return made(e, want, scope);
    if (isArrayLiteralExpression(e)) return listOf(e, want, scope);
    if (isCallExpression(e)) return called(e, want, scope);
    if (isTemplateExpression(e)) return joinedText(e, scope);
    if (isNumericLiteral(e)) return { v: "lit", k: want?.k === "num" ? want : NAT, value: Number(e.text), at };
    const text = textIn(e);
    if (text !== undefined) return want && declOf(want)?.kind === "enum" ? { v: "make", type: want, tag: text, fields: new Map(), at } : { v: "lit", k: STRING, value: text, at };
    if (e.kind === SyntaxKind.TrueKeyword || e.kind === SyntaxKind.FalseKeyword) return { v: "lit", k: BOOL, value: e.kind === SyntaxKind.TrueKeyword, at };
    const token = isBinaryExpression(e) ? e.operatorToken.kind : isPrefixUnaryExpression(e) ? e.operator : undefined;
    const connective = token === undefined ? undefined : CONNECTIVES.get(token);
    if (connective && isBinaryExpression(e)) return connected(e, connective, [e.left, e.right], scope);
    if (connective && isPrefixUnaryExpression(e)) return connected(e, connective, [e.operand], scope);
    const by = token === undefined ? undefined : COMPARISONS.get(token);
    if (by && isBinaryExpression(e)) return compared(e, by, scope);
    if (token !== undefined && ARITHMETIC.has(token) && isBinaryExpression(e)) return calculated(e, ARITHMETIC.get(token), want, scope);
    if (isPrefixUnaryExpression(e) && token === SyntaxKind.MinusToken) return negated(e, want, scope);
    const r = refusalOf(e) ?? { what: "this expression", fix: "use parameters, locals, their fields, object and array literals, literals and calls of translated functions" };
    return refuse(e, `${r.what} isn't translated yet`, r.fix);
  };

  /** A call: of an array's method, of `Math`'s, or of a function of the app's. */
  const called = async (e: CallExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
    const at = where(e);
    const method = methodIn(e);
    if (method && (await isOnArray(method))) return overArray(e, method, want, scope);
    const math = await mathIn(e);
    const division = math === "floor" ? divisionIn(e) : undefined;
    if (division) return calculated(division, "div", want, scope, true);
    if (math === "min" || math === "max") return extreme(e, math, scope);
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
  };

  /** `of.field`, for any value `of`. */
  const fieldOf = async (e: PropertyAccessExpression, scope: Scope): Promise<Value | undefined> => {
    if (e.questionDotToken) return refuse(e, ...OPTIONAL_READ);
    const of = await value(e.expression, undefined, scope);
    if (!of) return undefined;
    return e.name.text === "length" ? lengthOf(e, of, scope) : fieldRead(e, of, e.name.text, e.getText(), scope);
  };

  /** `of.length`: how many items an array has, or a field of that name. */
  const lengthOf = async (e: PropertyAccessExpression, of: Value, scope: Scope): Promise<Value | undefined> => {
    const k = await kindOf(of, e.expression, scope);
    if (!k) return undefined;
    if (k.k === "array") return { v: "over", how: "count", list: of, k: k.item, at: where(e) };
    const text = e.getText();
    if (k.k === "string" || declOf(k)?.kind === "enum") return refuse(e, `\`${text}\` isn't translated: JavaScript counts a string's UTF-16 units, and Bend counts its characters`, PASS_RESULT);
    return fieldRead(e, of, "length", text, scope);
  };

  /** Field `field` of `of`, read at `n`, which a message calls `text`. */
  const fieldRead = (n: Node, of: Value, field: string, text: string, scope: Scope): Value | undefined => {
    if (of.v === "var" && onlyTested(of.name, field, scope)) return refuse(n, `\`${text}\` is read where ${of.name}'s case isn't known`, "test the tag in its own if first, and put the rest inside it");
    return { v: "field", of, field, at: where(n) };
  };

  /** Whether only a tag test used as a value says that variable `name` is a case with `field`. */
  const onlyTested = (name: string, field: string, scope: Scope): boolean => {
    const cases = scope.tested.get(name);
    const d = declOf(scope.locals.get(name)?.k);
    if (!cases || d?.kind !== "union" || field === d.tagKey) return false;
    const having = d.cases.filter((c) => c.fields.some((f) => f.ts === field)).map((c) => c.tag);
    return having.length > 0 && [...cases].some((tag) => !having.includes(tag));
  };

  /** What an object literal is written from: the value it spreads, and each field it writes. */
  type Entries = { readonly spread: Expression | undefined; readonly written: ReadonlyMap<string, Expression> };
  const entriesOf = (e: ObjectLiteralExpression): Entries | undefined => {
    let spread: Expression | undefined;
    const written = new Map<string, Expression>();
    for (const [i, p] of e.properties.entries()) {
      if (isSpreadAssignment(p)) {
        if (i > 0) return refuse(p, `a spread ${spread ? "after another spread" : "after a field"} isn't translated yet`, "put the one spread first");
        spread = p.expression;
      } else if (isShorthandPropertyAssignment(p) && isIdentifier(p.name)) written.set(p.name.text, p.name);
      else if (isPropertyAssignment(p) && (isIdentifier(p.name) || isStringLiteral(p.name))) written.set(p.name.text, p.initializer);
      else return refuse(p, "only `field: value` entries and one spread are translated (no methods or computed keys)", "write each field as `name: value`");
    }
    return { spread, written };
  };

  /** The case of union `type` an object literal makes: the tag it writes, or the one case the value it spreads can be there. */
  const caseMade = async (e: ObjectLiteralExpression, { spread, written }: Entries, type: string, tagKey: string): Promise<{ readonly tag: string | undefined } | undefined> => {
    const own = written.get(tagKey);
    if (own) {
      const tag = await textOf(own);
      return tag === undefined ? refuse(own, `the tag ${tagKey} must be a string literal`, `write the case, e.g. \`${tagKey}: "paid"\``) : { tag };
    }
    if (!spread) return { tag: undefined };
    const [tag, ...others] = await tagsOf(spread, tagKey);
    return tag === undefined || others.length ? refuse(e, `\`${spread.getText()}\` doesn't say which case of ${type} this object is`, `write the case, e.g. \`${tagKey}: "paid"\``) : { tag };
  };

  /** An object literal: each field its type declares, as written there, or else read from the value it spreads. */
  const made = async (e: ObjectLiteralExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
    if (want?.k !== "ref") return refuse(e, "this object's type isn't one of your declared types", "give it a declared type (a return type, a parameter type, or a typed variable)");
    const entries = entriesOf(e);
    const d = decls.get(want.name);
    const tagKey = d?.kind === "union" ? d.tagKey : undefined;
    const which = entries && (tagKey === undefined ? { tag: undefined } : await caseMade(e, entries, want.name, tagKey));
    if (!which) return undefined;
    const { spread, written } = entries;
    const declared = fieldsOfCase(want, which.tag);
    const fields = new Map<string, Value>();
    if (spread) {
      const from = await operand(spread, undefined, scope);
      if (!from) return undefined;
      for (const [name, k] of declared) {
        if (written.has(name)) continue;
        const v = await supplied(spread, from, name, k, scope);
        if (!v) return undefined;
        fields.set(name, v);
      }
    }
    for (const [name, init] of written) {
      if (name === tagKey) continue;
      const v = await value(init, declared.get(name), scope);
      if (!v) return undefined;
      fields.set(name, v);
    }
    return { v: "make", type: want, tag: which.tag, fields, at: where(e) };
  };

  /** Field `name`, of type `k`, of an object that spreads `from` (written `spread`) and doesn't write the field itself. */
  const supplied = async (spread: Expression, from: Operand, name: string, k: K, scope: Scope): Promise<Value | undefined> => {
    const WRITE_IT = "write the field in the literal";
    const text = spread.getText();
    const d = declOf(from.k);
    const cases = d?.kind === "union" ? await tagsOf(spread, d.tagKey) : new Set([undefined]);
    const kinds = [...cases].map((tag) => fieldsOfCase(from.k, tag).get(name));
    if (!kinds.length || kinds.includes(undefined)) return refuse(spread, `\`${text}\` has no field ${name}, and this object needs it`, WRITE_IT);
    const other = kinds.find((x) => x && !sameKind(x, k));
    if (other) return refuse(spread, `\`${text}\` has a ${kindName(other)} as its ${name}, and this object needs a ${kindName(k)}`, WRITE_IT);
    return fieldRead(spread, from.value, name, `${text}.${name}`, scope);
  };

  /** `cond ? yes : no`: two values of one type. */
  const picked = async (e: ConditionalExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
    const cond = await condition(e.condition, scope);
    if (!cond) return undefined;
    const sides = await sidesOf(e.whenTrue, e.whenFalse);
    const first = await operand(sides.typed, want, scope);
    const both = first && (await withOther(sides, first, want ?? first.k, scope));
    if (!both) return undefined;
    const [yes, no] = both;
    if (kindName(yes.k) !== kindName(no.k)) return refuse(e, `one side of this \`?:\` is a ${kindName(yes.k)}, and the other is a ${kindName(no.k)}`, "give both sides the same type");
    return { v: "pick", cond, yes: yes.value, no: no.value, at: where(e) };
  };

  /** An array literal, read as a list of the item type its place expects. */
  const listOf = async (e: ArrayLiteralExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
    if (want?.k !== "array") return refuse(e, "this array literal isn't where an array type is expected", "give it an array type, e.g. a typed local: `const events: PaymentEvent[] = [...]`");
    const items: Value[] = [];
    for (const element of e.elements) {
      if (isSpreadElement(element)) return refuse(element, "a spread (`...`) in an array literal isn't translated yet", "write each item, or build the array in TypeScript and pass it in");
      const item = await value(element, want.item, scope);
      if (!item) return undefined;
      items.push(item);
    }
    return { v: "list", k: want.item, items, at: where(e) };
  };

  /** The type of an `over`'s value. */
  const kindOver = (v: Extract<Value, { v: "over" }>): K => {
    switch (v.how) {
      case "some":
      case "every": return BOOL;
      case "filter": return { k: "array", item: v.k };
      case "map": return { k: "array", item: v.to };
      case "count": return NAT;
    }
  };

  /** The type of `v`, which was read from `e`; undefined when it has none (already reported). */
  const kindOf = async (v: Value, e: Expression, scope: Scope): Promise<K | undefined> => {
    switch (v.v) {
      case "var": return scope.locals.get(v.name)?.k;
      case "field": return kindOfField(v, e, scope);
      case "pick": {
        const read = bare(e);
        return kindOf(v.yes, isConditionalExpression(read) ? read.whenTrue : read, scope);
      }
      case "is": return BOOL;
      case "make": return v.type;
      case "over": return kindOver(v);
      case "list": return { k: "array", item: v.k };
      case "call": return signatures.get(v.fn)?.ret;
      case "op": return OPS[v.op].ret;
      case "lit": return v.k;
    }
  };

  /** A field's declared type. The checker is asked only when a union's cases disagree on it, because it narrows a compared field to a literal. */
  const kindOfField = async (v: Extract<Value, { v: "field" }>, e: Expression, scope: Scope): Promise<K | undefined> => {
    const of = await kindOf(v.of, objectIn(e), scope);
    if (!of) return undefined;
    const d = declOf(of);
    const text = e.getText();
    if (d?.kind === "union" && d.tagKey === v.field) return refuse(e, `\`${text}\` is a union's tag, and it is read here as a value`, `compare it against a literal, e.g. \`${text} === ${JSON.stringify(d.cases[0]?.tag)}\``);
    const fields = d?.kind === "union" ? d.cases.flatMap((c) => c.fields) : d?.kind === "record" ? d.fields : [];
    const kinds = new Map(fields.filter((f) => f.ts === v.field).map((f) => [JSON.stringify(f.type), f.type]));
    if (kinds.size > 1) return kindAt(e, text);
    const [k] = kinds.values();
    return k ?? refuse(e, `\`${text}\` isn't a field of one of your declared types`, "read a field the type declares");
  };

  /** `e` read as a boolean. JavaScript also takes any other value as a condition; Bend doesn't. */
  const condition = async (e: Expression, scope: Scope): Promise<Value | undefined> => {
    const read = await operand(e, undefined, scope);
    if (!read) return undefined;
    return read.k.k === "bool" ? read.value : refuse(e, `\`${e.getText()}\` is used as a condition, and it is a ${kindName(read.k)}, not a boolean`, "write the comparison, e.g. `amount !== 0`");
  };

  /** `&&`, `||` or `!` over conditions. */
  const connected = async (e: Expression, op: OpName, operands: readonly Expression[], scope: Scope): Promise<Value | undefined> => {
    const args: Value[] = [];
    for (const operand of operands) {
      const v = await condition(operand, scope);
      if (!v) return undefined;
      args.push(v);
    }
    return { v: "op", op, args, at: where(e) };
  };

  type Operand = { readonly value: Value; readonly k: K };
  /** `e` read as a value, with its type. */
  const operand = async (e: Expression, want: K | undefined, scope: Scope): Promise<Operand | undefined> => {
    const v = await value(e, want, scope);
    const k = v && (await kindOf(v, e, scope));
    return v && k && { value: v, k };
  };

  /** Both of `sides` in the order they are written, given the typed one, with the other read as a `want`. */
  const withOther = async (sides: Sides, typed: Operand, want: K, scope: Scope): Promise<readonly [Operand, Operand] | undefined> => {
    const other = await operand(sides.other, want, scope);
    return other && (sides.swapped ? [other, typed] : [typed, other]);
  };

  /** Two expressions of one type, in the order they are written. One with no type of its own takes the other's; when neither has one, they take `want`. */
  const both = async (left: Expression, right: Expression, want: K | undefined, scope: Scope): Promise<readonly [Operand, Operand] | undefined> => {
    const sides = await sidesOf(left, right);
    const typed = await operand(sides.typed, want, scope);
    return typed && withOther(sides, typed, typed.k, scope);
  };

  /** What `v`, read from `e`, is compared by: its own value, or the tag of `of` when it is a union's tag or a string-literal type. */
  const comparedBy = async (v: Value, e: Expression, scope: Scope): Promise<{ readonly of: Value; readonly k: K; readonly tag: boolean } | undefined> => {
    if (v.v === "field") {
      const owner = await kindOf(v.of, objectIn(e), scope);
      if (!owner) return undefined;
      const d = declOf(owner);
      if (d?.kind === "union" && d.tagKey === v.field) return { of: v.of, k: owner, tag: true };
    }
    const k = await kindOf(v, e, scope);
    return k && { of: v, k, tag: declOf(k)?.kind === "enum" };
  };

  /** The types `e` can have there: a union's members, or its one type. */
  const membersAt = async (e: Expression): Promise<readonly Type[]> => {
    const type = await checker.getTypeAtLocation(e);
    return type.isUnionType() ? await type.getTypes() : [type];
  };
  /** The tags the union read by `read` (its tag field) can have there, by TypeScript's narrowing. */
  const tagsAt = async (read: Expression): Promise<ReadonlySet<string>> => {
    const members = await membersAt(read);
    return new Set(members.flatMap((m) => (m.isStringLiteralType() ? [m.value] : [])));
  };
  /** The tags (field `tagKey`) that the object `e` can have there, by TypeScript's narrowing. */
  const tagsOf = async (e: Expression, tagKey: string): Promise<ReadonlySet<string>> => {
    const tags = new Set<string>();
    for (const member of await membersAt(e)) {
      const field = await checker.getPropertyOfType(member, tagKey);
      const type = field && (await checker.getTypeOfSymbol(field));
      if (type?.isStringLiteralType()) tags.add(type.value);
    }
    return tags;
  };

  /** A comparison of two values of one type, or of a tag with a literal. */
  const compared = async (e: BinaryExpression, by: Comparison, scope: Scope): Promise<Value | undefined> => {
    const token = e.operatorToken.getText();
    const at = where(e);
    const negatedIf = (negated: boolean, answer: Value): Value => (negated ? { v: "op", op: "bool.not", args: [answer], at } : answer);
    const sides = await sidesOf(e.left, e.right);
    const typed = await value(sides.typed, undefined, scope);
    const subject = typed && (await comparedBy(typed, sides.typed, scope));
    if (!subject) return undefined;
    const { of, k, tag } = subject;
    if ((by === "eq" || by === "ne") && (tag || declOf(k)?.kind === "union")) {
      const literal = tag ? await textOf(sides.other) : undefined;
      if (literal === undefined) return refuse(e, ...noLiteral(token, k));
      // A law has no `if` to put the test in, so core says how to write it instead.
      if (of.v === "var" && declOf(k)?.kind === "union" && scope.law === undefined && !scope.tested.has(of.name)) scope.tested.set(of.name, await tagsAt(bare(sides.typed)));
      return negatedIf(by === "ne", { v: "is", of, type: k, tags: [literal], at });
    }
    const how = comparing(k, by);
    if (!how) return refuse(e, ...noComparison(token, k));
    const operands = await withOther(sides, { value: typed, k }, k, scope);
    if (!operands) return undefined;
    const [left, right] = operands;
    const why = unlike(token, left.k, right.k);
    if (why) return refuse(e, ...why);
    return negatedIf(how.negated, { v: "op", op: how.op, args: [left.value, right.value], at });
  };

  /** Arithmetic on two numbers, or `+` on two strings: the value of `a + b`, or the one `a += b` assigns. `floored` is whether `Math.floor` is around it, which makes a division whole. */
  const calculated = async (e: BinaryExpression, by: Arithmetic | undefined, want: K | undefined, scope: Scope, floored = false): Promise<Value | undefined> => {
    const operands = await both(e.left, e.right, want, scope);
    if (!operands) return undefined;
    const [left, right] = operands;
    const op = operationOn(e.operatorToken.getText(), by, left.k, right.k);
    if (typeof op !== "string") return refuse(e, ...op);
    if (op === "nat.div" && !floored) {
      const divisor = e.right.getText();
      const quotient = `${e.left.getText()} / ${isBinaryExpression(e.right) ? `(${divisor})` : divisor}`;
      return refuse(e, `${quotient} gives a fraction in JavaScript`, `write Math.floor(${quotient}) for whole-number division`);
    }
    return { v: "op", op, args: [left.value, right.value], at: where(e) };
  };

  /** `-x`: a negative literal, or an Int negated. No other number is below zero. */
  const negated = async (e: PrefixUnaryExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
    const at = where(e);
    const written = negativeIn(e);
    if (written !== undefined && isInt(want ?? INT)) return { v: "lit", k: INT, value: written, at };
    const read = await operand(e.operand, want, scope);
    if (!read) return undefined;
    return isInt(read.k) ? { v: "op", op: "int.neg", args: [read.value], at } : refuse(e, ...noArithmetic("-", read.k));
  };

  /** `Math.min(a, b)` or `Math.max(a, b)`, on two Nats. */
  const extreme = async (e: CallExpression, name: "min" | "max", scope: Scope): Promise<Value | undefined> => {
    const form = `Math.${name}`;
    const USE_IT = `write ${form}(a, b) on two Nat values, one inside another for more`;
    const [first, second, ...more] = e.arguments;
    if (!first || !second || more.length) return refuse(e, `${form} is translated only as ${form}(a, b), and it is given ${e.arguments.length} argument(s)`, USE_IT);
    const operands = await both(first, second, undefined, scope);
    if (!operands) return undefined;
    const other = operands.find(({ k }) => k.k !== "num" || k.bend !== "Nat");
    if (other) return refuse(e, `${form} on ${kindName(other.k)} isn't translated yet (only ${form}(a, b) on two Nat values is)`, USE_IT);
    return { v: "op", op: `nat.${name}`, args: operands.map((o) => o.value), at: where(e) };
  };

  /** A template string: its texts and its parts, joined from left to right. */
  const joinedText = async (e: TemplateExpression, scope: Scope): Promise<Value | undefined> => {
    const at = where(e);
    const text = (value: string): readonly Value[] => (value ? [{ v: "lit", k: STRING, value, at }] : []);
    const pieces = [...text(e.head.text)];
    for (const { expression, literal } of e.templateSpans) {
      const part = await operand(expression, STRING, scope);
      if (!part) return undefined;
      if (part.k.k !== "string") return refuse(expression, `\`${expression.getText()}\` is a ${kindName(part.k)} in a template string, and only a string can be joined`, CONVERT_OUTSIDE);
      pieces.push(part.value, ...text(literal.text));
    }
    return pieces.reduce((before, piece) => ({ v: "op", op: "string.concat", args: [before, piece], at }));
  };

  /** The function of JavaScript's own `Math` that a call calls; undefined for any other call. */
  const mathIn = async ({ expression }: CallExpression): Promise<string | undefined> => {
    if (!isPropertyAccessExpression(expression) || !isIdentifier(expression.expression)) return undefined;
    const named = await checker.getSymbolAtLocation(expression.expression);
    const global = await checker.resolveName("Math", SymbolFlags.Value);
    return named && named.id === global?.id ? expression.name.text : undefined;
  };

  /** Whether `method` is one of an array's. */
  const isOnArray = async (method: PropertyAccessExpression): Promise<boolean> => checker.isArrayType(await checker.getTypeAtLocation(method.expression));

  /** An array, and the type of its items. */
  type Items = { readonly list: Value; readonly item: K };
  /** `e` read as an array to go over. */
  const itemsOf = async (e: Expression, scope: Scope): Promise<Items | undefined> => {
    const read = await operand(e, undefined, scope);
    if (!read) return undefined;
    const { k, value: list } = read;
    return k.k === "array" ? { list, item: k.item } : refuse(e, `\`${e.getText()}\` is a ${kindName(k)}, and only an array can be looped over`, "loop over an array, or build one in TypeScript and pass it in");
  };

  /** A call of an array's `method`. */
  const overArray = async (e: CallExpression, method: PropertyAccessExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
    const name = method.name.text;
    if (method.questionDotToken || e.questionDotToken) return refuse(e, ...OPTIONAL_READ);
    const why = noMethod(name);
    if (why) return refuse(e, ...why);
    const [only, ...more] = e.arguments;
    if (!only || more.length) return refuse(e, `\`${name}\` is translated only with one argument, and it is given ${e.arguments.length}`, name === "includes" ? "write `xs.includes(x)`" : WRITE_CALLBACK);
    const items = await itemsOf(method.expression, scope);
    if (!items) return undefined;
    return isCallbackMethod(name) ? overEach(e, name, only, items, want, scope) : included(e, only, items, scope);
  };

  /** `xs.some((x) => cond)` and its like: `callback`'s expression, with its parameter as the item. */
  const overEach = async (e: CallExpression, how: CallbackMethod, callback: Expression, { list, item: k }: Items, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
    const read = callbackIn(callback);
    if (typeof read === "string") return refuse(callback, `${read} isn't translated yet`, WRITE_CALLBACK);
    const symbol = await checker.getSymbolAtLocation(read.item);
    if (!symbol) return undefined;
    const { name: item, scope: inside } = bind(scope, symbol, read.item.text, { k, by: "parameter" });
    const at = where(e);
    if (how === "map") {
      const made = await operand(read.gives, want?.k === "array" ? want.item : undefined, inside);
      return made && { v: "over", how, list, item, k, to: made.k, body: made.value, at };
    }
    const body = await condition(read.gives, inside);
    return body && { v: "over", how, list, item, k, body, at };
  };

  /** `xs.includes(sought)`: whether some item equals it. */
  const included = async (e: CallExpression, sought: Expression, { list, item: k }: Items, scope: Scope): Promise<Value | undefined> => {
    const at = where(e);
    const someItem = (test: (item: Value) => Value): Value => {
      const { name } = hold(scope, nameFor(k), { k, by: "const" });
      return { v: "over", how: "some", list, item: name, k, body: test({ v: "var", name, at }), at };
    };
    if (declOf(k)?.kind === "enum") {
      const tag = await textOf(sought);
      return tag === undefined ? refuse(e, ...noLiteral("`includes`", k)) : someItem((of) => ({ v: "is", of, type: k, tags: [tag], at }));
    }
    const how = comparing(k, "eq");
    if (!how) return refuse(e, ...noComparison("`includes`", k));
    const read = await operand(sought, k, scope);
    if (!read) return undefined;
    const why = unlike("`includes`", k, read.k);
    return why ? refuse(e, ...why) : someItem((item) => ({ v: "op", op: how.op, args: [item, read.value], at }));
  };

  /** The variable whose tag `read` reads: `x.tag` of a union, or `x` itself when it is a set of string literals. */
  const tagReadBy = async (read: Expression, scope: Scope): Promise<string | undefined> => {
    const subject = isPropertyAccessExpression(read) && !read.questionDotToken ? read.expression : read;
    const on = isIdentifier(subject) ? await nameIn(subject, scope) : undefined;
    const d = on === undefined ? undefined : declOf(scope.locals.get(on)?.k);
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
    const { typed, other } = await sidesOf(e.left, e.right);
    const tag = await textOf(other);
    const on = tag === undefined ? undefined : await tagReadBy(bare(typed), scope);
    return on && tag !== undefined ? { on, tags: [tag], when: op === SyntaxKind.EqualsEqualsEqualsToken } : undefined;
  };

  /** Statements that bind names, and the scope after them. */
  type Bound = { readonly stmts: readonly Stmt[]; readonly scope: Scope };

  /** One `let` for each name an object pattern takes a field of record `of` by. */
  const takenApart = async (pattern: Exclude<BindingName, Identifier>, of: Operand, by: Local["by"], scope: Scope): Promise<Bound | undefined> => {
    if (isArrayBindingPattern(pattern)) return refuse(pattern, "an array pattern isn't translated yet", "bind one name at a time");
    if (declOf(of.k)?.kind !== "record") return refuse(pattern, `a pattern takes apart a ${kindName(of.k)} here, and only a record can be`, NAME_THE_VALUE);
    const fields = fieldsOfCase(of.k, undefined);
    const out: Stmt[] = [];
    let here = scope;
    for (const element of pattern.elements) {
      const taken = takenBy(element);
      if (typeof taken === "string") return refuse(element, `${taken} isn't translated yet`, NAME_THE_VALUE);
      const { name, field } = taken;
      const k = fields.get(field);
      if (!k) return refuse(element, `${kindName(of.k)} has no field ${field}`, "take a field the type declares");
      const symbol = await checker.getSymbolAtLocation(name);
      if (!symbol) return undefined;
      const at = where(element);
      const bound = bind(here, symbol, name.text, { k, by });
      out.push({ s: "let", name: bound.name, k, value: { v: "field", of: of.value, field, at }, at });
      here = bound.scope;
    }
    return { stmts: out, scope: here };
  };

  /** A value that arrives under one name, as a parameter or a loop's item: that name, and what a pattern written in its place binds. */
  const received = async (to: BindingName, k: K, by: Local["by"], scope: Scope): Promise<(Bound & { readonly name: string }) | undefined> => {
    if (isIdentifier(to)) {
      const symbol = await checker.getSymbolAtLocation(to);
      return symbol && { ...bind(scope, symbol, to.text, { k, by }), stmts: [] };
    }
    const held = hold(scope, nameFor(k), { k, by });
    const taken = await takenApart(to, { value: { v: "var", name: held.name, at: where(to) }, k }, by, held.scope);
    return taken && { ...taken, name: held.name };
  };

  /** What declaration `d` binds to `of`: its name, or each name of its pattern. */
  const boundTo = async (d: VariableDeclaration, of: Operand, by: Local["by"], scope: Scope): Promise<Bound | undefined> => {
    if (!isIdentifier(d.name)) return takenApart(d.name, of, by, scope);
    const symbol = await checker.getSymbolAtLocation(d.name);
    if (!symbol) return undefined;
    const bound = bind(scope, symbol, d.name.text, { k: of.k, by });
    return { stmts: [{ s: "let", name: bound.name, k: of.k, value: of.value, at: where(d) }], scope: bound.scope };
  };

  /** A `const` or `let` statement's bindings, and the scope after them. */
  const lets = async (st: VariableStatement, scope: Scope): Promise<Bound | undefined> => {
    const by = declaredBy(st.declarationList);
    if (!by) return refuse(st, "a `var` or `using` local isn't translated yet", "declare it with const, or with let when it is assigned again");
    const out: Stmt[] = [];
    let here = scope;
    for (const d of st.declarationList.declarations) {
      const written = d.name.getText();
      if (!d.initializer) return refuse(d, `\`${written}\` has no value`, "give the local its value where it is declared");
      const declared = d.type ? await kindAt(d.name, `${by} ${written}`) : undefined;
      if (d.type && !declared) return undefined;
      const v = await value(d.initializer, declared, here);
      const k = declared ?? (v && (await kindOf(v, d.initializer, here)));
      if (!v || !k) return undefined;
      const bound = await boundTo(d, { value: v, k }, by, here);
      if (!bound) return undefined;
      out.push(...bound.stmts);
      here = bound.scope;
    }
    return { stmts: out, scope: here };
  };

  /** Why `target` can't be assigned to: only a `let` local can. */
  const unassignable = async (target: Expression, scope: Scope): Promise<undefined> => {
    const text = target.getText();
    if (isPropertyAccessExpression(target)) return refuse(target, `\`${text}\` is a field, and it is assigned here`, "build a new object with the changed field");
    if (isElementAccessExpression(target)) return refuse(target, `\`${text}\` is an item of an array or object, and it is assigned here`, "build a new array with the changed item");
    if (!isIdentifier(target)) return refuse(target, "destructuring isn't translated yet", "assign one local at a time");
    const name = await nameIn(target, scope);
    const local = name === undefined ? undefined : scope.locals.get(name);
    return local ? refuse(target, `\`${text}\` is a ${local.by}, and it is assigned here`, "copy it into a let local first") : unknownName(target);
  };

  /** An assignment: what it assigns to, the expression its value comes from, and that value, given the local it assigns to. */
  type Assignment = { readonly to: Expression; readonly from: Expression; readonly valueFor: (name: string, k: K) => Promise<Value | undefined> };

  /** The assignment `e` makes: `x = value`, `x += value` and its like, or `x++` and its like. Undefined when it makes none. */
  const assignmentIn = (e: Expression, scope: Scope): Assignment | undefined => {
    const step = stepIn(e);
    if (step) return { to: step.target, from: e, valueFor: (name, k) => Promise.resolve(stepped(e, step.by, name, k)) };
    if (!isBinaryExpression(e)) return undefined;
    if (e.operatorToken.kind === SyntaxKind.EqualsToken) return { to: e.left, from: e.right, valueFor: (_, k) => value(e.right, k, scope) };
    const compound = COMPOUND.get(e.operatorToken.kind);
    return compound === undefined ? undefined : { to: e.left, from: e, valueFor: (_, k) => calculated(e, ARITHMETIC.get(compound), k, scope) };
  };

  /** What the step `e` gives local `name` of type `k`: 1 more or 1 less. */
  const stepped = (e: Expression, by: "+" | "-", name: string, k: K): Value | undefined => {
    const op = k.k === "num" ? calculating(k, by === "+" ? "add" : "sub") : undefined;
    if (!op) return refuse(e, ...noArithmetic(`${by}${by}`, k));
    const at = where(e);
    return { v: "op", op, args: [{ v: "var", name, at }, { v: "lit", k, value: 1, at }], at };
  };

  /** A statement that is an expression: only an assignment to a `let` local has a meaning in Bend. */
  const setOf = async (st: ExpressionStatement, scope: Scope): Promise<Stmt | undefined> => {
    const e = bare(st.expression);
    const assignment = assignmentIn(e, scope);
    if (!assignment) {
      const method = methodIn(e);
      const why = method && noMethod(method.name.text);
      return why && (await isOnArray(method)) ? refuse(st, ...why) : refuseForm(st, refusalOf(e));
    }
    const target = bare(assignment.to);
    const name = isIdentifier(target) ? await nameIn(target, scope) : undefined;
    const local = name === undefined ? undefined : scope.locals.get(name);
    if (name === undefined || local?.by !== "let") return unassignable(target, scope);
    const v = await assignment.valueFor(name, local.k);
    const k = v && (await kindOf(v, assignment.from, scope));
    if (!k) return undefined;
    // TypeScript takes any number for a `let` whose type came from a literal: `let n = 0` is a Nat here.
    if (k.k === "num" && kindName(k) !== kindName(local.k)) return refuse(e, `\`${target.getText()}\` is a ${kindName(local.k)}, and it is assigned a ${kindName(k)}`, `declare it with its type, e.g. \`let ${target.getText()}: ${kindName(k)} = ...\``);
    scope.tested.delete(name);
    return { s: "set", name, value: v, at: where(st) };
  };

  /** `for (const x of xs) body`, over an array. */
  const eachOf = async (st: ForOfStatement, ret: K, scope: Scope): Promise<Stmt | undefined> => {
    const head = st.initializer;
    if (st.awaitModifier) return refuse(st, "a `for await` loop isn't translated yet", "await the items in TypeScript, and pass them in as an array");
    const d = isVariableDeclarationList(head) && isConst(head) ? head.declarations[0] : undefined;
    if (!d) return refuse(head, "a `for...of` loop is translated only when it declares its item with const", "write `for (const x of xs)`");
    const items = await itemsOf(st.expression, scope);
    if (!items) return undefined;
    const { list, item: k } = items;
    const item = await received(d.name, k, "const", scope);
    const body = item && (await stmts([st.statement], ret, item.scope));
    return body && { s: "each", item: item.name, k, list, body: [...item.stmts, ...body], at: where(st) };
  };

  const ifOf = async (st: IfStatement, ret: K, scope: Scope): Promise<Stmt | undefined> => {
    const at = where(st);
    const test = await tagTest(st.expression, scope);
    if (test) scope.tested.delete(test.on);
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
    // A tag tested in this list isn't known after it.
    const tested = new Map(scope.tested);
    let here: Scope = { ...scope, tested };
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
      } else {
        const read = await stmtOf(st, ret, here);
        if (!read) return undefined;
        out.push(read);
      }
    }
    // A variable this list branches on, or sets, may have fewer cases after it than where its tag was tested.
    for (const [name, cases] of scope.tested) if (tested.get(name) !== cases) scope.tested.delete(name);
    return out;
  };

  /** A statement that reads as one of the IR's and binds nothing for those after it. */
  const stmtOf = async (st: Statement, ret: K, scope: Scope): Promise<Stmt | undefined> => {
    if (isIfStatement(st)) return ifOf(st, ret, scope);
    if (isSwitchStatement(st)) return switchOf(st, ret, scope);
    if (isForOfStatement(st)) return eachOf(st, ret, scope);
    if (isExpressionStatement(st)) return setOf(st, scope);
    if (isBreakStatement(st) && leavesSwitch(st)) return refuse(st, ...EARLY_BREAK);
    return refuseForm(st);
  };

  /** Refuse `st`, for `why` when it is given, else for the kind of statement it is. */
  const refuseForm = (st: Statement, why?: Refusal): undefined => {
    const r = why ?? REFUSED.get(st.kind) ?? { what: "this statement", fix: "use const, let, assignment, return, if, for...of, and switch on a tag" };
    return refuse(st, `${r.what} isn't translated yet`, r.fix);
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
    scope.tested.delete(on);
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
      if (c.statements.some((s, j) => isBreakStatement(s) && j < c.statements.length - 1)) return refuse(c, ...EARLY_BREAK);
      const body = await stmts(bodyFrom(i), ret, scope);
      if (!body) return undefined;
      if (!isCaseClause(c)) { otherwise = body; continue; }
      const tag = await textOf(c.expression);
      if (tag === undefined) return refuse(c.expression, "a case label must be a string literal", "write the tag, e.g. `case \"paid\":`");
      arms.push({ tags: [tag], body });
    }
    return { s: "branch", on, arms, otherwise, at: where(st) };
  };

  // 3. Each function's signature, then its body. Reading a body finds the helpers it calls.
  type Signature = { readonly params: readonly { readonly name: BindingName; readonly k: K }[]; readonly ret: K };
  const readSignature = async ({ written: { fn, st }, target: { name, symbol } }: Found): Promise<Signature | undefined> => {
    if (fn.typeParameters?.length) return refuse(st, `${name} is generic`, "translate a concrete version (generic functions aren't translated yet)");
    if ((isFunctionDeclaration(fn) && fn.asteriskToken) || (getCombinedModifierFlags(fn) & ModifierFlags.Async) !== 0) return refuse(st, `${name} is async or a generator`, "Bend is pure: translate the pure part, and await or iterate in TypeScript");
    if (symbol.declarations.length > 1) return refuse(st, `${name} has overloads`, "translate one signature");
    const params: Signature["params"][number][] = [];
    for (const p of fn.parameters) {
      if (p.dotDotDotToken || p.questionToken || p.initializer) { refuse(p, "only required parameters are translated (no rest, optional or default)", "take the value as a plain parameter"); continue; }
      const k = await kindAt(p.name, `parameter ${p.name.getText()}`, `${name}'s signature`);
      if (k) params.push({ name: p.name, k });
    }
    const [signature] = await checker.getSignaturesOfType(await checker.getTypeOfSymbol(symbol), SignatureKind.Call);
    const ret = signature && (await kOf(await checker.getReturnTypeOfSignature(signature), `${where(st)} ${name}'s result`, `${name}'s signature`));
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

  /** A function's parameters, by their names in the IR, and what the patterns among them bind before its body runs. */
  type Opening = Bound & { readonly params: HostFn["params"] };
  const openingOf = async ({ params }: Signature): Promise<Opening | undefined> => {
    const names = new Map<BindingName, string>();
    const out: Stmt[] = [];
    let scope = emptyScope(undefined);
    // The names the app wrote come first, so none of them has to change for a pattern's.
    for (const { name: to, k } of [...params.filter((p) => isIdentifier(p.name)), ...params.filter((p) => !isIdentifier(p.name))]) {
      const param = await received(to, k, "parameter", scope);
      if (!param) return undefined;
      names.set(to, param.name);
      out.push(...param.stmts);
      scope = param.scope;
    }
    return { params: params.flatMap(({ name: to, k }) => { const name = names.get(to); return name === undefined ? [] : [{ name, k }]; }), stmts: out, scope };
  };

  const fns: HostFn[] = [];
  const readBody = async (f: Found): Promise<void> => {
    const { written: { fn, st }, target: { id, name } } = f;
    const signature = await signatureOf(f);
    const opening = signature && (await openingOf(signature));
    if (!opening) return;
    const { ret } = signature;
    const { params, scope } = opening;
    const body = !fn.body ? refuse(st, `${name} has no body`, "give it a body") : isBlock(fn.body) ? await stmts(fn.body.statements, ret, scope) : await returned(fn.body, ret, scope);
    if (body) fns.push({ id, name, doc: docOf(st), params, ret, body: [...opening.stmts, ...body], at: where(st) });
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
        const scope = params.reduce((within, p) => bind(within, p.symbol, p.name, { k: p.k, by: "parameter" }).scope, emptyScope(name));
        const given: Value[] = [];
        for (const when of claim.given) {
          const v = await condition(when, scope);
          if (v) given.push(v);
        }
        // A side like `[]` has no type of its own, so the other gives the law's type.
        const sides = await both(claim.lhs, claim.rhs, undefined, scope);
        if (!sides || given.length !== claim.given.length) continue;
        const [{ value: lhs, k }, { value: rhs, k: other }] = sides;
        const why = mixing("eq", k, other);
        if (why) { refuse(claim.lhs, ...why); continue; }
        laws.push({ name, doc: docOf(st), params: params.map(({ name: n, k: pk }) => ({ name: n, k: pk })), given, lhs, rhs, k, at: where(st), file: file.fileName });
      }
    }
  }

  // 5. The arithmetic of every function and law, where JavaScript and Bend could disagree on it.
  const reportRange = (found: RangeFinding, under: (condition: string) => string): void => {
    const [problem, fix] = rangeProblem(found, under);
    problems.push({ where: found.at, problem, fix });
  };
  for (const found of checkRanges(fns, decls)) reportRange(found, inFunction);
  // A law can also take a function's own operation out of range: that one is guarded in the function.
  for (const found of checkLawRanges(laws, fns, decls)) reportRange(found, isLawsFile(found.at.replace(/:\d+$/, "")) ? inLaw : inFunction);
  const targetsOf = (list: Iterable<Found>): Target[] => [...list].map((f) => f.target);
  return { targets: targetsOf(selected), helpers: targetsOf(helpers.values()), fns, laws, problems };
}
