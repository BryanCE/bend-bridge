/**
 * Optional values: what writes an absent one, what tests for one, where one is known to be present, and what a place of a type takes for a value of another.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { Expression, Node } from "typescript/ast";
import { isBinaryExpression, isIdentifier } from "typescript/ast/is";
import { armOf, innerOf, opened, presentOf, readsOf, tagsOf } from "@bend-bridge/core";
import type { K, Stmt, Value } from "@bend-bridge/core";
import { type Advice, type Context, heldKind, hold, kindName, nameFor, nameIn, NAT, type Operand, type Refusal, type Scope, symbolRead } from "./context.ts";
import { bare } from "./syntax.ts";

/** An absent value, as TypeScript writes it. */
type Absent = "undefined" | "null";

type Optional = Extract<K, { k: "maybe" }>;

/** A value of an optional type. */
type Openable = Operand & { readonly k: Optional };

export const NON_NULL: Refusal = { what: "a non-null assertion (`!`)", fix: "test for undefined first, then read the field" };

export const OPTIONAL_CALL: Refusal = { what: "an optional call (`f?.()`)", fix: "call a named function declared at the top level of one of your files" };

export const OPTIONAL_INDEX: Refusal = { what: "optional indexing (`x?.[i]`)", fix: "test the array for undefined first, then loop over it with for...of" };

/** The absent value `e` writes out; undefined for any other expression. */
export const absentIn = async (cx: Context, e: Expression): Promise<Absent | undefined> => {
  const written = bare(e);
  if (written.kind === SyntaxKind.NullKeyword) return "null";
  if (!isIdentifier(written) || written.text !== "undefined") return undefined;
  // A function can declare a local of that name, and only JavaScript's own has no declaration.
  return (await symbolRead(cx, written))?.declarations.length ? undefined : "undefined";
};

/** The value `absent`, written at `e` where a `want` or nothing goes. Its type keeps the spelling, so a place that takes either gets the one the app wrote. */
export const noneOf = (cx: Context, e: Node, absent: Absent, want: K | undefined): Value | undefined =>
  want
    ? { v: "none", k: { k: "maybe", inner: innerOf(want), style: absent }, at: cx.where(e) }
    : cx.refuse(e, `\`${absent}\` is written where nothing says what type it is absent from`, `give it a type, e.g. a typed local: \`const note: string | ${absent} = ${absent}\``);

const isNumber = (k: K, bend: "Nat" | "Int"): boolean => k.k === "num" && k.bend === bend;

/** `of` beside a value of type `k`, or in its place: a Nat where `k` is an Int is the Int of the same value. */
export const widened = (of: Operand, k: K): Operand => (isNumber(of.k, "Nat") && isNumber(k, "Int") ? { value: { v: "op", op: "int.from_nat", args: [of.value], at: of.value.at }, k } : of);

/** What a place of type `k` takes for `of`: a Nat goes in as an Int where `k` is one, and a plain value as one that is present where `k` is optional. */
export const lifted = (of: Operand, k: K): Operand => {
  if (k.k !== "maybe" || of.k.k === "maybe") return widened(of, k);
  const { value, k: inner } = widened(of, k.inner);
  const some: K = { ...k, inner };
  return { value: { v: "some", value, k: some, at: value.at }, k: some };
};

/** Why a value of type `k`, written `text`, can't go where a `want` is expected: it is an Int, and a Nat can't hold every one. Undefined when that isn't so. */
export const belowNat = (text: string, k: K, want: K): Advice | undefined =>
  isNumber(innerOf(k), "Int") && isNumber(innerOf(want), "Nat")
    ? [`\`${text}\` is an Int where a Nat is expected, and an Int can be negative`, "test that it is 0 or more and build the Nat in TypeScript, outside the proven function"]
    : undefined;

/** Two values as one type: beside an Int, a Nat is the Int of the same value, and beside an optional one, a plain one is a value that is present. */
export const alike = ([a, b]: readonly [Operand, Operand]): readonly [Operand, Operand] => [lifted(a, b.k), lifted(b, a.k)];

/** The type of a value that is one of type `a` or one of type `b`, which differ at most in how they spell absent. */
export const eitherKind = (a: K, b: K): K => (a.k === "maybe" && b.k === "maybe" && a.style !== b.style ? { ...a, style: "nullish" } : a);

/** Whether `of` may be absent. */
export const isOpenable = (of: Operand): of is Openable => of.k.k === "maybe";

/** `k` without `undefined`: a parameter with a default is never that, whatever its type says. */
export const neverUndefined = (k: K): K => (k.k !== "maybe" || k.style === "null" ? k : k.style === "undefined" ? k.inner : { ...k, style: "null" });

/** Whether `a` and `b` read the same variable, or the same field, item or value by key of one, by a path of any length. */
const sameRead = (a: Value, b: Value): boolean => {
  if (a.v === "field" && b.v === "field") return a.field === b.field && sameRead(a.of, b.of);
  if (a.v === "item" && b.v === "item") return a.index === b.index && sameRead(a.of, b.of);
  if (a.v === "at" && b.v === "at") return sameRead(a.list, b.list) && sameRead(a.index, b.index);
  if (a.v === "lookup" && b.v === "lookup") return sameRead(a.map, b.map) && sameRead(a.key, b.key);
  if (a.v === "lit" && b.v === "lit") return a.value === b.value;
  return a.v === "var" && b.v === "var" && a.name === b.name;
};

/** `read` as it is in `scope`: its inner value, where a `?:`, `?.`, `&&` or `||` around it shows it is present. */
export const openedIn = (scope: Scope, read: Value): Value => {
  const known = scope.opened.find(({ of }) => sameRead(of, read));
  return known ? { v: "var", name: known.name, at: read.at } : read;
};

