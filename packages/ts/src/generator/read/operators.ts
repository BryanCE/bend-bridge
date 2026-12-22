/**
 * Operators to host operations: logic, comparisons, tag tests, arithmetic and joined strings, with the operation each type has and why any other is refused.
 *
 * @module
 */
import { TypeFlags } from "typescript/async";
import { SyntaxKind } from "typescript/ast";
import type { BinaryExpression, CallExpression, Expression, Node, PrefixUnaryExpression, TemplateExpression } from "typescript/ast";
import { isBinaryExpression, isCallExpression, isNumericLiteral, isOptionalChain, isPrefixUnaryExpression, isSpreadElement } from "typescript/ast/is";
import { innerOf, tagsOf } from "@bend-bridge/core";
import type { K, OpName, Value, Where } from "@bend-bridge/core";
import { caseNamed, sidesOf } from "./constants.ts";
import { COMPARISONS, type Comparison, emptinessIn, filledTest } from "./emptiness.ts";
import { type Advice, type Arithmetic, type Context, declOf, eitherIn, hold, isAll, kindName, membersAt, nameFor, NAT, type Operand, type Refusal, refuseForm, type Scope, type Sides, tagIs } from "./context.ts";
import { readOnce, tagWritten, toldBy, whenPresent } from "./narrowing.ts";
import { absenceTest, absenceValue, alike, bothPlain, isOpenable, lifted, type Openable, plainOnly, refuseOptional, refuseSeveral, widened } from "./optional.ts";
import { plainTest } from "./plains.ts";
import { bare, joinedBy, methodIn, negativeIn, objectIn, typeofIn } from "./syntax.ts";

const bitwise = (op: string): Refusal => ({ what: `this operator (\`${op}\`)`, fix: "compute the value in TypeScript, outside the proven function, and pass it in" });

const looseEquality = (op: string): Refusal => ({ what: `this operator (\`${op}\`)`, fix: "use === or !==" });

const conditionalAssignment = (op: string): Refusal => ({ what: `this operator (\`${op}\`)`, fix: "write an `if` with a plain assignment inside it" });

const ASSIGNED_VALUE: Refusal = { what: "an assignment used as a value", fix: "put the assignment on a line of its own, and use the local after it" };

/**
 * How an operator joins conditions: the operation it reads as, and the side of its left condition that its right one is read on. On the other side
 * the left one is the answer of the whole: `false` for `&&`, `true` for `||`.
 */
type Connective = { readonly op: OpName; readonly right: "yes" | "no" };

/** `&&`, as a list of conditions that all have to hold is joined. */
const AND: Connective = { op: "bool.and", right: "yes" };

/** `||`. */
const OR: Connective = { op: "bool.or", right: "no" };

/** Each operator between two conditions, by its token. */
const CONNECTIVES: ReadonlyMap<SyntaxKind, Connective> = new Map([
  [SyntaxKind.AmpersandAmpersandToken, AND],
  [SyntaxKind.BarBarToken, OR],
]);

/** The numbers with operations of their own, and how the names of those begin. */
const FAMILIES = { Nat: "nat", U32: "u32", Int: "int" } as const;

/** An operation that compares two values, whether it takes them the other way round, and whether its answer is negated. */
type Comparing = { readonly op: OpName; readonly swapped: boolean; readonly negated: boolean };

/** How two strings are compared, by whether they are equal or by whether one is before the other: `a > b` is `b < a`, and `a >= b` is `!(a < b)`. */
const TEXT_COMPARISONS: Readonly<Record<Comparison, Comparing>> = {
  eq: { op: "string.eq", swapped: false, negated: false },
  ne: { op: "string.eq", swapped: false, negated: true },
  lt: { op: "string.lt", swapped: false, negated: false },
  le: { op: "string.lt", swapped: true, negated: true },
  gt: { op: "string.lt", swapped: true, negated: false },
  ge: { op: "string.lt", swapped: false, negated: true },
};

/** How two values of type `k` are compared; undefined when bend-ts has no operation for it. */
export const comparing = (k: K, by: Comparison): Comparing | undefined => {
  if (k.k === "string") return TEXT_COMPARISONS[by];
  return k.k === "num" && k.bend !== "F32" ? { op: `${FAMILIES[k.bend]}.${by}`, swapped: false, negated: false } : undefined;
};

/** The arithmetic each operator does, by its token. Its operands' type picks the operation ({@link calculating}). `/` has one only inside a function of `Math`'s that makes it whole, and `**` is a product ({@link powered}). */
export const ARITHMETIC: ReadonlyMap<SyntaxKind, Arithmetic> = new Map<SyntaxKind, Arithmetic>([
  [SyntaxKind.PlusToken, "add"],
  [SyntaxKind.MinusToken, "sub"],
  [SyntaxKind.AsteriskToken, "mul"],
  [SyntaxKind.SlashToken, "div"],
  [SyntaxKind.PercentToken, "mod"],
  [SyntaxKind.AsteriskAsteriskToken, "pow"],
]);

