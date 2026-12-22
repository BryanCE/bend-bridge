/**
 * A test of a `length` that only asks whether a string or an array is empty, and what it says of an array: that its first and last items are there, which a `!` after it relies on.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { BinaryExpression, Expression, Node, NonNullExpression } from "typescript/ast";
import { isArrowFunction, isBinaryExpression, isCallExpression, isElementAccessExpression, isFunctionDeclaration, isNonNullExpression, isNumericLiteral, isOptionalChain, isPropertyAccessExpression } from "typescript/ast/is";
import { innerOf, optionalOf } from "@bend-bridge/core";
import type { K, Stmt, Value } from "@bend-bridge/core";
import { type Context, heldKind, hold, nameFor, NAT, type Operand, type Refusal, refuseForm, type Scope } from "./context.ts";
import { openedIn, sameRead, whenPresent } from "./narrowing.ts";
import { bare, fieldPathIn, methodIn, negativeIn } from "./syntax.ts";

export const NON_NULL: Refusal = { what: "a non-null assertion (`!`)", fix: "test xs.length > 0 (or the value against undefined) first" };

export type Comparison = "eq" | "ne" | "lt" | "le" | "gt" | "ge";

/** The comparison each operator makes, by its token. Its operands' type picks the operation. `==` and `!=` make one only with `undefined` or `null`. */
export const COMPARISONS: ReadonlyMap<SyntaxKind, Comparison | undefined> = new Map<SyntaxKind, Comparison | undefined>([
  [SyntaxKind.LessThanToken, "lt"],
  [SyntaxKind.LessThanEqualsToken, "le"],
  [SyntaxKind.GreaterThanToken, "gt"],
  [SyntaxKind.GreaterThanEqualsToken, "ge"],
  [SyntaxKind.EqualsEqualsEqualsToken, "eq"],
  [SyntaxKind.ExclamationEqualsEqualsToken, "ne"],
  [SyntaxKind.EqualsEqualsToken, undefined],
  [SyntaxKind.ExclamationEqualsToken, undefined],
]);

/** Each comparison with its two sides swapped: `0 < n` is `n > 0`. */
const MIRRORED: Readonly<Record<Comparison, Comparison>> = { eq: "eq", ne: "ne", lt: "gt", le: "ge", gt: "lt", ge: "le" };

/** What each comparison of a length that only asks whether it is 0 is true of: an empty value (`eq`), or any other (`ne`). */
const EMPTINESS: ReadonlyMap<string, "eq" | "ne"> = new Map([
  ["eq 0", "eq"],
  ["lt 1", "eq"],
  ["ne 0", "ne"],
  ["gt 0", "ne"],
  ["ge 1", "ne"],
]);

/** What the comparison `e` asks the emptiness of by its `length`, and whether it is true where that is empty (`eq`) or where it isn't (`ne`); undefined for any other comparison. */
export const emptinessIn = (e: BinaryExpression): { readonly of: Expression; readonly by: "eq" | "ne" } | undefined => {
  const by = COMPARISONS.get(e.operatorToken.kind);
  if (!by) return undefined;
  const [left, right] = [bare(e.left), bare(e.right)];
  const [length, count, how] = isNumericLiteral(left) ? [right, left, MIRRORED[by]] : [left, right, by];
  if (!isPropertyAccessExpression(length) || length.name.text !== "length" || isOptionalChain(length) || !isNumericLiteral(count)) return undefined;
  const same = EMPTINESS.get(`${how} ${Number(count.text)}`);
  return same && { of: length.expression, by: same };
};

/** The path of fields `e` reads, as text that says the same however it is spaced. */
const pathText = (e: Expression): string => {
  const { root, fields } = fieldPathIn(e);
  return [root.getText(), ...fields.map(({ name }) => name.text)].join(".");
};

/** Whether `e` writes the position of the last item of `array`: `xs.length - 1`. */
const isLastPosition = (e: Expression, array: Expression): boolean => {
  if (!isBinaryExpression(e) || e.operatorToken.kind !== SyntaxKind.MinusToken) return false;
  const [length, back] = [bare(e.left), bare(e.right)];
  return isPropertyAccessExpression(length) && length.name.text === "length" && pathText(length.expression) === pathText(array) && isNumericLiteral(back) && Number(back.text) === 1;
};

/** The one argument of the call `e`; undefined where it has another number of them. */
const onlyArgumentIn = (e: Expression): Expression | undefined => {
  const [only, ...more] = isCallExpression(e) ? e.arguments : [];
  return more.length ? undefined : only;
};

/** An item at one end of an array, which is there wherever the array isn't empty. */
type EndRead = { readonly of: Expression; readonly end: "first" | "last" };

/** The array, and which end of it, that `e` reads the item at: `xs[0]`, `xs.at(0)`, `xs[xs.length - 1]` or `xs.at(-1)`. Undefined for any other expression. */
const endIn = (e: Expression): EndRead | undefined => {
  const read = bare(e);
  const method = methodIn(read);
  const isAt = method?.name.text === "at" && !isOptionalChain(read);
  const of = isElementAccessExpression(read) && !isOptionalChain(read) ? read.expression : isAt ? method.expression : undefined;
  const written = isElementAccessExpression(read) ? read.argumentExpression : isAt ? onlyArgumentIn(read) : undefined;
  if (!of || !written) return undefined;
  const position = bare(written);
  if (isNumericLiteral(position)) return Number(position.text) === 0 ? { of, end: "first" } : undefined;
  return (isAt ? negativeIn(position) === -1 : isLastPosition(position, of)) ? { of, end: "last" } : undefined;
};

