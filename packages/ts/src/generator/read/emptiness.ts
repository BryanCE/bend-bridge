/**
 * A test of a `length` that only asks whether a string or an array is empty, and what it says of an array: that its first and last items are there, which a `!` after it relies on.
 * A `!` relies the same way on `Object.hasOwn(record, key)`, which says that the record has a value at the key.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { BinaryExpression, Expression, Node } from "typescript/ast";
import { isArrowFunction, isBinaryExpression, isCallExpression, isElementAccessExpression, isFunctionDeclaration, isNonNullExpression, isOptionalChain, isPropertyAccessExpression } from "typescript/ast/is";
import { innerOf, optionalOf } from "@bend-bridge/core";
import type { Stmt, Value } from "@bend-bridge/core";
import { type Context, heldKind, hold, nameFor, NAT, type Operand, ownAskedIn, type Scope } from "./context.ts";
import { openedIn, sameRead } from "./narrowing.ts";
import { alternativesIn, bare, fieldPathIn, methodIn, negativeIn, numberIn, onlyArgumentIn } from "./syntax.ts";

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
  const [first, last] = [numberIn(left), numberIn(right)];
  const [length, count, how] = first === undefined ? [left, last, by] : [right, first, MIRRORED[by]];
  if (!isPropertyAccessExpression(length) || length.name.text !== "length" || isOptionalChain(length) || count === undefined) return undefined;
  const same = EMPTINESS.get(`${how} ${count}`);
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
  const length = bare(e.left);
  return isPropertyAccessExpression(length) && length.name.text === "length" && pathText(length.expression) === pathText(array) && numberIn(e.right) === 1;
};

/** An item at one end of an array, which is there wherever the array isn't empty. */
type EndRead = { readonly of: Expression; readonly end: "first" | "last" };

/** The array, and which end of it, that `e` reads the item at: `xs[0]`, `xs.at(0)`, `xs[xs.length - 1]` or `xs.at(-1)`. Undefined for any other expression. */
export const endIn = (e: Expression): EndRead | undefined => {
  const read = bare(e);
  const method = methodIn(read);
  const isAt = method?.name.text === "at" && !isOptionalChain(read);
  const of = isElementAccessExpression(read) && !isOptionalChain(read) ? read.expression : isAt ? method.expression : undefined;
  const written = isElementAccessExpression(read) ? read.argumentExpression : isAt && isCallExpression(read) ? onlyArgumentIn(read) : undefined;
  if (!of || !written) return undefined;
  const position = bare(written);
  const place = numberIn(position);
  if (place !== undefined) return place === 0 ? { of, end: "first" } : undefined;
  return (isAt ? negativeIn(position) === -1 : isLastPosition(position, of)) ? { of, end: "last" } : undefined;
};

/** Whether anything after `test`, in the function or the callback around it, says by a `!` that what it reads is present, where that `isSought`. */
const isReliedOn = (test: Node, isSought: (read: Expression) => boolean): boolean => {
  const relies = (n: Node): true | undefined => (n.pos >= test.end && isNonNullExpression(n) && isSought(bare(n.expression)) ? true : n.forEachChild(relies));
  let around: Node = test;
  while (around.parent && !isArrowFunction(around) && !isFunctionDeclaration(around)) around = around.parent;
  return relies(around) ?? false;
};

/** The array whose emptiness `e` asks where a `!` after it relies on the answer, and the tag that its first item has where `e` is true; undefined for any other expression. */
const reliedOnIn = async (cx: Context, e: Expression): Promise<{ readonly array: Expression; readonly tag: "none" | "some" } | undefined> => {
  const test = bare(e);
  const asked = isBinaryExpression(test) ? emptinessIn(test) : undefined;
  const path = asked && pathText(asked.of);
  const isEnd = (read: Expression): boolean => { const end = endIn(read); return end !== undefined && pathText(end.of) === path; };
  if (!asked || !isReliedOn(test, isEnd) || !(await cx.checker.isArrayType(await cx.checker.getTypeAtLocation(asked.of)))) return undefined;
  return { array: asked.of, tag: asked.by === "eq" ? "none" : "some" };
};

