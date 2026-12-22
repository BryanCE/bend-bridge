/**
 * An array made from a count: `Array.from({ length: n }, (_, i) => ...)`, and `new Array<T>(n).fill(x)`. JavaScript's own array of `n` places
 * with nothing in them is refused: its items are `undefined`, or not there at all.
 *
 * @module
 */
import type { CallExpression, Expression, NewExpression } from "typescript/ast";
import { isCallExpression, isIdentifier, isNewExpression, isObjectLiteralExpression, isPropertyAssignment, isShorthandPropertyAssignment } from "typescript/ast/is";
import type { K, Value } from "@bend-bridge/core";
import { type CallbackForm, callbackIn, timesRead } from "./callbacks.ts";
import { bind, type Context, isGlobal, kindName, NAT, type Operand, refuseForm, type Scope } from "./context.ts";
import { readOnce } from "./narrowing.ts";
import { natIn } from "./optional.ts";
import { bare, methodIn } from "./syntax.ts";

/** `Array.from` gives its callback the item at each place, which is `undefined` for every one, and then the place. */
const BY_PLACE: CallbackForm = { takes: ["item", "index"], fix: "write the callback as (_, i) => <expression>", named: "write the call out: `(_, i) => f(i)`" };

/** What makes an array of a length with nothing in it: `new Array(n)`, or `Array(n)`. */
type Sized = { readonly written: NewExpression | CallExpression; readonly args: readonly Expression[] };

/** The `new Array(...)` or `Array(...)` that `e` writes; undefined for anything else. */
const sizedIn = async (cx: Context, e: Expression): Promise<Sized | undefined> => {
  const written = bare(e);
  if (!isNewExpression(written) && !isCallExpression(written)) return undefined;
  const { expression, arguments: args } = written;
  return isIdentifier(expression) && (await isGlobal(cx, expression, "Array")) ? { written, args: args ?? [] } : undefined;
};

/** The `n` of `{ length: n }`, where that is all `e` writes. */
const lengthIn = (e: Expression): Expression | undefined => {
  const written = bare(e);
  const [only, ...others] = isObjectLiteralExpression(written) ? written.properties : [];
  if (!only || others.length || !(isPropertyAssignment(only) || isShorthandPropertyAssignment(only)) || only.name.getText() !== "length") return undefined;
  if (isPropertyAssignment(only)) return only.initializer;
  return isIdentifier(only.name) ? only.name : undefined;
};

/** `e` read as how many items an array is to have. */
const countIn = (cx: Context, e: Expression, scope: Scope): Promise<Value | undefined> =>
  natIn(cx, e, scope, (text, k) => [`\`${text}\` is a ${kindName(k)}, and the length of an array is a Nat`, "make it from a Nat"]);

/** `body`, which `written` writes, as each item of the array of `count` items that `e` makes. */
const made = async (cx: Context, e: CallExpression, count: Value, written: Expression, { body, index }: { readonly body: Value; readonly index?: string }, scope: Scope): Promise<Value | undefined> => {
  const to = await cx.read.kindOf(cx, body, written, scope);
  return to && { v: "series", count, ...(index !== undefined && { index }), to, body, at: cx.where(e) };
};

const itemIn = (want: K | undefined): K | undefined => (want?.k === "array" ? want.item : undefined);

/** `Array.from({ length: n }, callback)`, which `e` writes; undefined, and no promise, for `Array.from` of anything else. */
export const fromLength = (cx: Context, e: CallExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> | undefined => {
  const [from, callback, ...more] = e.arguments;
  const length = from && lengthIn(from);
  if (!length) return undefined;
  return (async () => {
    if (!callback || more.length) return refuseForm(cx, e, { what: "`Array.from({ length: n })` with no callback, which makes an array of `undefined`,", fix: "give each item: `Array.from({ length: n }, (_, i) => i)`" });
    const count = await countIn(cx, length, scope);
    const read = count && (await callbackIn(cx, e, callback, BY_PLACE, scope));
    if (!read) return undefined;
    const [item] = read.items;
    if (item && typeof item !== "string" && (!isIdentifier(item) || (await timesRead(cx, read.gives, item)) > 0)) return cx.refuse(callback, `\`${item.getText()}\` is \`undefined\` for every item here`, "read the index, which is the callback's second parameter: `(_, i) => i`");
    const symbol = read.index && (await cx.checker.getSymbolAtLocation(read.index));
    const place = symbol && read.index ? bind(read.within, symbol, read.index.text, { k: NAT, by: "parameter" }) : undefined;
    const inside = place?.scope ?? read.within;
    const body = await cx.read.value(cx, read.gives, itemIn(want), inside);
    return body && made(cx, e, count, read.gives, { body, ...(place && { index: place.name }) }, inside);
  })();
};

/** `new Array<T>(n).fill(x)` or `Array(n).fill(x)`, which `e` writes; undefined for any other call. `x` is computed once, as JavaScript does. */
export const filledIn = async (cx: Context, e: CallExpression): Promise<((want: K | undefined, scope: Scope) => Promise<Value | undefined>) | undefined> => {
  const method = methodIn(e);
  const sized = method?.name.text === "fill" ? await sizedIn(cx, method.expression) : undefined;
  const [length, ...others] = sized?.args ?? [];
  if (!sized || !length || others.length) return undefined;
  return async (want, scope) => {
    const [x, ...more] = e.arguments;
    if (!x || more.length) return cx.refuse(e, `\`fill\` on a new array is translated only with one argument, and it is given ${e.arguments.length}`, "fill the whole array: `new Array<Nat>(n).fill(0)`");
    const count = await countIn(cx, length, scope);
    const [written] = sized.written.typeArguments ?? [];
    const k = itemIn(want) ?? (written && (await cx.kindAt(written, "the item of a new array")));
    if (!count || (written && !k)) return undefined;
    const value = await cx.read.value(cx, x, k, scope);
    const read: Operand | undefined = value && (await cx.read.kindOf(cx, value, x, scope).then((found) => found && { value, k: k ?? found }));
    return read && readOnce(cx.where(e), read, scope, ({ value: once }) => ({ v: "series", count, to: read.k, body: once, at: cx.where(e) }), "filled");
  };
};

/** Refuse `e` where it is `new Array(...)` or `Array(...)` on its own; undefined, by its promise, for anything else. */
export const unfilled = async (cx: Context, e: Expression): Promise<(() => undefined) | undefined> => {
  const sized = await sizedIn(cx, e);
  if (!sized) return undefined;
  const text = sized.written.getText();
  return () => (sized.args.length === 1
    ? refuseForm(cx, e, { what: `an array with nothing in its places (\`${text}\`)`, fix: "fill it where it is made: `new Array<Nat>(n).fill(0)`, or `Array.from({ length: n }, (_, i) => i)`" })
    : refuseForm(cx, e, { what: `\`${text}\``, fix: "write the array's items: `[a, b]`" }));
};