/** The operation that does each arithmetic on two numbers of a type. A Nat has no sign, so it is cut to a whole number as it is rounded down. */
const CALCULATIONS: Readonly<Record<"Nat" | "Int", Readonly<Partial<Record<Arithmetic, OpName>>>>> = {
  Nat: { add: "nat.add", sub: "nat.sub", mul: "nat.mul", div: "nat.div", div_ceil: "nat.div_ceil", div_trunc: "nat.div", mod: "nat.mod" },
  Int: { add: "int.add", sub: "int.sub", mul: "int.mul", div: "int.div_floor", div_trunc: "int.div_trunc", mod: "int.rem" },
};

/** The operation that does `by` on two numbers of type `k`; undefined when bend-ts has none, and for any other type. */
export const calculating = (k: K, by: Arithmetic | undefined): OpName | undefined =>
  k.k === "num" && (k.bend === "Nat" || k.bend === "Int") && by !== undefined ? CALCULATIONS[k.bend][by] : undefined;

/** The arithmetic operator in each compound assignment, by the assignment's token. */
export const COMPOUND: ReadonlyMap<SyntaxKind, SyntaxKind> = new Map([
  [SyntaxKind.PlusEqualsToken, SyntaxKind.PlusToken],
  [SyntaxKind.MinusEqualsToken, SyntaxKind.MinusToken],
  [SyntaxKind.AsteriskEqualsToken, SyntaxKind.AsteriskToken],
  [SyntaxKind.SlashEqualsToken, SyntaxKind.SlashToken],
  [SyntaxKind.PercentEqualsToken, SyntaxKind.PercentToken],
  [SyntaxKind.AsteriskAsteriskEqualsToken, SyntaxKind.AsteriskAsteriskToken],
]);