/** The test `Object.hasOwn(record, key)` that `e` is, or is the opposite of, where a `!` on `record[key]` after it relies on that, and the tag that the value there has where `e` is true; undefined for any other expression. */
const ownReliedOnIn = async (cx: Context, e: Expression): Promise<{ readonly test: Expression; readonly tag: "none" | "some" } | undefined> => {
  const [asked, ...others] = alternativesIn(e);
  const own = asked && !others.length ? await ownAskedIn(cx, asked.e) : undefined;
  if (!asked || !own) return undefined;
  const [record, key] = [pathText(own.record), bare(own.key).getText()];
  const isValue = (read: Expression): boolean => isElementAccessExpression(read) && pathText(read.expression) === record && bare(read.argumentExpression).getText() === key;
  return isReliedOn(e, isValue) ? { test: asked.e, tag: asked.holds ? "some" : "none" } : undefined;
};

/** The first item of `list` as `scope` has it: read from there, or the variable that holds it. Undefined where the list isn't one that a name or a path of fields reads, or its items may be absent themselves, so an absent one says nothing of the length. */
export const firstOf = ({ value: list, k }: Operand, scope: Scope): Operand | undefined => {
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

/** Whether `e` tests that an array is empty, or that a record has a key, where a `!` after it relies on that. */
export const testsFilled = async (cx: Context, e: Expression): Promise<boolean> => ((await reliedOnIn(cx, e)) ?? (await ownReliedOnIn(cx, e))) !== undefined;

/** The variables that a list, a record or a key `v` is read from: itself, or what it is a field of, and none for a literal. Undefined for any other value. */
const rootsOf = (v: Value): readonly string[] | undefined => (v.v === "lit" ? [] : v.v === "var" ? [v.name] : v.v === "field" || v.v === "item" ? rootsOf(v.of) : undefined);

/** The value that a test asks the presence of: that as a scope has it, the variables it is read `from`, and the tag it has where the test is true. */
type Relied = { readonly read: Operand; readonly from: readonly string[]; readonly tag: "none" | "some" };

/** What `e` tests the presence of, an array's first item or what a record has at a key, where a `!` after it relies on that; undefined for any other expression. */
const presenceReliedOn = async (cx: Context, e: Expression, scope: Scope): Promise<Relied | undefined> => {
  const relied = await reliedOnIn(cx, e);
  if (relied) {
    const list = await cx.read.operand(cx, relied.array, undefined, scope);
    const [read, from] = [list && firstOf(list, scope), list && rootsOf(list.value)];
    return read && from && { read, from, tag: relied.tag };
  }
  const own = await ownReliedOnIn(cx, e);
  const test = own && (await cx.read.condition(cx, own.test, scope));
  if (!own || test?.v !== "is") return undefined;
  const { of, type: k } = test;
  if (of.v === "var") return { read: { value: of, k }, from: [of.name], tag: own.tag };
  const [map, key] = of.v === "lookup" ? [rootsOf(of.map), rootsOf(of.key)] : [];
  return map && key && { read: { value: of, k }, from: [...map, ...key], tag: own.tag };
};

/** The variable that holds what condition `e` tests the presence of, an array's first item or what a record has at a key, where a `!` after it relies on that: the statement that binds it before the test, and the scope that has it. Undefined for any other condition, and where a variable holds it already. */
export const firstHeld = async (cx: Context, e: Expression, scope: Scope): Promise<{ readonly bound: Stmt; readonly scope: Scope } | undefined> => {
  const relied = await presenceReliedOn(cx, e, scope);
  if (!relied || relied.read.value.v === "var") return undefined;
  const { read: { value: read, k }, from: of } = relied;
  const { name, scope: held } = hold(scope, nameFor(innerOf(k)), { k, by: "const" });
  return { bound: { s: "let", name, k, value: read, at: cx.where(e) }, scope: { ...held, firsts: [...scope.firsts, { of, read, name }] } };
};

/** The variable that says by its presence what `e` tests, an array for being empty or a record for having a key, and the tag that has where `e` is true; undefined for any other expression, and where no variable holds the value. */
export const heldTest = async (cx: Context, e: Expression, scope: Scope): Promise<{ readonly on: string; readonly tag: "none" | "some" } | undefined> => {
  const relied = scope.firsts.length ? await presenceReliedOn(cx, e, scope) : undefined;
  return relied?.read.value.v === "var" && relied.read.k.k === "maybe" ? { on: relied.read.value.name, tag: relied.tag } : undefined;
};
