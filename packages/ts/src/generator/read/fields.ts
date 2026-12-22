/**
 * Fields read from a value, one at a time or along a chain with a `?.` in it.
 *
 * @module
 */
import type { Expression, Node, PropertyAccessExpression } from "typescript/ast";
import { innerOf, optionalOf, tagName } from "@bend-bridge/core";
import type { K, Value } from "@bend-bridge/core";
import { overRead, PASS_RESULT } from "./arrays.ts";
import { refuseCall } from "./calls.ts";
import { caseWhenTrue, type Context, declOf, heldKind, kindName, type Operand, type Scope, tagIs } from "./context.ts";
import { mapCall } from "./maps.ts";
import { isOpenable, lifted, openedIn, plainOnly, whenPresent, widened } from "./optional.ts";
import { textTest, textTestOf } from "./strings.ts";
import type { Link } from "./syntax.ts";

/** Whether only a tag test used as a value says that variable `name` is a case with `field`. */
const onlyTested = (cx: Context, name: string, field: string, scope: Scope): boolean => {
  const cases = scope.tested.get(name);
  const d = declOf(cx, heldKind(scope, name));
  if (!cases || d?.kind !== "union" || field === d.tagKey) return false;
  const having = d.cases.filter((c) => c.fields.some((f) => f.ts === field)).map(tagName);
  return having.length > 0 && [...cases].some((tag) => !having.includes(tag));
};

/** Field `field` of `of`, read at `n`, which a message calls `text`. */
export const fieldRead = (cx: Context, n: Node, of: Value, field: string, text: string, scope: Scope): Value | undefined => {
  if (of.v === "var" && onlyTested(cx, of.name, field, scope)) return cx.refuse(n, `\`${text}\` is read where ${of.name}'s case isn't known`, "test the tag in its own if first, and put the rest inside it");
  return { v: "field", of, field, at: cx.where(n) };
};

/** `of.length`: how many items an array has, or a field of that name. */
const lengthOf = (cx: Context, e: PropertyAccessExpression, { value: of, k }: Operand, scope: Scope): Value | undefined => {
  if (k.k === "array") return { v: "over", how: "count", list: of, k: k.item, at: cx.where(e) };
  const text = e.getText();
  if (k.k === "string" || declOf(cx, k)?.kind === "enum") return cx.refuse(e, `\`${text}\` isn't translated: JavaScript counts a string's UTF-16 units, and Bend counts its characters`, PASS_RESULT);
  return fieldRead(cx, e, of, "length", text, scope);
};

/** The field `e` reads, of the value `of` before it. A union's boolean tag is the test for the case it is true of. */
const fieldOn = async (cx: Context, e: PropertyAccessExpression, of: Operand, scope: Scope): Promise<Value | undefined> => {
  const tag = caseWhenTrue(cx, of.k, e.name.text);
  if (tag !== undefined) return tagIs(cx, e.expression, of, tag, cx.where(e), scope);
  const read = e.name.text === "length" ? lengthOf(cx, e, of, scope) : fieldRead(cx, e, of.value, e.name.text, e.getText(), scope);
  return read && openedIn(scope, read);
};

/** `of.field`, for any value `of`. */
export const fieldOf = async (cx: Context, e: PropertyAccessExpression, scope: Scope): Promise<Value | undefined> => {
  const of = plainOnly(cx, e.expression, await cx.read.operand(cx, e.expression, undefined, scope), scope);
  return of && fieldOn(cx, e, of, scope);
};

/** What `link` gives of `of`, the value before it. */
const linked = async (cx: Context, { access, call }: Link, of: Operand, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  if (!call) return fieldOn(cx, access, of, scope);
  if (of.k.k === "array") return overRead(cx, call, access, of, want, scope);
  if (of.k.k === "map") return mapCall(cx, call, access, of, scope);
  const test = await textTestOf(cx, access);
  return test ? textTest(cx, call, access, test, of, scope) : refuseCall(cx, call);
};

/** What chain `e` gives from `of`, the value before `links`. What follows a `?.` is read only where the value before that is present, and the chain is `undefined` where it is absent. */
export const chained = async (cx: Context, e: Expression, [link, ...rest]: readonly Link[], of: Operand, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  if (!link) return of.value;
  const before = link.access.expression;
  const from = async (plain: Operand, inside: Scope): Promise<Value | undefined> => {
    const value = await linked(cx, link, plain, rest.length ? undefined : want, inside);
    if (!value || !rest.length) return value;
    const k = await cx.read.kindOf(cx, value, link.e, inside);
    return k && chained(cx, e, rest, { value, k }, want, inside);
  };
  if (!link.access.questionDotToken) {
    const plain = plainOnly(cx, before, of, scope);
    return plain && from(plain, scope);
  }
  if (!isOpenable(of)) return cx.refuse(link.e, `\`${before.getText()}\` is a ${kindName(of.k)}, which is never absent`, "write `.` in place of `?.`");
  const at = cx.where(e);
  const read = await whenPresent(cx, e, of, scope, async (inner, inside) => {
    const value = await from(inner, inside);
    const k = value && (await cx.read.kindOf(cx, value, e, inside));
    if (!k) return undefined;
    const present = want ? widened({ value, k }, want) : { value, k };
    const absent = optionalOf(innerOf(present.k));
    return { some: lifted(present, absent).value, none: { v: "none", k: absent, at } };
  });
  // The absent side has the type of the whole, where what is present can spell absent another way.
  const k = read && (await cx.read.kindOf(cx, read, e, scope));
  return k && { ...read, none: { v: "none", k, at } };
};
