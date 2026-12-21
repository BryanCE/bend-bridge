/**
 * Optional values: what writes an absent one, what tests for one, and where one can't go as it is.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { Expression } from "typescript/ast";
import { isBinaryExpression, isIdentifier } from "typescript/ast/is";
import type { K, Value } from "@bend-bridge/core";
import { type Advice, type Context, heldKind, kindName, nameIn, type Operand, presentKind, type Refusal, type Scope, symbolRead } from "./context.ts";
import { bare } from "./syntax.ts";

/** An absent value, as TypeScript writes it. */
type Absent = "undefined" | "null";

type Optional = Extract<K, { k: "maybe" }>;

const TEST_FIRST = "test for undefined first, then read the field";

export const OPTIONAL_READ: Refusal = { what: "`?.`", fix: TEST_FIRST };

export const NON_NULL: Refusal = { what: "a non-null assertion (`!`)", fix: TEST_FIRST };

/** The absent value `e` writes out; undefined for any other expression. */
export const absentIn = async (cx: Context, e: Expression): Promise<Absent | undefined> => {
  const written = bare(e);
  if (written.kind === SyntaxKind.NullKeyword) return "null";
  if (!isIdentifier(written) || written.text !== "undefined") return undefined;
  // A function can declare a local of that name, and only JavaScript's own has no declaration.
  return (await symbolRead(cx, written))?.declarations.length ? undefined : "undefined";
};

/** The value `absent`, written at `e` where a `want` or nothing goes. Its type keeps the spelling, so a place that takes either gets the one the app wrote. */
export const noneOf = (cx: Context, e: Expression, absent: Absent, want: K | undefined): Value | undefined =>
  want
    ? { v: "none", k: { k: "maybe", inner: presentKind(want), style: absent }, at: cx.where(e) }
    : cx.refuse(e, `\`${absent}\` is written where nothing says what type it is absent from`, `give it a type, e.g. a typed local: \`const note: string | ${absent} = ${absent}\``);

/** What a place of type `k` takes for `of`: where `k` is optional, a plain value goes in as one that is present. */
export const lifted = (of: Operand, k: K): Operand => (k.k !== "maybe" || of.k.k === "maybe" ? of : { value: { v: "some", value: of.value, k, at: of.value.at }, k });

/** Two values as one type: beside an optional one, a plain one is a value that is present. */
export const alike = ([a, b]: readonly [Operand, Operand]): readonly [Operand, Operand] => [lifted(a, b.k), lifted(b, a.k)];

/** The type of a value that is one of type `a` or one of type `b`, which differ at most in how they spell absent. */
export const eitherKind = (a: K, b: K): K => (a.k === "maybe" && b.k === "maybe" && a.style !== b.style ? { ...a, style: "nullish" } : a);

/** What an optional value is where it is absent, as a message says it. */
const spelled = ({ style }: Optional): string => (style === "nullish" ? "null or undefined" : style);

/** The test of `text`, of type `k`, that is true where it is absent (`=`) or present (`!`). `== null` is true of both spellings. */
const testOf = (text: string, { style }: Optional, by: "=" | "!"): string => (style === "nullish" ? `${text} ${by}= null` : `${text} ${by}== ${style}`);

/** How to have a plain value where `e`, of type `k`, may be absent. */
const waysOut = (e: Expression, k: Optional, scope: Scope): string => {
  const test = (text: string): string => `\`if (${testOf(text, k, "=")}) return ...\``;
  if (!isIdentifier(e)) return `hold it in a const, test that in its own if first, e.g. ${test("x")}, and use the const after it`;
  return scope.law === undefined ? `test it in its own if first, e.g. ${test(e.text)}, and use it after that` : `take a plain ${kindName(k.inner)} as the law's parameter`;
};

/** Refuse `e`, of optional type `k`, where a plain value is needed. TypeScript can know that it is present there: only a branch on a variable tells Bend. */
export const refuseOptional = (cx: Context, e: Expression, k: Optional, scope: Scope): undefined => {
  const read = bare(e);
  return cx.refuse(e, `\`${read.getText()}\` may be ${spelled(k)} here`, waysOut(read, k, scope));
};

/** `of`, read from `e`, where a plain value is needed; undefined when it was refused, or is optional. */
export const plainOnly = (cx: Context, e: Expression, of: Operand | undefined, scope: Scope): Operand | undefined => (of?.k.k === "maybe" ? refuseOptional(cx, e, of.k, scope) : of);

