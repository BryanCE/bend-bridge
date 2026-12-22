/**
 * Operators to host operations: logic, comparisons, tag tests, arithmetic and joined strings, with the operation each type has and why any other is refused.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { BinaryExpression, CallExpression, Expression, PrefixUnaryExpression, TemplateExpression } from "typescript/ast";
import { isBinaryExpression, isPrefixUnaryExpression } from "typescript/ast/is";
import { innerOf } from "@bend-bridge/core";
import type { K, OpName, Value, Where } from "@bend-bridge/core";
import { caseNamed, sidesOf } from "./constants.ts";
import { type Advice, type Arithmetic, type Context, declOf, kindName, type Operand, refuseForm, type Refusal, type Scope, tagIs } from "./context.ts";
import { type AbsenceTest, absenceTest, absenceValue, alike, bothPlain, isOpenable, lifted, plainOnly, refuseOptional, testedBy, whenPresent, widened } from "./optional.ts";
import { joinedBy, negativeIn, objectIn } from "./syntax.ts";

const bitwise = (op: string): Refusal => ({ what: `this operator (\`${op}\`)`, fix: "compute the value in TypeScript, outside the proven function, and pass it in" });

const looseEquality = (op: string): Refusal => ({ what: `this operator (\`${op}\`)`, fix: "use === or !==" });

const conditionalAssignment = (op: string): Refusal => ({ what: `this operator (\`${op}\`)`, fix: "write an `if` with a plain assignment inside it" });

const ASSIGNED_VALUE: Refusal = { what: "an assignment used as a value", fix: "put the assignment on a line of its own, and use the local after it" };

/**
 * How an operator joins conditions: the operation it reads as, and the answer (`absent`) of a test for absence that keeps an absent
 * value from its right side. The right side doesn't run then, so that is the answer of the whole: `false` for `&&`, `true` for `||`.
 */
type Connective = { readonly op: OpName; readonly absent: boolean };

/** `&&`, as a list of conditions that all have to hold is joined. */
const AND: Connective = { op: "bool.and", absent: false };

/** Each operator between two conditions, by its token. */
const CONNECTIVES: ReadonlyMap<SyntaxKind, Connective> = new Map([
  [SyntaxKind.AmpersandAmpersandToken, AND],
  [SyntaxKind.BarBarToken, { op: "bool.or", absent: true }],
]);

type Comparison = "eq" | "ne" | "lt" | "le" | "gt" | "ge";

/** The comparison each operator makes, by its token. Its operands' type picks the operation ({@link comparing}). `==` and `!=` make one only with `undefined` or `null`. */
const COMPARISONS: ReadonlyMap<SyntaxKind, Comparison | undefined> = new Map<SyntaxKind, Comparison | undefined>([
  [SyntaxKind.LessThanToken, "lt"],
  [SyntaxKind.LessThanEqualsToken, "le"],
  [SyntaxKind.GreaterThanToken, "gt"],
  [SyntaxKind.GreaterThanEqualsToken, "ge"],
  [SyntaxKind.EqualsEqualsEqualsToken, "eq"],
  [SyntaxKind.ExclamationEqualsEqualsToken, "ne"],
  [SyntaxKind.EqualsEqualsToken, undefined],
  [SyntaxKind.ExclamationEqualsToken, undefined],
]);

/** The numbers with operations of their own, and how the names of those begin. */
const FAMILIES = { Nat: "nat", U32: "u32", Int: "int" } as const;

/** How two values of type `k` are compared: the operation, and whether its answer is negated. Undefined when bend-ts has none. */
export const comparing = (k: K, by: Comparison): { readonly op: OpName; readonly negated: boolean } | undefined => {
  if (k.k === "string") return by === "eq" || by === "ne" ? { op: "string.eq", negated: by === "ne" } : undefined;
  return k.k === "num" && k.bend !== "F32" ? { op: `${FAMILIES[k.bend]}.${by}`, negated: false } : undefined;
};

/** The arithmetic each operator does, by its token; undefined when bend-ts has none. Its operands' type picks the operation ({@link calculating}). `/` has one only inside `Math.floor`. */
export const ARITHMETIC: ReadonlyMap<SyntaxKind, Arithmetic | undefined> = new Map<SyntaxKind, Arithmetic | undefined>([
  [SyntaxKind.PlusToken, "add"],
  [SyntaxKind.MinusToken, "sub"],
  [SyntaxKind.AsteriskToken, "mul"],
  [SyntaxKind.SlashToken, "div"],
  [SyntaxKind.PercentToken, "mod"],
  [SyntaxKind.AsteriskAsteriskToken, undefined],
]);

