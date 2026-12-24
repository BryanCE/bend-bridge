/**
 * An optional value where the tests around it say that it is present ({@link isPresent}): what `x!` relies on, and what TypeScript takes from a test for the name of a variable. The arm of its absence is written with a
 * {@link placeholderOf} its type, and never runs.
 *
 * @module
 */
import type { Expression, NonNullExpression } from "typescript/ast";
import { tagName } from "@bend-bridge/core";
import type { Field, K, Value, Where } from "@bend-bridge/core";
import { type Context, declOf, eitherIn, kindName, NAT, type Operand, type Refusal, refuseForm, type Scope } from "./context.ts";
import { endIn, firstOf } from "./emptiness.ts";
import { whenPresent } from "./narrowing.ts";
import { isOpenable, type Openable } from "./optional.ts";
import { isPresent } from "./tested.ts";

export const NON_NULL: Refusal = { what: "a non-null assertion (`!`)", fix: "test xs.length > 0 (or the value against undefined) first" };

/**
 * A value of type `k` to stand where there is none: a local has none yet, or a test says that an optional value isn't absent. It is 0, "", `false`, an empty list or map, an absent optional, or a record, tuple or case of
 * those. Nothing reads it, as TypeScript takes no read of the local before it is given a value, and what a test rules out never runs. Undefined for a type with none: one that holds itself in every case, and an F32, which has no literal. `within` has the types this one is inside of.
 */
export const placeholderOf = (cx: Context, k: K, at: Where, within: ReadonlySet<string> = new Set()): Value | undefined => {
  switch (k.k) {
    case "bool": return { v: "lit", k, value: false, at };
    case "string": return { v: "lit", k, value: "", at };
    case "num": return k.bend === "F32" ? undefined : { v: "lit", k, value: 0, at };
    // A date is a Nat in Bend.
    case "date": return { v: "lit", k: NAT, value: 0, at };
    case "array": return { v: "list", k: k.item, items: [], at };
    case "map": return { v: "entries", k, entries: [], at };
    case "maybe": return { v: "none", k, at };
    case "ref": break;
  }
  const decl = declOf(cx, k);
  if (!decl || within.has(decl.name)) return undefined;
  const inside = new Set([...within, decl.name]);
  const make = (tag: string | undefined, fields: readonly Field[]): Value | undefined => {
    const values = fields.flatMap(({ ts, type }): [string, Value][] => {
      const value = placeholderOf(cx, type, at, inside);
      return value ? [[ts, value]] : [];
    });
    return values.length === fields.length ? { v: "make", type: k, tag, fields: new Map(values), at } : undefined;
  };
  switch (decl.kind) {
    case "enum": return make(decl.values[0]?.value, []);
    case "record": return make(undefined, decl.fields);
    case "union": return decl.cases.map((c) => make(tagName(c), c.fields)).find(Boolean);
    case "tuple": {
      const items = decl.items.flatMap((item) => placeholderOf(cx, item, at, inside) ?? []);
      return items.length === decl.items.length ? { v: "tuple", items, k, at } : undefined;
    }
    case "either": return decl.cases.flatMap((c): Value[] => {
      const value = placeholderOf(cx, c.type, at, inside);
      return value ? [{ v: "wrap", type: decl.name, is: c.is, value, at }] : [];
    })[0];
  }
};

/** What `of`, read at `e`, holds, where it is known to be present: undefined where nothing can stand for it in the arm of its absence. */
const heldIn = async (cx: Context, e: Expression, of: Openable, scope: Scope): Promise<Value | undefined> => {
  const none = placeholderOf(cx, of.k.inner, cx.where(e));
  return none && whenPresent(cx, e, of, scope, ({ value: some }) => Promise.resolve({ some, none }));
};

/** `read`, what the variable that `e` names holds: the plain value where a test around `e` or before it says that it is present. One of several cases is left as it is, as those are told apart by a branch on the variable itself. */
export const namedThere = async (cx: Context, e: Expression, read: Operand, scope: Scope): Promise<Value> => {
  if (!isOpenable(read)) return read.value;
  const { inner } = read.k;
  if (declOf(cx, inner)?.kind === "union" || eitherIn(cx, inner) || !(await isPresent(cx, e, read.k, scope))) return read.value;
  return (await heldIn(cx, e, read, scope)) ?? read.value;
};

/** `x!`: `x`, where a test around it or before it says that it is present. The last item of an array is present where the first is, so where a variable holds that one it is read with it in its place where it would be absent, which it never is. */
export const asserted = async (cx: Context, e: NonNullExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const read = await cx.read.operand(cx, e.expression, want, scope);
  if (!read) return undefined;
  if (!isOpenable(read)) return read.value;
  const end = endIn(e.expression);
  const list = end && (await cx.read.operand(cx, end.of, undefined, scope));
  const first = list && firstOf(list, scope);
  if (first && first.k.k !== "maybe") return end.end === "first" ? first.value : whenPresent(cx, e, read, scope, (inner) => Promise.resolve({ some: inner.value, none: first.value }));
  if (!(await isPresent(cx, e.expression, read.k, scope))) return refuseForm(cx, e, NON_NULL);
  return (await heldIn(cx, e, read, scope)) ?? cx.refuse(e, `\`${e.getText()}\` is known to be present by a test beside others, and nothing can stand for a ${kindName(read.k.inner)} where it isn't`, "test it in an `if` of its own around this");
};
