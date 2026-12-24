/**
 * What a value reads before it can be lowered, and what a def is named after.
 *
 * @module
 */
import { bendName } from "../bend-names.ts";
import { beforeItems, fallsBack, hasBody, isPartRead, type PartRead, partsOf, readsOf, type Value } from "../host-ir.ts";
import { type Decl, declOf } from "../ir.ts";
import type { Scope } from "./scope.ts";

export type Pick = Extract<Value, { v: "pick" }>;
export type Is = Extract<Value, { v: "is" }>;
export type When = Extract<Value, { v: "when" }>;
export type Bind = Extract<Value, { v: "bind" }>;

/** Whether a `match` with no tag to know opens a value of type `d` for `read`: a record for a field, a tuple for an element. */
export const opensFor = (read: PartRead, d: Decl | undefined): boolean => d?.kind === (read.v === "item" ? "tuple" : "record");

/** Whether computing `v` costs nothing, so it can be computed where it might not be needed: a variable or a literal (an enum's is a `make`). */
const isCheap = (v: Value): boolean => v.v === "var" || v.v === "lit" || v.v === "none" || (v.v === "make" && v.fields.size === 0);

/** Whether Base has a def for `v`: it only falls back to a value that costs nothing. */
export const isInBase = (v: When): boolean => fallsBack(v) && isCheap(v.none);

/** The values inside `v` that are computed where `v` is: the sides of a `pick`, a `when` and a `cases` and the body of a `bind`, an `over`, a `series` or a `sort` are computed in its helper. */
const computedWith = (v: Value): readonly Value[] => (v.v === "pick" ? [v.cond] : v.v === "over" || v.v === "sort" || v.v === "series" ? beforeItems(v) : v.v === "when" ? [v.of] : v.v === "bind" ? [v.value] : v.v === "cases" ? [v.on] : partsOf(v));

/** The first read of a field or element of something other than a variable, that `v` needs before it can be lowered; the value it reads from needs none. */
export const unnamed = (v: Value): PartRead | undefined => {
  for (const x of computedWith(v)) {
    const found = unnamed(x);
    if (found) return found;
  }
  return isPartRead(v) && v.of.v !== "var" ? v : undefined;
};

/** Whether `v` holds a value that only a def can compute: Bend matches to pick, to test a tag, to read a field or element, to open an optional and to go through a list, and only a def's body holds a `match`; and only a def's parameter holds a value it reads more than once. */
export const needsDef = (v: Value): boolean => v.v === "pick" || v.v === "bind" || v.v === "is" || v.v === "cases" || isPartRead(v) || hasBody(v) || (v.v === "when" && !isInBase(v)) || partsOf(v).some(needsDef);

/** The developer's variables `v` reads, as one name for a def. */
export const readNames = (v: Value, scope: Scope): string => [...new Set(readsOf(v).flatMap((name) => scope.made.get(name) ?? [name]).map(bendName))].join("_") || "literal";

/** The first record or tuple variable `v` reads a part of before it is opened. */
export const unopened = (v: Value, scope: Scope, decls: ReadonlyMap<string, Decl>): string | undefined => {
  if (isPartRead(v) && v.of.v === "var") {
    const b = scope.vars.get(v.of.name);
    return b?.kind === "plain" && opensFor(v, declOf(b.k, decls)) ? v.of.name : undefined;
  }
  for (const x of computedWith(v)) {
    const found = unopened(x, scope, decls);
    if (found) return found;
  }
  return undefined;
};

/** The first read of a part of variable `name` that is computed where `v` is. */
export const partReadOf = (name: string, v: Value): PartRead | undefined => {
  if (isPartRead(v) && v.of.v === "var") return v.of.name === name ? v : undefined;
  for (const x of computedWith(v)) {
    const found = partReadOf(name, x);
    if (found) return found;
  }
  return undefined;
};