/** The operation that does `by` on two values of type `k`; undefined when bend-ts has none. */
export const calculating = (k: K, by: Arithmetic | undefined): OpName | undefined => {
  if (k.k === "string") return by === "add" ? "string.concat" : undefined;
  if (k.k !== "num" || by === undefined) return undefined;
  if (k.bend === "Nat") return `nat.${by}`;
  return k.bend === "Int" && by !== "div" && by !== "mod" ? `int.${by}` : undefined;
};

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
  [SyntaxKind.InKeyword, { what: "this operator (`in`)", fix: "read the value and test it, e.g. `stock[key] !== undefined`" }],
]);

export const STRING: K = { k: "string" };

export const BOOL: K = { k: "bool" };

const INT: K = { k: "num", bend: "Int" };

const isInt = (k: K): boolean => k.k === "num" && k.bend === "Int";

/** Why the two sides of `form`, which gives one or the other, are refused: they are of types `first` and `second`. Undefined when those are one type, apart from being optional. */
export const unlikeSides = (form: string, first: K, second: K): Advice | undefined =>
  kindName(innerOf(first)) === kindName(innerOf(second)) ? undefined : [`one side of this \`${form}\` is a ${kindName(first)}, and the other is a ${kindName(second)}`, "give both sides the same type"];

/** `sides`, which `form` at `e` gives one or the other of, as two values of one type. */
export const oneKind = (cx: Context, e: Expression, form: string, sides: readonly [Operand, Operand]): readonly [Operand, Operand] | undefined => {
  const [first, second] = alike(sides);
  const why = unlikeSides(form, first.k, second.k);
  return why ? cx.refuse(e, ...why) : [first, second];
};

/** `yes` where `cond` holds, and `no` where it doesn't, as `e` writes it. */
export const pickedBy = (cx: Context, e: Expression, cond: Value, [yes, no]: readonly [Operand, Operand]): Value => ({ v: "pick", cond, yes: yes.value, no: no.value, at: cx.where(e) });

/** Why arithmetic operator `token` on a value of type `k` is refused. */
export const noArithmetic = (token: string, k: K): Advice => [
  `${token} on ${kindName(k)} isn't translated yet (only +, -, *, % and Math.floor(a / b) on Nat are, +, - and * on Int, and + on string)`,
  "write it with those, or compute it outside the proven function and pass the result in",
];

/** Why `token` on values of types `left` and `right`, once they are {@link alike}, is refused: they are different, and one is an Int. Undefined when that isn't so. */
export const mixing = (token: string, left: K, right: K): Advice | undefined =>
  left.k === "num" && right.k === "num" && left.bend !== right.bend && (isInt(left) || isInt(right)) ? [`${token} mixes ${left.bend} and ${right.bend}`, "keep the two apart: bend-ts has no conversion yet"] : undefined;

/** Why comparing a `left` with a `right` by `token` is refused; undefined when they are one type. */
export const unlike = (token: string, left: K, right: K): Advice | undefined =>
  kindName(left) === kindName(right) ? undefined : (mixing(token, left, right) ?? [`${token} compares a ${kindName(left)} with a ${kindName(right)}`, "compare two values of the same type"]);

/** The numbers with operations of their own, joined by `word`, as a message lists them. */
const familiesBy = (word: "and" | "or"): string => Object.keys(FAMILIES).join(", ").replace(/, (?=\w+$)/, ` ${word} `);

/** Why comparing two values of type `k` by `token` is refused, when no operation does it. */
export const noComparison = (token: string, k: K): Advice => [`${token} on ${kindName(k)} isn't translated yet (only ${familiesBy("and")} are, and string with === and !==)`, `compare ${familiesBy("or")} values, or branch on a tag`];

/** Why comparing two values of union type `k` by `token` is refused, when neither is a literal. */
export const noLiteral = (token: string, k: K): Advice => [`${token} compares two values of the union type ${kindName(k)}`, "compare each against a literal"];

const CONVERT_OUTSIDE = "convert it outside the proven function";

/** The operation `token`, which does `by`, is on a `left` and a `right`; or why it is refused. */
const operationOn = (token: string, by: Arithmetic | undefined, left: K, right: K): OpName | Advice => {
  if (by === "add" && left.k !== right.k && (left.k === "string" || right.k === "string")) return [`${token} joins a ${kindName(left)} and a ${kindName(right)}, and only two strings can be joined`, CONVERT_OUTSIDE];
  const op = calculating(left, by);
  if (!op) return noArithmetic(token, left);
  return calculating(right, by) ? (mixing(token, left, right) ?? op) : noArithmetic(token, right);
};

