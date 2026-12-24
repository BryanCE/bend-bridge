/**
 * The type of each value in block form, and what a type has: its cases, and their fields.
 *
 * @module
 */
import { type Case, casesOf, casesOfType } from "../cases.ts";
import { optionalOf } from "../host-ir.ts";
import { BOOL, type Decl, declOf, INT, type K, NAT } from "../ir.ts";
import { type Op, OPS } from "../ops.ts";
import { oncePer } from "../remember.ts";
import type { Binder, Exp, Name } from "./block.ts";
import type { Types } from "./pass.ts";

/**
 * What the names at one point are, for {@link typeOfExp}. A name is bound once in its function and its type never changes, so one scope does for a whole
 * walk of the function: add the binders on the way in with {@link bindIn}, and take none out.
 */
export type Scope = { readonly types: Types; readonly names: Map<Name, Binder> };

export const bindIn = (scope: Scope, binders: readonly Binder[]): void => {
  for (const binder of binders) scope.names.set(binder.name, binder);
};

export const scopeOf = (types: Types, binders: readonly Binder[] = []): Scope => {
  const scope: Scope = { types, names: new Map() };
  bindIn(scope, binders);
  return scope;
};

/** Whether `a` and `b` are the same type. How a host spells one makes no difference: its absent value, a list it may not change, or a map as a record. */
export const sameType = (a: K, b: K): boolean => {
  if (a === b) return true;
  switch (a.k) {
    case "bool":
    case "string":
    case "date": return a.k === b.k;
    case "num": return b.k === "num" && a.bend === b.bend;
    case "array": return b.k === "array" && sameType(a.item, b.item);
    case "maybe": return b.k === "maybe" && sameType(a.inner, b.inner);
    case "map": return b.k === "map" && sameType(a.value, b.value);
    case "ref": return b.k === "ref" && a.name === b.name;
  }
};

/** `k` as a message names it. */
export const typeText = (k: K): string => {
  switch (k.k) {
    case "bool":
    case "string":
    case "date": return k.k;
    case "num": return k.bend;
    case "array": return `list of ${typeText(k.item)}`;
    case "maybe": return `optional ${typeText(k.inner)}`;
    case "map": return `map of ${typeText(k.value)}`;
    case "ref": return k.name;
  }
};

type CasesByTag = ReadonlyMap<string | undefined, Case>;

const byTag = (cases: readonly Case[]): CasesByTag => new Map(cases.map((c) => [c.tag, c]));

const declaredCases = oncePer((decl: Decl): CasesByTag => byTag(casesOf(decl)));

/** The cases of type `k` by tag, in declared order. A record and a tuple have one, with no tag. */
export const casesIn = (k: K, { decls }: Types): CasesByTag => {
  const decl = declOf(k, decls);
  return decl ? declaredCases(decl) : byTag(casesOfType(k, decls));
};

const OPS_BY_NAME: ReadonlyMap<string, Op> = new Map(Object.entries(OPS));

/** Operation `op`; undefined for a name that is none, as a program read from a file may have. */
export const opOf = (op: string): Op | undefined => OPS_BY_NAME.get(op);

/** The cases `e` can be, where that is known to be fewer than all. */
const casesKnown = (e: Exp, scope: Scope): readonly string[] | undefined => (e.e === "name" ? scope.names.get(e.name)?.cases : e.e === "make" && e.tag !== undefined ? [e.tag] : undefined);

/** The type of part `field` in each case that a value of the declared type `k` can be, all of them or only those in `known`; undefined for a case without it. Any other type has no parts. */
export const partInCases = (k: K, field: string, known: readonly string[] | undefined, types: Types): readonly (K | undefined)[] =>
  (declOf(k, types.decls) ? [...casesIn(k, types).values()] : []).filter(({ tag }) => !known || tag === undefined || known.includes(tag)).map(({ fields }) => fields.find((f) => f.ts === field)?.type);

/** The type of part `field` of `of`, a value of type `k`; undefined unless every case `of` can be has it, of one type. */
const partType = (of: Exp, k: K, field: string, scope: Scope): K | undefined => {
  const found = partInCases(k, field, casesKnown(of, scope), scope.types);
  const [first] = found;
  return first && found.every((type) => type && sameType(type, first)) ? first : undefined;
};

/** The one value inside `e` that the type of `e` is worked out from; undefined where `e` says it itself. */
export const typedBy = (e: Exp): Exp | undefined => {
  switch (e.e) {
    case "field": return e.of;
    case "reverse":
    case "flat":
    case "item":
    case "slice": return e.list;
    case "lookup": return e.map;
    case "name":
    case "lit":
    case "op":
    case "call":
    case "make":
    case "none":
    case "some":
    case "do":
    case "list":
    case "join":
    case "over":
    case "count":
    case "sort":
    case "series":
    case "entries":
    case "listing": return undefined;
  }
};

const overType = (e: Extract<Exp, { e: "over" }>): K => {
  switch (e.how) {
    case "some":
    case "every": return BOOL;
    case "filter": return { k: "array", item: e.item.type };
    case "find": return optionalOf(e.item.type);
    case "findIndex": return INT;
    case "map": return { k: "array", item: e.to };
  }
};

/** The type of `e`, given the type `inner` of the value {@link typedBy} says. It looks no deeper than `e`, so a walk that goes from the inside out does the work once for each value. Undefined where `e` has none: it reads a name or a part that isn't there. */
export const typeFrom = (e: Exp, inner: K | undefined, scope: Scope): K | undefined => {
  switch (e.e) {
    case "name": return scope.names.get(e.name)?.type;
    case "lit":
    case "make":
    case "none":
    case "some":
    case "do":
    case "entries": return e.type;
    case "op": return opOf(e.op)?.ret;
    case "call": return scope.types.fns.get(e.fn)?.ret;
    case "field": return inner && partType(e.of, inner, e.field, scope);
    case "list":
    case "join":
    case "listing": return { k: "array", item: e.item };
    case "over": return overType(e);
    case "count": return NAT;
    case "sort": return { k: "array", item: e.first.type };
    case "series": return { k: "array", item: e.to };
    case "reverse":
    case "slice": return inner?.k === "array" ? inner : undefined;
    case "flat": return inner?.k === "array" && inner.item.k === "array" ? inner.item : undefined;
    case "item": return inner?.k === "array" ? optionalOf(inner.item) : undefined;
    case "lookup": return inner?.k === "map" ? optionalOf(inner.value) : undefined;
  }
};

/** The type of `e`. Only the values it reads a part of are looked into, whatever its size. */
export const typeOfExp = (e: Exp, scope: Scope): K | undefined => {
  const from = typedBy(e);
  return typeFrom(e, from && typeOfExp(from, scope), scope);
};
