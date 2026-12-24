/**
 * Tuples: an array literal where one is expected, and its items by position.
 *
 * @module
 */
import type { ArrayLiteralExpression, ElementAccessExpression, Node } from "typescript/ast";
import { isSpreadElement } from "typescript/ast/is";
import type { Decl, K, Value } from "@bend-bridge/core";
import { constantIn } from "./constants.ts";
import { type Context, declOf, type Operand, refuseForm, type Scope } from "./context.ts";
import { literalIn, numberIn } from "./syntax.ts";

type Tuple = Extract<Decl, { kind: "tuple" }>;

/** The tuple type `k` is; undefined for any other type. */
export const tupleIn = (cx: Context, k: K | undefined): Tuple | undefined => {
  const d = declOf(cx, k);
  return d?.kind === "tuple" ? d : undefined;
};

/** An array literal where a `k` is expected, which is the tuple type `tuple`: one item for each of its positions. */
export const tupleMade = async (cx: Context, e: ArrayLiteralExpression, k: K, tuple: Tuple, scope: Scope): Promise<Value | undefined> => {
  const spread = e.elements.find(isSpreadElement);
  if (spread) return refuseForm(cx, spread, { what: "a spread in a tuple literal", fix: "write each item by its position, e.g. `[pair[0], pair[1]]`" });
  if (e.elements.length !== tuple.items.length) return cx.refuse(e, `${tuple.name} has ${tuple.items.length} item(s), and this literal writes ${e.elements.length}`, "write one item for each position of the tuple");
  const items: Value[] = [];
  for (const [i, element] of e.elements.entries()) {
    const read = await cx.read.value(cx, element, tuple.items[i], scope);
    if (!read) return undefined;
    items.push(read);
  }
  return { v: "tuple", items, k, at: cx.where(e) };
};

/** The item at `index` of `of`, a `tuple`, which `read` writes. It is always there. */
export const tupleItem = (cx: Context, read: Node, of: Value, tuple: Tuple, index: number): Operand | undefined => {
  const k = tuple.items[index];
  return k
    ? { value: { v: "item", of, index, at: cx.where(read) }, k }
    : cx.refuse(read, `\`${read.getText()}\` reads position ${index} of ${tuple.name}, which has ${tuple.items.length} item(s)`, "read a position the tuple has, counted from 0");
};

/** `pair[0]`, on `of`, a `tuple`. The type of an item is known only where its position is. */
export const tupleIndexed = async (cx: Context, e: ElementAccessExpression, of: Value, tuple: Tuple): Promise<Operand | undefined> => {
  const position = e.argumentExpression;
  const written = literalIn((await constantIn(cx, position))?.literal ?? position);
  const place = written && numberIn(written);
  return place !== undefined
    ? tupleItem(cx, e, of, tuple, place)
    : refuseForm(cx, e, { what: `indexing a tuple by anything but a literal position (\`${e.getText()}\`)`, fix: "write the position, e.g. `pair[0]`" });
};
