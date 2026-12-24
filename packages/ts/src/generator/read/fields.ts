/**
 * Fields read from a value, one at a time or along a chain with a `?.` in it.
 *
 * @module
 */
import type { Expression, Node, PropertyAccessExpression } from "typescript/ast";
import { innerOf, optionalOf, tagName } from "@bend-bridge/core";
import type { K, Value } from "@bend-bridge/core";
import { countOf, overRead } from "./arrays.ts";
import { refuseCall } from "./calls.ts";
import { caseWhenTrue, type Context, declOf, heldKind, kindName, type Operand, type Scope, tagIs } from "./context.ts";
import { keysOf, mapCall } from "./maps.ts";
import { casesKnown, tagWritten, trialOf, usedIn, whenPresent } from "./narrowing.ts";
import { numberCall } from "./numbers.ts";
import { STRING } from "./operators.ts";
import { isOpenable, lifted, plainOnly, widened } from "./optional.ts";
import { isOnNumber } from "./receivers.ts";
import { setNamed } from "./sets.ts";
import { lengthOfText, textMethodOf } from "./strings.ts";
import { bare, type Link } from "./syntax.ts";

/** Whether some of `cases`, of the union `k`, lack the field `field` that others of its cases have. */
const someLack = (cx: Context, k: K | undefined, cases: ReadonlySet<string>, field: string): boolean => {
  const d = declOf(cx, k);
  if (d?.kind !== "union" || field === d.tagKey) return false;
  const having = d.cases.filter((c) => c.fields.some((f) => f.ts === field)).map(tagName);
  return having.length > 0 && [...cases].some((tag) => !having.includes(tag));
};

/** Field `field` of `of`, read at `n`, where a message calls `of` `owner`. One that needs a test around it to say which case `of` is stops the read, and the test is read again. */
export const fieldRead = (cx: Context, n: Node, of: Value, field: string, owner: string, scope: Scope): Value | undefined => {
  const trial = trialOf(scope, of);
  const cases = casesKnown(scope, of) ?? trial?.cases;
  if (cases && someLack(cx, trial?.k ?? (of.v === "var" ? heldKind(scope, of.name) : undefined), cases, field)) {
    if (!trial) return cx.refuse(n, `\`${owner}.${field}\` is read where ${owner}'s case isn't known`, "test the tag in its own if first, and put the rest inside it");
    trial.needed = true;
    return undefined;
  }
  return { v: "field", of, field, at: cx.where(n) };
};

/** `of.length`: how many items an array has, a string's length, or a field of that name. */
const lengthOf = (cx: Context, e: PropertyAccessExpression, read: Operand, scope: Scope): Value | undefined => {
  const { value: of, k } = read;
  if (k.k === "array") return countOf(cx, e, { list: of, item: k.item });
  if (k.k === "string" || declOf(cx, k)?.kind === "enum") return lengthOfText(cx, e, read, scope);
  return fieldRead(cx, e, of, "length", bare(e.expression).getText(), scope);
};

/** The field `e` reads, of the value `of` before it. The `size` of a `Map` is how many keys it has. A union's boolean tag is the test for the case it is true of, and its string tag is text where its place takes a string. */
const fieldOn = async (cx: Context, e: PropertyAccessExpression, of: Operand, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  if (of.k.k === "map" && of.k.style === "map" && e.name.text === "size") return countOf(cx, e, { list: keysOf(cx, e, of.value), item: STRING });
  const tag = caseWhenTrue(cx, of.k, e.name.text);
  if (tag !== undefined) return tagIs(cx, e.expression, of, tag, cx.where(e), scope);
  const d = declOf(cx, of.k);
  if (want?.k === "string" && d?.kind === "union" && d.tagKey === e.name.text) return tagWritten(cx, e, of, want, scope);
  const read = e.name.text === "length" ? lengthOf(cx, e, of, scope) : fieldRead(cx, e, of.value, e.name.text, bare(e.expression).getText(), scope);
  return read && usedIn(cx, scope, read);
};

/** `of.field`, for any value `of`, in a place of type `want`. The `size` of a local `Set` is how many items it has. */
export const fieldOf = async (cx: Context, e: PropertyAccessExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const set = e.name.text === "size" ? await setNamed(cx, e.expression, scope) : undefined;
  if (set) return countOf(cx, e, set);
  const of = plainOnly(cx, e.expression, await cx.read.operand(cx, e.expression, undefined, scope), scope);
  return of && fieldOn(cx, e, of, want, scope);
};

/** What `link` gives of `of`, the value before it. */
const linked = async (cx: Context, { access, call }: Link, of: Operand, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  if (!call) return fieldOn(cx, access, of, want, scope);
  if (of.k.k === "array") return overRead(cx, call, access, of, want, scope);
  if (of.k.k === "map") return mapCall(cx, call, access, of, scope);
  if (await isOnNumber(cx, access)) return numberCall(cx, call, access, of, scope);
  const onText = await textMethodOf(cx, access);
  return onText ? onText(cx, { e: call, method: access, of, scope }) : refuseCall(cx, call);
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
    const present = want ? widened(cx, { value, k }, want) : { value, k };
    const absent = optionalOf(innerOf(present.k));
    return { some: lifted(cx, present, absent).value, none: { v: "none", k: absent, at } };
  });
  // The absent side has the type of the whole, where what is present can spell absent another way.
  const k = read && (await cx.read.kindOf(cx, read, e, scope));
  return k && { ...read, none: { v: "none", k, at } };
};