/** `test`, which `e` writes, then `rest`, which JavaScript reads only where the value tested is present: it is its inner value there. */
const openedBy = async (cx: Context, e: Expression, test: AbsenceTest, by: Connective, rest: readonly Expression[], scope: Scope): Promise<Value | undefined> => {
  const of = await testedBy(cx, e, test, scope);
  return of && whenPresent(cx, e, of, scope, async (_, inside) => {
    const some = await connected(cx, by, rest, inside);
    return some && { some, none: { v: "lit", k: BOOL, value: by.absent, at: cx.where(e) } };
  });
};

/** `operands` joined by `&&` or `||`, from left to right. A test for absence opens the value it tests in those after it. `whenOptional` is the fix for an optional value as the first. */
const connected = async (cx: Context, by: Connective, operands: readonly Expression[], scope: Scope, whenOptional?: string): Promise<Value | undefined> => {
  let before: Value | undefined;
  for (const [i, operand] of operands.entries()) {
    const rest = operands.slice(i + 1);
    const test = rest.length ? await absenceTest(cx, operand) : undefined;
    const opens = test?.absent === by.absent ? test : undefined;
    const read = await (opens ? openedBy(cx, operand, opens, by, rest, scope) : cx.read.condition(cx, operand, scope, i === 0 ? whenOptional : undefined));
    if (!read) return undefined;
    before = before ? { v: "op", op: by.op, args: [before, read], at: before.at } : read;
    if (opens) return before;
  }
  return before;
};

/** Whether every one of `tests` holds, as `&&` between them says it. */
export const allOf = (cx: Context, tests: readonly Expression[], scope: Scope): Promise<Value | undefined> => connected(cx, AND, tests, scope);

/** `!x`, of a condition. */
const opposite = async (cx: Context, e: PrefixUnaryExpression, scope: Scope): Promise<Value | undefined> => {
  const read = await cx.read.condition(cx, e.operand, scope);
  return read && { v: "op", op: "bool.not", args: [read], at: cx.where(e) };
};

/** `x ?? fallback`: one type on both sides, where the fallback may be absent too. */
const fallenBack = async (cx: Context, e: BinaryExpression, scope: Scope): Promise<Value | undefined> => {
  const of = await cx.read.operand(cx, e.left, undefined, scope);
  if (!of) return undefined;
  if (!isOpenable(of)) return cx.refuse(e, `\`${e.left.getText()}\` is a ${kindName(of.k)}, which is never absent`, "remove the `??` and what follows it");
  return whenPresent(cx, e, of, scope, async (inner) => {
    const read = await cx.read.operand(cx, e.right, inner.k, scope);
    if (!read) return undefined;
    const none = widened(read, inner.k);
    const why = unlikeSides("??", inner.k, none.k);
    return why ? cx.refuse(e, ...why) : { some: lifted(inner, none.k).value, none: none.value };
  });
};

/** What `v`, read from `e`, is compared by: its own value, or the tag of `of` when it is a union's tag or a string-literal type. */
export const comparedBy = async (cx: Context, v: Value, e: Expression, scope: Scope): Promise<{ readonly of: Value; readonly k: K; readonly tag: boolean } | undefined> => {
  if (v.v === "field") {
    const owner = await cx.read.kindOf(cx, v.of, objectIn(e), scope);
    if (!owner) return undefined;
    const d = declOf(cx, owner);
    if (d?.kind === "union" && d.tagKey === v.field) return { of: v.of, k: owner, tag: true };
  }
  const k = await cx.read.kindOf(cx, v, e, scope);
  return k && { of: v, k, tag: declOf(cx, k)?.kind === "enum" };
};

/** Whether two booleans are equal, or are not by `ne`, where one of them is a tag test: that test or its opposite, by what the other is. Undefined for any other two values. */
const testCompared = (left: Operand, right: Operand, by: "eq" | "ne", at: Where): Value | undefined => {
  const [{ value: test }, { value: other, k }] = left.value.v === "is" ? [left, right] : [right, left];
  if (test.v !== "is" || k.k !== "bool") return undefined;
  const opposite: Value = { v: "op", op: "bool.not", args: [test], at };
  const [yes, no] = by === "eq" ? [test, opposite] : [opposite, test];
  if (other.v === "lit") return other.value === true ? yes : no;
  return { v: "pick", cond: other, yes, no, at };
};