/** The refusal of each other binary operator, by its token. */
export const REFUSED_OPERATORS: ReadonlyMap<SyntaxKind, Refusal> = new Map([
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

export const STRING: K = { k: "string" };

export const BOOL: K = { k: "bool" };

export const INT: K = { k: "num", bend: "Int" };

const isInt = (k: K): boolean => k.k === "num" && k.bend === "Int";

const isNat = (k: K): boolean => k.k === "num" && k.bend === "Nat";

/** Why the two sides of `form`, which gives one or the other, are refused: they are of types `first` and `second`. Undefined when those are one type, apart from being optional. */
export const unlikeSides = (form: string, first: K, second: K): Advice | undefined =>
  kindName(innerOf(first)) === kindName(innerOf(second)) ? undefined : [`one side of this \`${form}\` is a ${kindName(first)}, and the other is a ${kindName(second)}`, "give both sides the same type"];

/** `sides`, which `form` at `e` gives one or the other of, as two values of one type. */
export const oneKind = (cx: Context, e: Expression, form: string, sides: readonly [Operand, Operand]): readonly [Operand, Operand] | undefined => {
  const [first, second] = alike(cx, sides);
  const why = unlikeSides(form, first.k, second.k);
  return why ? cx.refuse(e, ...why) : [first, second];
};

/** `yes` where `cond` holds, and `no` where it doesn't, as `e` writes it. */
export const pickedBy = (cx: Context, e: Expression, cond: Value, [yes, no]: readonly [Operand, Operand]): Value => ({ v: "pick", cond, yes: yes.value, no: no.value, at: cx.where(e) });

/** Why arithmetic operator `token` on a value of type `k` is refused. */
export const noArithmetic = (token: string, k: K): Advice => [
  `${token} on ${kindName(k)} isn't translated yet (only +, -, *, **, %, Math.floor(a / b) and Math.trunc(a / b) on Nat and Int are, Math.ceil(a / b) on Nat, and + on string)`,
  "write it with those, or compute it outside the proven function and pass the result in",
];

/** Why `token` on values of types `left` and `right`, once they are {@link alike}, is refused: they are different, and one is an Int. Undefined when that isn't so. */
export const mixing = (token: string, left: K, right: K): Advice | undefined =>
  left.k === "num" && right.k === "num" && left.bend !== right.bend && (isInt(left) || isInt(right)) ? [`${token} mixes ${left.bend} and ${right.bend}`, "keep the two apart: bend-ts has no conversion yet"] : undefined;

/** Why comparing a `left` with a `right` by `token` is refused; undefined when they are one type. */
export const unlike = (token: string, left: K, right: K): Advice | undefined =>
  kindName(left) === kindName(right) ? undefined : (mixing(token, left, right) ?? [`${token} compares a ${kindName(left)} with a ${kindName(right)}`, "compare two values of the same type"]);

/** The numbers with operations of their own, and then `others`, joined by `word`, as a message lists them. */
const familiesBy = (word: "and" | "or", ...others: readonly string[]): string => [...Object.keys(FAMILIES), ...others].join(", ").replace(/, (?=\w+$)/, ` ${word} `);

/** Why comparing two values of type `k` by `token` is refused, when no operation does it. */
export const noComparison = (token: string, k: K): Advice => [`${token} on ${kindName(k)} isn't translated yet (only ${familiesBy("and", "string")} are, and boolean with === and !==)`, `compare ${familiesBy("or", "string")} values, or branch on a tag`];

/** Why comparing two values of union type `k` by `token` is refused, when neither is a literal and the two aren't tags of one set. */
const noLiteral = (token: string, k: K): Advice => [`${token} compares two values of the union type ${kindName(k)}`, "compare each against a literal"];

export const CONVERT_OUTSIDE = "convert it outside the proven function";

/** Why the call `e` is refused, where what it calls is no function bend-ts translates. */
export const notTranslated = ({ expression }: CallExpression): Advice => [
  `\`${expression.getText()}\` isn't a function bend-ts translates`,
  "call a named function declared at the top level of one of your files, or compute the value outside the proven function and pass it in",
];

/** The operation `token`, which does `by`, is on a `left` and a `right`; or why it is refused. */
const operationOn = (token: string, by: Arithmetic | undefined, left: K, right: K): OpName | Advice => {
  const op = calculating(left, by);
  if (!op) return noArithmetic(token, left);
  return calculating(right, by) ? (mixing(token, left, right) ?? op) : noArithmetic(token, right);
};

/** One condition or more. */
type Conditions = readonly [Value, ...Value[]];

/** `conditions` as one, joined from left to right. */
const joinedAs = (by: Connective, [first, ...rest]: Conditions): Value => rest.reduce<Value>((before, next) => ({ v: "op", op: by.op, args: [before, next], at: before.at }), first);

/** Whether two values are equal, as `e` in `scope` compares them. */
type Equality = (left: Value, right: Value, e: Node, scope: Scope) => Value | undefined;

/** Whether two tags of one set of string literals are one, as `e` compares them: whether the text of each is. */
const sameText = (cx: Context, e: Node, [left, right]: readonly [Operand, Operand], scope: Scope): Value | undefined => {
  const text = tagWritten(cx, e, left, STRING, scope);
  const other = text && tagWritten(cx, e, right, STRING, scope);
  return other && { v: "op", op: "string.eq", args: [text, other], at: cx.where(e) };
};

/** How two plain values of type `k` are told equal as `===` tells it, whatever writes them; undefined when bend-ts can't. */
export const equality = (cx: Context, k: K): Equality | undefined => {
  if (k.k === "bool") return (left, right, e) => booleansCompared(left, right, "eq", cx.where(e));
  const how = comparing(k, "eq");
  if (how) return (left, right, e) => ({ v: "op", op: how.op, args: [left, right], at: cx.where(e) });
  if (!isEnum(cx, k)) return undefined;
  // A tag that is written out names the one case to test for.
  return (left, right, e, scope) =>
    right.v === "make" && right.tag !== undefined ? { v: "is", of: left, type: k, tags: [right.tag], at: cx.where(e) } : sameText(cx, e, [{ value: left, k }, { value: right, k }], scope);
};

/** What `cond` always is, where it is a literal; undefined for any other condition. */
export const settled = (cond: Value): boolean | undefined => (cond.v === "lit" && typeof cond.value === "boolean" ? cond.value : undefined);

/** The conditions that `first` and `rest` are, joined by `&&` or `||`. What one tests is known in those after it, which are one condition with it when that opens the value. `whenOptional` is the fix for an optional value as the first. */
const conditionsIn = async (cx: Context, by: Connective, [first, second, ...more]: readonly [Expression, ...Expression[]], scope: Scope, whenOptional?: string): Promise<Conditions | undefined> => {
  const left = await cx.read.condition(cx, first, scope, whenOptional);
  if (!left || !second) return left && [left];
  // JavaScript never runs what a settled condition decides without, so nothing says that is read.
  const answered = settled(left);
  if (answered !== undefined) return answered === (by.right === "yes") ? conditionsIn(cx, by, [second, ...more], scope) : [left];
  const answer: Value = { v: "lit", k: BOOL, value: by.right === "no", at: cx.where(first) };
  const told = await toldBy(cx, first, left, scope, {
    read: (within) => conditionsIn(cx, by, [second, ...more], within[by.right]),
    values: (conditions) => ({ yes: answer, no: answer, [by.right]: joinedAs(by, conditions) }),
    only: by.right,
  });
  return told && ("chosen" in told ? [told.chosen] : [left, ...told.apart]);
};

/** `operands` joined by `&&` or `||`. */
const connected = async (cx: Context, by: Connective, operands: readonly [Expression, ...Expression[]], scope: Scope, whenOptional?: string): Promise<Value | undefined> => {
  const conditions = await conditionsIn(cx, by, operands, scope, whenOptional);
  return conditions && joinedAs(by, conditions);
};

/** Whether every one of `tests` holds, as `&&` between them says it. */
export const allOf = (cx: Context, tests: readonly [Expression, ...Expression[]], scope: Scope): Promise<Value | undefined> => connected(cx, AND, tests, scope);

/** `!x`, of a condition. */
const opposite = async (cx: Context, e: PrefixUnaryExpression, scope: Scope): Promise<Value | undefined> => {
  const read = await cx.read.condition(cx, e.operand, scope);
  return read && { v: "op", op: "bool.not", args: [read], at: cx.where(e) };
};

/** `of` where it is present, and else what `fallback` writes, which may be absent too: one type on both sides of the `form` that `e` writes. */
export const orElse = (cx: Context, e: Node, form: string, of: Openable, fallback: Expression, scope: Scope): Promise<Value | undefined> =>
  whenPresent(cx, e, of, scope, async (inner) => {
    const read = await cx.read.operand(cx, fallback, inner.k, scope);
    if (!read) return undefined;
    const none = widened(cx, read, inner.k);
    const why = unlikeSides(form, inner.k, none.k);
    return why ? cx.refuse(e, ...why) : { some: lifted(cx, inner, none.k).value, none: none.value };
  });

/** Whether TypeScript says that `e` can be absent there. */
const maybeAbsent = async (cx: Context, e: Expression): Promise<boolean> => (await membersAt(cx, e)).some(({ flags }) => (flags & (TypeFlags.Undefined | TypeFlags.Null)) !== 0);

/** `x ?? fallback`. */
const fallenBack = async (cx: Context, e: BinaryExpression, scope: Scope): Promise<Value | undefined> => {
  const of = await cx.read.operand(cx, e.left, undefined, scope);
  if (!of) return undefined;
  // A test such as `sku in stock` says that `stock[sku]` is present, and TypeScript doesn't take that from it.
  if (!isOpenable(of)) return (await maybeAbsent(cx, e.left)) ? of.value : cx.refuse(e, `\`${e.left.getText()}\` is a ${kindName(of.k)}, which is never absent`, "remove the `??` and what follows it");
  return orElse(cx, e, "??", of, e.right, scope);
};

/** What one side of a comparison is compared by: the value `of`, of type `k`, or its `tag`. */
type Compared = { readonly of: Value; readonly k: K; readonly tag: boolean };

/** Whether `k` is a set of string literals. */
const isEnum = (cx: Context, k: K): boolean => declOf(cx, k)?.kind === "enum";

/** What `v`, read from `e`, is compared by: its own value, or the tag of `of` when it is a union's tag or a string-literal type. */
export const comparedBy = async (cx: Context, v: Value, e: Expression, scope: Scope): Promise<Compared | undefined> => {
  if (v.v === "field") {
    const owner = await cx.read.kindOf(cx, v.of, objectIn(e), scope);
    if (!owner) return undefined;
    const d = declOf(cx, owner);
    if (d?.kind === "union" && d.tagKey === v.field) return { of: v.of, k: owner, tag: true };
  }
  const k = await cx.read.kindOf(cx, v, e, scope);
  return k && { of: v, k, tag: isEnum(cx, k) };
};

/** `answer`, or its opposite when it is `negated`. */
export const negatedIf = (negated: boolean, answer: Value, at: Where): Value => (negated ? { v: "op", op: "bool.not", args: [answer], at } : answer);

/** Whether two booleans are equal, or are not by `ne`. Beside one that is written out, the other is the answer or its opposite, and a tag test is that by what the other is. */
const booleansCompared = (left: Value, right: Value, by: "eq" | "ne", at: Where): Value => {
  const opposite = (of: Value): Value => negatedIf(true, of, at);
  const [known, beside] = settled(left) === undefined ? [settled(right), left] : [settled(left), right];
  if (known !== undefined) return negatedIf(known !== (by === "eq"), beside, at);
  const [test, cond] = left.v === "is" ? [left, right] : [right, left];
  if (test.v === "is") return { v: "pick", cond, ...(by === "eq" ? { yes: test, no: opposite(test) } : { yes: opposite(test), no: test }), at };
  const both = (a: Value, b: Value): Value => ({ v: "op", op: "bool.and", args: [a, b], at });
  return negatedIf(by === "ne", { v: "op", op: "bool.or", args: [both(left, right), both(opposite(left), opposite(right))], at }, at);
};

/** Two plain values that `e` compares by `by`, which it writes as `token`: a comparison, or the `-` of a comparator, which only numbers have. */
export const related = (cx: Context, e: Expression, token: string, by: Comparison, operands: readonly [Operand, Operand]): Value | undefined => {
  const at = cx.where(e);
  const [left, right] = alike(cx, operands);
  if ((by === "eq" || by === "ne") && left.k.k === "bool" && right.k.k === "bool") return booleansCompared(left.value, right.value, by, at);
  if (token === "-" && left.k.k === "string") return cx.refuse(e, ...noArithmetic(token, left.k));
  const how = comparing(left.k, by);
  if (!how) return cx.refuse(e, ...noComparison(token, operands[0].k));
  const why = unlike(token, left.k, right.k);
  if (why) return cx.refuse(e, ...why);
  return negatedIf(how.negated, { v: "op", op: how.op, args: how.swapped ? [right.value, left.value] : [left.value, right.value], at }, at);
};

/** Whether `e` is a string there, and not one of a set of literals. */
const isText = (cx: Context, e: Expression): Promise<boolean> => isAll(cx, e, TypeFlags.String);

/** `of`, read from `e`, as the text JavaScript writes for it: a string is its own, and a whole number's is its digits. */
export const asText = (cx: Context, e: Expression, of: Operand | undefined, scope: Scope): Value | undefined => {
  const plain = plainOnly(cx, e, of, scope);
  if (!plain) return undefined;
  const { value, k } = plain;
  if (k.k === "string") return value;
  if (k.k !== "num" || k.bend === "F32") return cx.refuse(e, `\`${bare(e).getText()}\` is a ${kindName(k)} used as text, and only a string, ${familiesBy("or")} can be`, CONVERT_OUTSIDE);
  return { v: "op", op: `${FAMILIES[k.bend]}.show`, args: [value], at: cx.where(e) };
};

/** `e` read as text ({@link asText}). */
export const textRead = async (cx: Context, e: Expression, scope: Scope): Promise<Value | undefined> => asText(cx, e, await cx.read.operand(cx, e, STRING, scope), scope);

/** `a + b` where JavaScript joins the two as text: one is a string, and the other is written as one. */
const textsAdded = async (cx: Context, e: BinaryExpression, scope: Scope): Promise<Value | undefined> => {
  const left = await textRead(cx, e.left, scope);
  const right = left && (await textRead(cx, e.right, scope));
  return right && { v: "op", op: "string.concat", args: [left, right], at: cx.where(e) };
};

/** The string methods that give the position of a text, which is -1 where it isn't there. */
const PLACES: ReadonlySet<string> = new Set(["indexOf", "lastIndexOf"]);

/** The comparisons of a position that ask only whether there is one, as they are written on either side of it, and whether each is true where there is. */
const FOUND: ReadonlyMap<string, boolean> = new Map([
  ["!== -1", true], [">= 0", true], ["> -1", true], ["=== -1", false], ["< 0", false], ["<= -1", false],
  ["-1 !==", true], ["0 <=", true], ["-1 <", true], ["-1 ===", false], ["0 >", false], ["-1 >=", false],
]);

/** The whole number `e` writes out, of either sign; undefined for any other expression. */
const wholeIn = (e: Expression): number | undefined => {
  const written = bare(e);
  return isNumericLiteral(written) ? Number(written.text) : negativeIn(written);
};

/** The string that `e` asks of whether it holds the text `sought`, by the position of that, and whether `e` is true where it does: `s.indexOf("@") !== -1`. Undefined for any other comparison. */
const soughtIn = async (cx: Context, e: BinaryExpression): Promise<{ readonly of: Expression; readonly sought: Expression; readonly isFound: boolean } | undefined> => {
  const token = e.operatorToken.getText();
  const [first, last] = [wholeIn(e.left), wholeIn(e.right)];
  const [place, asked] = last === undefined ? [bare(e.right), `${first} ${token}`] : [bare(e.left), `${token} ${last}`];
  const isFound = FOUND.get(asked);
  const method = methodIn(place);
  const [sought, ...more] = isCallExpression(place) ? place.arguments : [];
  if (isFound === undefined || !method || !PLACES.has(method.name.text) || !sought || more.length || isOptionalChain(place)) return undefined;
  return (await isAll(cx, method.expression, TypeFlags.StringLike)) ? { of: method.expression, sought, isFound } : undefined;
};

/** Whether `a` and `b` are the tags of one set of string literals, whichever types they are the tags of. */
const areOneSet = (cx: Context, a: K, b: K): boolean => {
  const [tags, others] = [tagsOf(a, cx.decls), tagsOf(b, cx.decls)];
  return tags.length === others.length && tags.every((tag) => others.includes(tag));
};

/** `side`, which `written` writes, compared by what `answer` gives where it is present. JavaScript never finds an absent value equal to one that is there. A `side` that is never absent is compared `by` the comparison itself, and one that has no comparison where it is present is refused. */
const wherePresent = async (cx: Context, e: Expression, written: Expression, side: Compared, by: "eq" | "ne", scope: Scope, answer: (plain: Compared, by: "eq" | "ne") => Value | undefined | Promise<Value | undefined>): Promise<Value | undefined> => {
  const of: Operand = { value: side.of, k: side.k };
  if (!isOpenable(of)) return answer(side, by);
  const { inner } = of.k;
  if (!equality(cx, inner)) return refuseOptional(cx, written, of.k, scope);
  const at = cx.where(e);
  const same = await whenPresent(cx, e, of, scope, async ({ value, k }) => {
    const some = await answer({ of: value, k, tag: isEnum(cx, k) }, "eq");
    return some && { some, none: { v: "lit", k: BOOL, value: false, at } };
  });
  return same && negatedIf(by === "ne", same, at);
};

/** What the other of `sides` is compared by, beside the plain value `first`. */
const besides = async (cx: Context, { other }: Sides, first: Compared, scope: Scope): Promise<Compared | undefined> => {
  if (!first.tag) {
    const read = await cx.read.operand(cx, other, first.k, scope);
    return read && { of: read.value, k: read.k, tag: false };
  }
  const read = await cx.read.value(cx, other, undefined, scope);
  return read && comparedBy(cx, read, other, scope);
};

/** Whether `first`, the typed one of `sides`, and `second` are equal, or are not by `ne`: two plain values, or two tags of one set. */
const plainsEqual = (cx: Context, e: BinaryExpression, by: "eq" | "ne", sides: Sides, first: Compared, second: Compared, scope: Scope): Value | undefined => {
  const token = e.operatorToken.getText();
  const [one, other]: readonly [Operand, Operand] = [{ value: first.of, k: first.k }, { value: second.of, k: second.k }];
  const written = sides.swapped ? ([other, one] as const) : ([one, other] as const);
  if (!first.tag) return plainOnly(cx, sides.other, other, scope) && related(cx, e, token, by, written);
  if (!second.tag || !areOneSet(cx, first.k, second.k)) return cx.refuse(e, ...noLiteral(token, first.k));
  const same = sameText(cx, e, written, scope);
  return same && negatedIf(by === "ne", same, cx.where(e));
};

/** Whether `first`, the typed one of `sides`, equals the other, or doesn't by `ne`. Either can be absent, and not both. */
const equalTo = (cx: Context, e: BinaryExpression, by: "eq" | "ne", sides: Sides, first: Compared, scope: Scope): Promise<Value | undefined> =>
  wherePresent(cx, e, sides.typed, first, by, scope, async (plain, how) => {
    const token = e.operatorToken.getText();
    const { of: value, k } = plain;
    if (eitherIn(cx, k)) return refuseSeveral(cx, sides.typed, { value, k }, scope);
    if (!plain.tag && declOf(cx, k)?.kind === "union") return cx.refuse(e, ...noLiteral(token, k));
    const at = cx.where(e);
    const named = plain.tag ? await caseNamed(cx, sides.other) : undefined;
    if (named !== undefined) return negatedIf(how === "ne", await tagIs(cx, objectIn(sides.typed), { value, k }, named, at, scope), at);
    const second = await besides(cx, sides, plain, scope);
    if (!second) return undefined;
    if (second.k.k === "maybe" && first.k.k === "maybe") return cx.refuse(e, `\`${e.getText()}\` compares two values that may both be absent`, "test each for undefined first");
    return wherePresent(cx, e, sides.other, second, how, scope, (other, asked) => plainsEqual(cx, e, asked, sides, plain, other, scope));
  });

/** A comparison of two values of one type, of a tag with a literal or another tag, or of a `typeof` with a literal. */
const compared = async (cx: Context, e: BinaryExpression, by: Comparison, scope: Scope): Promise<Value | undefined> => {
  const token = e.operatorToken.getText();
  const at = cx.where(e);
  const empty = emptinessIn(e);
  // Bend tells a string from the empty one with no count, which leaves a proof less to do.
  if (empty && (await isText(cx, empty.of))) {
    const text = plainOnly(cx, empty.of, await cx.read.operand(cx, empty.of, undefined, scope), scope);
    return text && related(cx, e, token, empty.by, [text, { value: { v: "lit", k: STRING, value: "", at }, k: STRING }]);
  }
  const filled = await filledTest(cx, e, scope);
  if (filled) return filled.is;
  const place = await soughtIn(cx, e);
  if (place) {
    const text = await textRead(cx, place.of, scope);
    const part = text && (await textRead(cx, place.sought, scope));
    return part && negatedIf(!place.isFound, { v: "op", op: "string.includes", args: [text, part], at }, at);
  }
  const equality = by === "eq" || by === "ne" ? by : undefined;
  const sides = await sidesOf(cx, e.left, e.right);
  const asked = equality && typeofIn(sides.typed);
  if (asked) {
    const test = await plainTest(cx, e, asked, sides.other, scope);
    const is = test && settled(test);
    return is === undefined ? test && negatedIf(by === "ne", test, at) : { v: "lit", k: BOOL, value: is === (by === "eq"), at };
  }
  const typed = await cx.read.value(cx, sides.typed, undefined, scope);
  const first = typed && (await comparedBy(cx, typed, sides.typed, scope));
  if (!first) return undefined;
  if (equality) return equalTo(cx, e, equality, sides, first, scope);
  const plain = plainOnly(cx, sides.typed, { value: typed, k: first.k }, scope);
  const operands = plain && bothPlain(cx, e.left, e.right, await cx.read.withOther(cx, sides, plain, plain.k, scope), scope);
  return operands && related(cx, e, token, by, operands);
};

/** A comparison: a test for absence where one side is `undefined` or `null`, else {@link compared} by `by`, which `==` and `!=` don't have. */
const tested = async (cx: Context, e: BinaryExpression, by: Comparison | undefined, scope: Scope): Promise<Value | undefined> => {
  const absence = await absenceTest(cx, e);
  if (absence) return absenceValue(cx, e, absence, scope);
  return by ? compared(cx, e, by, scope) : refuseForm(cx, e, looseEquality(e.operatorToken.getText()));
};

/** The largest exponent whose power is written out as a product. */
const MOST_FACTORS = 8;

const ANY_POWER: Refusal = {
  what: `a power whose exponent isn't a whole number from 0 to ${MOST_FACTORS} written out`,
  fix: `write the exponent as a literal up to ${MOST_FACTORS}, as in \`n ** 2\`, or compute the power outside the proven function and pass it in`,
};

/** `base ** exponent`, which `e` writes, as the product it is: `base` that many times over, and 1 for none. */
export const powered = async (cx: Context, e: Expression, base: Expression, exponent: Expression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const written = bare(exponent);
  const times = isNumericLiteral(written) ? Number(written.text) : undefined;
  if (times === undefined || !Number.isInteger(times) || times > MOST_FACTORS) return refuseForm(cx, e, ANY_POWER);
  const read = plainOnly(cx, base, await cx.read.operand(cx, base, want, scope), scope);
  if (!read) return undefined;
  const { value, k } = read;
  const op = calculating(k, "mul");
  if (!op) return cx.refuse(e, ...noArithmetic("**", k));
  const at = cx.where(e);
  if (times === 0) return { v: "lit", k, value: 1, at };
  if (times === 1) return value;
  return readOnce(at, read, scope, ({ value: factor }) => Array.from({ length: times - 1 }, () => factor).reduce((product, next) => ({ v: "op", op, args: [product, next], at }), factor));
};

/** Arithmetic on two numbers, or a `+` that joins text: the value of `a + b`, or the one `a += b` assigns. `rounded` is whether a function of `Math`'s is around it, which makes a division whole. */
export const calculated = async (cx: Context, e: BinaryExpression, by: Arithmetic | undefined, want: K | undefined, scope: Scope, rounded = false): Promise<Value | undefined> => {
  if (by === "add" && (await isText(cx, e))) return textsAdded(cx, e, scope);
  if (by === "pow") return powered(cx, e, e.left, e.right, want, scope);
  const operands = bothPlain(cx, e.left, e.right, await cx.read.both(cx, e.left, e.right, want, scope), scope);
  if (!operands) return undefined;
  const [left, right] = alike(cx, operands);
  const op = operationOn(e.operatorToken.getText(), by, left.k, right.k);
  if (typeof op !== "string") return cx.refuse(e, ...op);
  if (by === "div" && !rounded) {
    const divisor = e.right.getText();
    const quotient = `${e.left.getText()} / ${isBinaryExpression(e.right) ? `(${divisor})` : divisor}`;
    return cx.refuse(e, `${quotient} gives a fraction in JavaScript`, `write Math.floor(${quotient}) for whole-number division`);
  }
  return { v: "op", op, args: [left.value, right.value], at: cx.where(e) };
};

/** `-x`: a negative literal, or an Int negated. No other number is below zero. */
const negated = async (cx: Context, e: PrefixUnaryExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const at = cx.where(e);
  const written = negativeIn(e);
  // A place that takes no number, such as one for text, says nothing of which number this is.
  if (written !== undefined && (want?.k !== "num" || isInt(want))) return { v: "lit", k: INT, value: written, at };
  const plain = plainOnly(cx, e.operand, await cx.read.operand(cx, e.operand, want, scope), scope);
  if (!plain) return undefined;
  const read = want ? widened(cx, plain, want) : plain;
  return isInt(read.k) ? { v: "op", op: "int.neg", args: [read.value], at } : cx.refuse(e, ...noArithmetic("-", read.k));
};

/** `Math.min(a, ...xs)` or `Math.max(a, ...xs)`, on a Nat and an array of them, which `from` writes: the last value of a running one that starts as `a`. */
const extremeOf = async (cx: Context, e: CallExpression, name: "min" | "max", first: Expression, from: Expression, scope: Scope): Promise<Value | undefined> => {
  const start = plainOnly(cx, first, await cx.read.operand(cx, first, NAT, scope), scope);
  const list = start && plainOnly(cx, from, await cx.read.operand(cx, from, undefined, scope), scope);
  if (!list) return undefined;
  if (!isNat(start.k) || list.k.k !== "array" || !isNat(list.k.item)) return refuseForm(cx, e, { what: `Math.${name} on a ${kindName(start.k)} and the items of a ${kindName(list.k)}`, fix: `write Math.${name}(a, ...xs) with a Nat and a Nat[]` });
  const at = cx.where(e);
  const acc = hold(scope, name === "max" ? "most" : "least", { k: NAT, by: "const" });
  const item = hold(acc.scope, nameFor(NAT), { k: NAT, by: "const" });
  const body: Value = { v: "op", op: `nat.${name}`, args: [{ v: "var", name: acc.name, at }, { v: "var", name: item.name, at }], at };
  return { v: "over", how: "fold", list: list.value, item: item.name, k: NAT, acc: acc.name, init: start.value, to: NAT, body, at };
};

/** `Math.min(a, b)` or `Math.max(a, b)`, on two Nats, or on one and the items of an array ({@link extremeOf}). */
export const extreme = async (cx: Context, e: CallExpression, name: "min" | "max", scope: Scope): Promise<Value | undefined> => {
  const form = `Math.${name}`;
  const USE_IT = `write ${form}(a, b) on two Nat values, one inside another for more`;
  const [first, second, ...more] = e.arguments;
  if (first && isSpreadElement(first)) return cx.refuse(e, `${form} of nothing but a spread gives ${name === "max" ? "-Infinity" : "Infinity"} on an empty array`, `give it a first value: ${form}(${name === "max" ? "0" : "a"}, ${first.getText()})`);
  if (first && second && isSpreadElement(second) && !more.length) return extremeOf(cx, e, name, first, second.expression, scope);
  if (!first || !second || more.length) return cx.refuse(e, `${form} is translated only as ${form}(a, b), and it is given ${e.arguments.length} argument(s)`, USE_IT);
  const operands = bothPlain(cx, first, second, await cx.read.both(cx, first, second, undefined, scope), scope);
  if (!operands) return undefined;
  const other = operands.find(({ k }) => !isNat(k));
  if (other) return cx.refuse(e, `${form} on ${kindName(other.k)} isn't translated yet (only ${form}(a, b) on two Nat values is)`, USE_IT);
  return { v: "op", op: `nat.${name}`, args: operands.map((o) => o.value), at: cx.where(e) };
};

/** A template string: its texts and its parts, joined from left to right. */
export const joinedText = async (cx: Context, e: TemplateExpression, scope: Scope): Promise<Value | undefined> => {
  const at = cx.where(e);
  const text = (value: string): readonly Value[] => (value ? [{ v: "lit", k: STRING, value, at }] : []);
  const pieces = [...text(e.head.text)];
  for (const { expression, literal } of e.templateSpans) {
    const part = await textRead(cx, expression, scope);
    if (!part) return undefined;
    pieces.push(part, ...text(literal.text));
  }
  return pieces.reduce((before, piece) => ({ v: "op", op: "string.concat", args: [before, piece], at }));
};

/** The value of the operator `e` writes; undefined, and no promise, when `e` isn't an operator that is translated. */
export const operation = (cx: Context, e: Expression, want: K | undefined, scope: Scope): Promise<Value | undefined> | undefined => {
  if (isBinaryExpression(e)) {
    const token = e.operatorToken.kind;
    const connective = CONNECTIVES.get(token);
    if (connective) return connected(cx, connective, joinedBy(e, token), scope, token === SyntaxKind.BarBarToken ? "write `??`" : undefined);
    if (token === SyntaxKind.QuestionQuestionToken) return fallenBack(cx, e, scope);
    if (COMPARISONS.has(token)) return tested(cx, e, COMPARISONS.get(token), scope);
    return ARITHMETIC.has(token) ? calculated(cx, e, ARITHMETIC.get(token), want, scope) : undefined;
  }
  if (!isPrefixUnaryExpression(e)) return undefined;
  if (e.operator === SyntaxKind.ExclamationToken) return opposite(cx, e, scope);
  return e.operator === SyntaxKind.MinusToken ? negated(cx, e, want, scope) : undefined;
};