/** Whether anything after `test`, in the function or the callback around it, says by a `!` that `array` has an item at one of its ends. */
const isReliedOn = (array: Expression, test: Node): boolean => {
  const path = pathText(array);
  const relies = (n: Node): true | undefined => {
    const end = n.pos >= test.end && isNonNullExpression(n) ? endIn(n.expression) : undefined;
    return end && pathText(end.of) === path ? true : n.forEachChild(relies);
  };
  let around: Node = test;
  while (around.parent && !isArrowFunction(around) && !isFunctionDeclaration(around)) around = around.parent;
  return relies(around) ?? false;
};

/** The array whose emptiness `e` asks where a `!` after it relies on the answer, and the tag that its first item has where `e` is true; undefined for any other expression. */
const reliedOnIn = async (cx: Context, e: Expression): Promise<{ readonly array: Expression; readonly tag: "none" | "some" } | undefined> => {
  const test = bare(e);
  const asked = isBinaryExpression(test) ? emptinessIn(test) : undefined;
  if (!asked || !isReliedOn(asked.of, test) || !(await cx.checker.isArrayType(await cx.checker.getTypeAtLocation(asked.of)))) return undefined;
  return { array: asked.of, tag: asked.by === "eq" ? "none" : "some" };
};

/** The first item of `list` as `scope` has it: read from there, or the variable that holds it. Undefined where the list isn't one that a name or a path of fields reads, or its items may be absent themselves, so an absent one says nothing of the length. */
const firstOf = ({ value: list, k }: Operand, scope: Scope): Operand | undefined => {
  if (k.k !== "array" || k.item.k === "maybe" || !sameRead(list, list)) return undefined;
  const { at } = list;
  const value = openedIn(scope, { v: "at", list, index: { v: "lit", k: NAT, value: 0, at }, at });
  return { value, k: (value.v === "var" ? heldKind(scope, value.name) : undefined) ?? optionalOf(k.item) };
};

/** The array that `e` tests for being empty where a `!` after it relies on that, read as whether its first item is present. `is` is undefined where the array was refused. The whole is undefined for any other comparison, and where the item is known to be present already. */
export const filledTest = async (cx: Context, e: BinaryExpression, scope: Scope): Promise<{ readonly is: Value | undefined } | undefined> => {
  const relied = await reliedOnIn(cx, e);
  if (!relied) return undefined;
  const list = await cx.read.operand(cx, relied.array, undefined, scope);
  if (!list) return { is: undefined };
  const first = firstOf(list, scope);
  return first?.k.k === "maybe" ? { is: { v: "is", of: first.value, type: first.k, tags: [relied.tag], at: cx.where(e) } } : undefined;
};

/** Whether `e` tests an array for being empty where a `!` after it relies on that. */
export const testsFilled = async (cx: Context, e: Expression): Promise<boolean> => (await reliedOnIn(cx, e)) !== undefined;

/** The variable that the list `v` is, or is a field of; undefined for any other list. */
const rootOf = (v: Value): string | undefined => (v.v === "var" ? v.name : v.v === "field" || v.v === "item" ? rootOf(v.of) : undefined);

/** The variable that holds the first item of the array that condition `e` tests for being empty, where a `!` after it relies on that: the statement that binds it before the test, and the scope that has it. Undefined for any other condition, and where a variable holds it already. */
export const firstHeld = async (cx: Context, e: Expression, scope: Scope): Promise<{ readonly bound: Stmt; readonly scope: Scope } | undefined> => {
  const relied = await reliedOnIn(cx, e);
  const list = relied && (await cx.read.operand(cx, relied.array, undefined, scope));
  const first = list && firstOf(list, scope);
  const of = list && rootOf(list.value);
  if (first?.value.v !== "at" || of === undefined) return undefined;
  const { value: read, k } = first;
  const { name, scope: held } = hold(scope, nameFor(innerOf(k)), { k, by: "const" });
  return { bound: { s: "let", name, k, value: read, at: cx.where(e) }, scope: { ...held, firsts: [...scope.firsts, { of, read, name }] } };
};

/** The variable that says by its presence what `e` tests, an array for being empty, and the tag that has where `e` is true; undefined for any other expression, and where no variable holds the first item. */
export const heldTest = async (cx: Context, e: Expression, scope: Scope): Promise<{ readonly on: string; readonly tag: "none" | "some" } | undefined> => {
  const relied = scope.firsts.length ? await reliedOnIn(cx, e) : undefined;
  const list = relied && (await cx.read.operand(cx, relied.array, undefined, scope));
  const first = list && firstOf(list, scope);
  return relied && first?.value.v === "var" && first.k.k === "maybe" ? { on: first.value.name, tag: relied.tag } : undefined;
};

/** `x!`: `x`, where a test around it or before it says that it is present. The last item of an array is present where the first is, so it is read with that one in its place where it would be absent, which it never is. */
export const asserted = async (cx: Context, e: NonNullExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const read = await cx.read.operand(cx, e.expression, want, scope);
  if (!read) return undefined;
  const { value, k } = read;
  if (k.k !== "maybe") return value;
  const end = endIn(e.expression);
  const list = end && (await cx.read.operand(cx, end.of, undefined, scope));
  const first = list && firstOf(list, scope);
  if (!first || first.k.k === "maybe") return refuseForm(cx, e, NON_NULL);
  return end.end === "first" ? first.value : whenPresent(cx, e, { value, k }, scope, (inner) => Promise.resolve({ some: inner.value, none: first.value }));
};