/** What `e` gives where `of` is present, and where it is absent. `arms` reads both, given the inner value of `of` and the scope where every read of `of` is that value. */
export const whenPresent = async (cx: Context, e: Node, of: Openable, scope: Scope, arms: (inner: Operand, inside: Scope) => Promise<{ readonly some: Value; readonly none: Value } | undefined>): Promise<Value | undefined> => {
  const { inner: k } = of.k;
  const at = cx.where(e);
  const { name, scope: held } = hold(scope, nameFor(k), { k, by: "const" });
  const read = await arms({ value: { v: "var", name, at }, k }, { ...held, opened: [...scope.opened, { of: of.value, name }] });
  return read && { v: "when", of: of.value, name, ...read, at };
};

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

/** `of`, read from `e`, for a place of type `want`: undefined when it was refused, or is optional and the place isn't. */
export const forPlace = (cx: Context, e: Expression, of: Operand | undefined, want: K, scope: Scope): Operand | undefined => (want.k === "maybe" ? of : plainOnly(cx, e, of, scope));

/** `e` read as a Nat. `unless` says why a value of any other type `k`, written `text`, is refused. */
export const natIn = async (cx: Context, e: Expression, scope: Scope, unless: (text: string, k: K) => Advice): Promise<Value | undefined> => {
  const read = plainOnly(cx, e, await cx.read.operand(cx, e, NAT, scope), scope);
  if (!read) return undefined;
  return isNumber(read.k, "Nat") ? read.value : cx.refuse(e, ...unless(bare(e).getText(), read.k));
};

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
export type AbsenceTest = { readonly of: Expression; readonly sought: Absent; readonly absent: boolean; readonly loose: boolean };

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
const misses = ({ of, sought, absent, loose }: AbsenceTest, k: Optional): Advice | undefined => {
  const text = bare(of).getText();
  return loose || k.style === sought ? undefined : [`\`${text}\` can be ${spelled(k)}, and this tests only for ${sought}`, `write \`${testOf(text, k, absent ? "=" : "!")}\``];
};

/** The tag of an optional value that `test` is true of. */
const tagSought = ({ absent }: AbsenceTest): "none" | "some" => (absent ? "none" : "some");

/** The optional value that `test`, which `e` writes, tests. */
export const testedBy = async (cx: Context, e: Expression, test: AbsenceTest, scope: Scope): Promise<Openable | undefined> => {
  const read = await cx.read.operand(cx, test.of, undefined, scope);
  if (!read) return undefined;
  if (!isOpenable(read)) return cx.refuse(e, `\`${bare(test.of).getText()}\` is a ${kindName(read.k)}, which is never ${test.sought}`, "remove the test");
  const why = misses(test, read.k);
  return why ? cx.refuse(e, ...why) : read;
};

/** `test`, which `e` writes, as a boolean value. */
export const absenceValue = async (cx: Context, e: Expression, test: AbsenceTest, scope: Scope): Promise<Value | undefined> => {
  const read = await testedBy(cx, e, test, scope);
  return read && { v: "is", of: read.value, type: read.k, tags: [tagSought(test)], at: cx.where(e) };
};

/** The optional variable that the whole of condition `e` tests, by its name in the IR and as it is `written`, and the tag it is true of; undefined for any other condition, and for a test that is refused as a value. */
export const presenceTest = async (cx: Context, e: Expression, scope: Scope): Promise<{ readonly on: string; readonly written: string; readonly tag: "none" | "some" } | undefined> => {
  const test = await absenceTest(cx, e);
  if (!test) return undefined;
  const read = bare(test.of);
  const on = isIdentifier(read) ? await nameIn(cx, read, scope) : undefined;
  const k = on === undefined ? undefined : heldKind(scope, on);
  return isIdentifier(read) && on !== undefined && k?.k === "maybe" && !misses(test, k) ? { on, written: read.text, tag: tagSought(test) } : undefined;
};

/** What follows `stmts` in the form core opens them to: it goes into the `some` arm of a branch that only that arm goes on from. */
const lastOf = (stmts: readonly Stmt[]): Stmt | undefined => {
  const last = stmts.at(-1);
  return last?.s === "branch" ? lastOf(armOf(last, "some")) : last;
};

/** A return where optional variable `on` is absent: after it, `on` is present. */
export const leavesWhenAbsent = (on: string): Stmt => ({ s: "branch", on, arms: [{ tags: ["none"], body: [{ s: "return", value: { v: "var", name: on, at: "" }, at: "" }] }], otherwise: [], at: "" });

/**
 * The optional variables of `after` known to be present once `stmts` have run from `before`. Core has the rule: `opened` gives a
 * variable another name wherever it is present, so this reads each variable after `stmts` and looks at the names that come back.
 */
export const presentAfter = (cx: Context, stmts: readonly Stmt[], before: Scope, after: Scope = before): ReadonlySet<string> => {
  const optional = [...after.locals].flatMap(([name, { k }]) => (k.k === "maybe" ? [name] : []));
  if (!optional.length) return new Set();
  const params = [...before.locals].map(([name, { k }]) => ({ name, k }));
  const ret: K = { k: "bool" };
  const reads: Stmt = { s: "return", value: { v: "list", k: ret, items: optional.map((name) => ({ v: "var", name, at: "" })), at: "" }, at: "" };
  const { body } = opened({ id: "", name: "", doc: [], params, ret, body: [...[...before.present].map(leavesWhenAbsent), ...stmts, reads], at: "" }, (k) => tagsOf(k, cx.decls));
  const last = lastOf(body);
  const read = new Set(last?.s === "return" ? readsOf(last.value) : []);
  return new Set(optional.filter((name) => read.has(presentOf(name))));
};
