/**
 * An array's item by position: what reads it, and that TypeScript says it can be absent.
 *
 * @module
 */
import { TypeFlags } from "typescript/async";
import type { BindingName, Node } from "typescript/ast";
import { isElementAccessExpression, isSourceFile } from "typescript/ast/is";
import { optionalOf } from "@bend-bridge/core";
import type { K, Value } from "@bend-bridge/core";
import { type Context, membersAt, type Operand } from "./context.ts";

/** An array, and the type of its items. */
export type Items = { readonly list: Value; readonly item: K };

/** The item at position `index`, which `read` writes: absent past the array's end. */
export const itemAt = (cx: Context, read: Node, { list, item }: Items, index: Value): Operand | undefined =>
  item.k === "maybe"
    ? cx.refuse(read, `\`${read.getText()}\` reads an item that may itself be absent, so an absent item and a position past the end look the same`, "put the optional value in a record, and make a list of those")
    : { value: { v: "at", list, index, at: cx.where(read) }, k: optionalOf(item) };

/** Every place in the top-level statement around `read` that reads by the same text as it does. */
const sameReads = (read: Node): readonly Node[] => {
  let top = read;
  while (top.parent && !isSourceFile(top.parent)) top = top.parent;
  const text = read.getText();
  const found: Node[] = [read];
  const visit = (n: Node): void => {
    if (isElementAccessExpression(n) && n !== read && n.getText() === text) found.push(n);
    n.forEachChild(visit);
  };
  visit(top);
  return found;
};

/** Refuse `read`, an `xs[i]`, a `stock[key]` or what a pattern takes an item to, unless TypeScript says it can be undefined: there, or at the test that narrows it there. */
export const saidAbsent = async (cx: Context, read: Node, of: Operand): Promise<Operand | undefined> => {
  for (const n of sameReads(read)) if ((await membersAt(cx, n)).some((t) => (t.flags & TypeFlags.Undefined) !== 0)) return of;
  return cx.refuse(read, `\`${read.getText()}\` can be undefined, and TypeScript doesn't say so here`, `turn on noUncheckedIndexedAccess in your tsconfig${of.value.v === "lookup" ? "" : ", or loop over the array with for...of"}`);
};

/** The item at position `index` that an array pattern takes `to` a name or another pattern, with no default for one that is absent. */
export const itemTakenTo = async (cx: Context, to: BindingName, items: Items, index: Value): Promise<Operand | undefined> => {
  const read = itemAt(cx, to, items, index);
  return read && saidAbsent(cx, to, read);
};
