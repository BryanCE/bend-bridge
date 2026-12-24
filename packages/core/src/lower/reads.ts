/**
 * What a value reads before it can be lowered, and what a def is named after.
 *
 * @module
 */
import { bendName } from "../bend-names.ts";
import type { Case } from "../cases.ts";
import { armOf, beforeItems, fallsBack, hasBody, isInside, isPartRead, ownValues, partName, type PartRead, partsOf, readsOf, sidesOf, type Stmt, type Value, valueFor } from "../host-ir.ts";
import { type Decl, declOf } from "../ir.ts";
import { partKnown, type Scope } from "./scope.ts";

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
    return b?.kind === "plain" && !partKnown(b, partName(v)) && opensFor(v, declOf(b.k, decls)) ? v.of.name : undefined;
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

/** Those of `cases` that a branch can meet: `c` alone where that is known, and none that is not `left` there. */
export const casesHere = (cases: readonly Case[], c: Case | undefined, left: readonly string[] | undefined): readonly Case[] => (c ? [c] : left ? cases.filter((x) => x.tag !== undefined && left.includes(x.tag)) : cases);

/** What `v` reads of variable `name`, as {@link partsNeeded} gives it. */
const partsNeededBy = (name: string, v: Value, cases: readonly Case[], c: Case | undefined): readonly (string | undefined)[] => {
  if (v.v === "var") return isInside(name, v.name) && !c?.holds ? [undefined] : [];
  if (isPartRead(v) && v.of.v === "var" && v.of.name === name) return c?.fields.some((f) => f.ts === partName(v)) ? [] : [partName(v)];
  if (v.v === "cases" && v.on.v === "var" && v.on.name === name) {
    // It matches the value again as a new variable, which has no parts but those of the case it finds.
    const isEnough = casesHere(cases, c, v.left).every((x) => [name, v.name].every((n) => partsNeededBy(n, valueFor(v, x.tag), cases, x).length === 0));
    return isEnough ? [] : [undefined];
  }
  return partsOf(v).flatMap((part) => partsNeededBy(name, part, cases, c));
};

/**
 * What `stmts` need of variable `name`, a value of one of `cases`, that matching it again doesn't give them: the fields they read where its case isn't
 * known, or where they found a case that has no such field, by {@link partName}; and undefined where they need the case itself. `c` is the case it is
 * known to be.
 */
export const partsNeeded = (name: string, stmts: readonly Stmt[], cases: readonly Case[], c?: Case): readonly (string | undefined)[] =>
  stmts.flatMap((s) => {
    if (s.s === "branch" && s.on === name) return casesHere(cases, c, s.left).flatMap((x) => partsNeeded(name, armOf(s, x.tag), cases, x));
    const inside = s.s === "branch" && isInside(name, s.on) && !c?.holds ? [undefined] : [];
    return [...inside, ...ownValues(s).flatMap((v) => partsNeededBy(name, v, cases, c)), ...sidesOf(s).flatMap((side) => partsNeeded(name, side, cases, c))];
  });