/** `operands`, read from `left` and `right`, where two plain values are needed. */
export const bothPlain = (cx: Context, left: Expression, right: Expression, operands: readonly [Operand, Operand] | undefined, scope: Scope): readonly [Operand, Operand] | undefined =>
  operands && plainOnly(cx, left, operands[0], scope) && plainOnly(cx, right, operands[1], scope) && operands;

/** Refuse `e`, of optional type `k`, as a condition. `fix` is given where a comparison isn't the way to write it. */
export const refuseTruthiness = (cx: Context, e: Expression, k: Optional, fix: string | undefined): undefined => {
  const text = bare(e).getText();
  return cx.refuse(e, `\`${text}\` may be ${spelled(k)}, and it is used as a condition, where JavaScript also takes 0, "" and false as absent`, fix ?? `compare with ${k.style === "undefined" ? "undefined" : "null"}: \`${testOf(text, k, "!")}\``);
};

/** Each comparison that can test for an absent value, by its token: whether it is true of an absent one, and whether it takes `null` and `undefined` as one. */
const EQUALITIES: ReadonlyMap<SyntaxKind, { readonly absent: boolean; readonly loose: boolean }> = new Map([
  [SyntaxKind.EqualsEqualsEqualsToken, { absent: true, loose: false }],
  [SyntaxKind.ExclamationEqualsEqualsToken, { absent: false, loose: false }],
  [SyntaxKind.EqualsEqualsToken, { absent: true, loose: true }],
  [SyntaxKind.ExclamationEqualsToken, { absent: false, loose: true }],
]);

/** A comparison with `undefined` or `null`: what it tests, the value it `sought`, and which side it is true of ({@link EQUALITIES}). */
type AbsenceTest = { readonly of: Expression; readonly sought: Absent; readonly absent: boolean; readonly loose: boolean };

/** The test for absence `e` is, with the absent value on either side; undefined for any other expression. */
export const absenceTest = async (cx: Context, e: Expression): Promise<AbsenceTest | undefined> => {
  const written = bare(e);
  if (!isBinaryExpression(written)) return undefined;
  const how = EQUALITIES.get(written.operatorToken.kind);
  if (!how) return undefined;
  const onRight = await absentIn(cx, written.right);
  const sought = onRight ?? (await absentIn(cx, written.left));
  return sought && { ...how, sought, of: onRight ? written.left : written.right };
};

/** Why `test`, of a value of type `k`, is refused; undefined when it tells every absent value from a present one. */
const misses = ({ of, sought, absent, loose }: AbsenceTest, k: K): Advice | undefined => {
  const text = bare(of).getText();
  if (k.k !== "maybe") return [`\`${text}\` is a ${kindName(k)}, which is never ${sought}`, "remove the test"];
  return loose || k.style === sought ? undefined : [`\`${text}\` can be ${spelled(k)}, and this tests only for ${sought}`, `write \`${testOf(text, k, absent ? "=" : "!")}\``];
};

/** The tag of an optional value that `test` is true of. */
const tagSought = ({ absent }: AbsenceTest): "none" | "some" => (absent ? "none" : "some");

/** `test`, which `e` writes, as a boolean value. */
export const absenceValue = async (cx: Context, e: Expression, test: AbsenceTest, scope: Scope): Promise<Value | undefined> => {
  const read = await cx.read.operand(cx, test.of, undefined, scope);
  if (!read) return undefined;
  const why = misses(test, read.k);
  return why ? cx.refuse(e, ...why) : { v: "is", of: read.value, type: read.k, tags: [tagSought(test)], at: cx.where(e) };
};

/** The optional variable that the whole of condition `e` tests, and the tag it is true of; undefined for any other condition, and for a test that is refused as a value. */
export const presenceTest = async (cx: Context, e: Expression, scope: Scope): Promise<{ readonly on: string; readonly tag: "none" | "some" } | undefined> => {
  const test = await absenceTest(cx, e);
  if (!test) return undefined;
  const read = bare(test.of);
  const on = isIdentifier(read) ? await nameIn(cx, read, scope) : undefined;
  const k = on === undefined ? undefined : heldKind(scope, on);
  return on !== undefined && k && !misses(test, k) ? { on, tag: tagSought(test) } : undefined;
};
