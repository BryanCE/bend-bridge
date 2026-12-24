/**
 * A constant table read by a key that isn't written out.
 *
 * @module
 */
import type { ElementAccessExpression } from "typescript/ast";
import { tagsOf } from "@bend-bridge/core";
import type { K, Value } from "@bend-bridge/core";
import { constantValue, entryAt, type Table } from "./constants.ts";
import { type Constant, type Context, kindName, type Operand, type Scope } from "./context.ts";
import { readOnce } from "./narrowing.ts";
import { comparedBy, oneKind, pickedBy } from "./operators.ts";
import { refuseOptional } from "./optional.ts";

/** `entry` of a table, which `e` reads, with its type. */
const entryRead = async (cx: Context, e: ElementAccessExpression, entry: Constant, want: K | undefined, scope: Scope): Promise<Operand | undefined> => {
  const value = await constantValue(cx, e, entry, want, scope);
  const k = value && (await cx.read.kindOf(cx, value, e, scope));
  return k && { value, k };
};

/** `TABLE[x]`: the entry for each string `x` can be, chosen by `x`'s tag as the `?:`s that write each one out choose it. */
export const chosenFrom = async (cx: Context, e: ElementAccessExpression, table: Table, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const { expression, argumentExpression: key } = e;
  const read = await cx.read.value(cx, key, undefined, scope);
  const by = read && (await comparedBy(cx, read, key, scope));
  if (!by) return undefined;
  const { of, k: type } = by;
  if (type.k === "maybe") return refuseOptional(cx, key, type, scope);
  if (!by.tag) return cx.refuse(key, `\`${key.getText()}\` is a ${kindName(type)}, and ${expression.getText()} is read by one of its own keys`, "give the key a union of string literals as its type");
  const tags = tagsOf(type, cx.decls);
  const entries = new Map(await Promise.all(tags.map(async (tag) => [tag, await entryAt(cx, table, tag)] as const)));
  const missing = tags.filter((tag) => !entries.get(tag));
  if (missing.length) return cx.refuse(e, `${expression.getText()} has no entry for ${missing.map((tag) => JSON.stringify(tag)).join(", ")}`, missing.length > 1 ? "add the entries" : "add the entry");
  const at = cx.where(e);
  return readOnce(at, { value: of, k: type }, scope, async ({ value: once }, inside) => {
    let chosen: Operand | undefined;
    for (const [tag, constant] of [...entries].reverse()) {
      const entry = constant && (await entryRead(cx, e, constant, want, inside));
      const sides = entry && chosen && oneKind(cx, e, e.getText(), [entry, chosen]);
      if (!entry || (chosen && !sides)) return undefined;
      chosen = sides ? { value: pickedBy(cx, e, { v: "is", of: once, type, tags: [tag], at }, sides), k: sides[0].k } : entry;
    }
    return chosen?.value;
  });
};