/** A comparison of two values of one type, or of a tag with a literal. */
const compared = async (cx: Context, e: BinaryExpression, by: Comparison, scope: Scope): Promise<Value | undefined> => {
  const token = e.operatorToken.getText();
  const at = cx.where(e);
  const negatedIf = (negated: boolean, answer: Value): Value => (negated ? { v: "op", op: "bool.not", args: [answer], at } : answer);
  const sides = await sidesOf(cx, e.left, e.right);
  const typed = await cx.read.value(cx, sides.typed, undefined, scope);
  const subject = typed && (await comparedBy(cx, typed, sides.typed, scope));
  if (!subject) return undefined;
  const { of, k, tag } = subject;
  if (k.k === "maybe") return refuseOptional(cx, sides.typed, k, scope);
  const equality = by === "eq" || by === "ne" ? by : undefined;
  if (equality && (tag || declOf(cx, k)?.kind === "union")) {
    const named = tag ? await caseNamed(cx, sides.other) : undefined;
    if (named === undefined) return cx.refuse(e, ...noLiteral(token, k));
    return negatedIf(by === "ne", await tagIs(cx, objectIn(sides.typed), { value: of, k }, named, at, scope));
  }
  const operands = bothPlain(cx, e.left, e.right, await cx.read.withOther(cx, sides, { value: typed, k }, k, scope), scope);
  if (!operands) return undefined;
  const [left, right] = alike(operands);
  const answer = equality && testCompared(left, right, equality, at);
  if (answer) return answer;
  const how = comparing(left.k, by);
  if (!how) return cx.refuse(e, ...noComparison(token, k));
  const why = unlike(token, left.k, right.k);
  if (why) return cx.refuse(e, ...why);
  return negatedIf(how.negated, { v: "op", op: how.op, args: [left.value, right.value], at });
};

/** A comparison: a test for absence where one side is `undefined` or `null`, else {@link compared} by `by`, which `==` and `!=` don't have. */
const tested = async (cx: Context, e: BinaryExpression, by: Comparison | undefined, scope: Scope): Promise<Value | undefined> => {
  const absence = await absenceTest(cx, e);
  if (absence) return absenceValue(cx, e, absence, scope);
  return by ? compared(cx, e, by, scope) : refuseForm(cx, e, looseEquality(e.operatorToken.getText()));
};

/** Arithmetic on two numbers, or `+` on two strings: the value of `a + b`, or the one `a += b` assigns. `floored` is whether `Math.floor` is around it, which makes a division whole. */
export const calculated = async (cx: Context, e: BinaryExpression, by: Arithmetic | undefined, want: K | undefined, scope: Scope, floored = false): Promise<Value | undefined> => {
  const operands = bothPlain(cx, e.left, e.right, await cx.read.both(cx, e.left, e.right, want, scope), scope);
  if (!operands) return undefined;
  const [left, right] = alike(operands);
  const op = operationOn(e.operatorToken.getText(), by, left.k, right.k);
  if (typeof op !== "string") return cx.refuse(e, ...op);
  if (op === "nat.div" && !floored) {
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
  if (written !== undefined && isInt(want ?? INT)) return { v: "lit", k: INT, value: written, at };
  const plain = plainOnly(cx, e.operand, await cx.read.operand(cx, e.operand, want, scope), scope);
  if (!plain) return undefined;
  const read = want ? widened(plain, want) : plain;
  return isInt(read.k) ? { v: "op", op: "int.neg", args: [read.value], at } : cx.refuse(e, ...noArithmetic("-", read.k));
};

/** `Math.min(a, b)` or `Math.max(a, b)`, on two Nats. */
export const extreme = async (cx: Context, e: CallExpression, name: "min" | "max", scope: Scope): Promise<Value | undefined> => {
  const form = `Math.${name}`;
  const USE_IT = `write ${form}(a, b) on two Nat values, one inside another for more`;
  const [first, second, ...more] = e.arguments;
  if (!first || !second || more.length) return cx.refuse(e, `${form} is translated only as ${form}(a, b), and it is given ${e.arguments.length} argument(s)`, USE_IT);
  const operands = bothPlain(cx, first, second, await cx.read.both(cx, first, second, undefined, scope), scope);
  if (!operands) return undefined;
  const other = operands.find(({ k }) => k.k !== "num" || k.bend !== "Nat");
  if (other) return cx.refuse(e, `${form} on ${kindName(other.k)} isn't translated yet (only ${form}(a, b) on two Nat values is)`, USE_IT);
  return { v: "op", op: `nat.${name}`, args: operands.map((o) => o.value), at: cx.where(e) };
};

/** A template string: its texts and its parts, joined from left to right. */
export const joinedText = async (cx: Context, e: TemplateExpression, scope: Scope): Promise<Value | undefined> => {
  const at = cx.where(e);
  const text = (value: string): readonly Value[] => (value ? [{ v: "lit", k: STRING, value, at }] : []);
  const pieces = [...text(e.head.text)];
  for (const { expression, literal } of e.templateSpans) {
    const part = plainOnly(cx, expression, await cx.read.operand(cx, expression, STRING, scope), scope);
    if (!part) return undefined;
    if (part.k.k !== "string") return cx.refuse(expression, `\`${expression.getText()}\` is a ${kindName(part.k)} in a template string, and only a string can be joined`, CONVERT_OUTSIDE);
    pieces.push(part.value, ...text(literal.text));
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
