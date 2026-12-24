/**
 * How far a value reaches: its range where it is a number, and whatever inside it goes past its type.
 *
 * @module
 */
import { casesOfType } from "../cases.ts";
import { type Decl, type K, NAT_MAX, type NumKind, U32_MAX } from "../ir.ts";
import { isInside, exactly, hull, meet, type Range, widest } from "./intervals.ts";

/** Fields, tuple elements, and the items of lists and values of maps, that can hold more than their type does, as `Type.field`, `Type.0` and `Nat[]`, with all each can reach (its type's own range included). */
export type PastType = ReadonlyMap<string, Range>;

/** How far a value reaches: its range when it is a number, and the fields and items anywhere inside it that go past their type. */
export type Reach = { readonly range: Range | undefined; readonly over: PastType };

export const NOTHING_OVER: PastType = new Map();

export const UNKNOWN: Reach = { range: undefined, over: NOTHING_OVER };

export const bothOver = (a: PastType, b: PastType): PastType => {
  const all = new Map(a);
  for (const [field, range] of b) all.set(field, hull(range, all.get(field) ?? range));
  return all;
};

export const either = (a: Reach, b: Reach): Reach => ({ range: a.range && b.range ? hull(a.range, b.range) : (a.range ?? b.range), over: bothOver(a.over, b.over) });

/** What a number of each type holds, for the types that are whole numbers. */
const HELD: Readonly<Partial<Record<NumKind, Range>>> = {
  Nat: { lo: 0n, hi: BigInt(NAT_MAX) },
  U32: { lo: 0n, hi: BigInt(U32_MAX) },
  Int: { lo: -BigInt(NAT_MAX), hi: BigInt(NAT_MAX) },
};

/** How many items a list, or UTF-16 units a string, can have: a JavaScript array holds no more, and a string fewer. */
export const COUNT: Range = { lo: 0n, hi: 2n ** 32n - 1n };

/** Where in a list an item is. */
export const PLACE: Range = { lo: 0n, hi: COUNT.hi - 1n };

/** Where in a list something is found: -1 is nowhere. */
export const POSITION: Range = { lo: -1n, hi: COUNT.hi };

export type Decls = ReadonlyMap<string, Decl>;

/** The number type a value of type `k` has where it is a number: its own, or that of a value a case of `k` holds with nothing around it, as an optional's inner value or an `either`'s number. Undefined for a type that has none. */
export const numberIn = (k: K, decls: Decls): NumKind | undefined => {
  if (k.k === "num") return k.bend;
  const [number] = casesOfType(k, decls).flatMap((c) => (c.holds ? (numberIn(c.holds, decls) ?? []) : []));
  return number;
};

/** What a value of type `k` holds, where it is a number; undefined for a type that has no whole number. */
export const rangeOf = (k: K, decls: Decls): Range | undefined => {
  const number = numberIn(k, decls);
  return number && HELD[number];
};

/** Any value of type `k`. */
export const ofType = (k: K, decls: Decls): Reach => ({ range: rangeOf(k, decls), over: NOTHING_OVER });

/** The place in {@link PastType} of a list's items, or a map's values, of type `k`; undefined when they aren't whole numbers. */
export const itemsOf = (k: K, decls: Decls): string | undefined => (rangeOf(k, decls) ? `${numberIn(k, decls)}[]` : undefined);

/** How far an item of type `k` of a list, or a value of a map, reaching `list` reaches. */
export const itemReach = (list: Reach, k: K, decls: Decls): Reach => {
  const own = rangeOf(k, decls);
  return { range: own && (list.over.get(itemsOf(k, decls) ?? "") ?? own), over: list.over };
};

/** Where `held` can go past a type holding `own`: all it reaches with the type's own range, at `place`; else nothing. */
export const pastType = (place: string, own: Range | undefined, held: Range | undefined): PastType => (own && held && !isInside(held, own) ? new Map([[place, hull(own, exactly(held))]]) : NOTHING_OVER);

/** How far a list of `k`, or a map with values of `k`, reaches whose items reach `items`. */
export const listReach = (k: K, items: Reach, decls: Decls): Reach => {
  const place = itemsOf(k, decls);
  return { range: undefined, over: place === undefined ? items.over : bothOver(items.over, pastType(place, rangeOf(k, decls), items.range)) };
};

/** `was`, raised to the {@link widest} it could be wherever `now` goes past it; `was` itself when `now` stays inside. So raising ends. */
export const raised = (was: Reach, now: Reach): Reach => {
  const past = [...now.over].filter(([field, range]) => {
    const before = was.over.get(field);
    return !before || !isInside(range, before);
  });
  const outside = was.range && now.range && !isInside(exactly(now.range), was.range) ? hull(was.range, now.range) : undefined;
  if (!past.length && !outside) return was;
  return { range: outside ? widest(outside) : was.range, over: bothOver(was.over, new Map(past.map(([field, range]) => [field, widest(range)]))) };
};

/** `reach`, a number's kept inside `cap` where there is one. */
export const capped = (reach: Reach, cap: Range | undefined): Reach => (reach.range && cap ? { ...reach, range: meet(reach.range, cap) ?? reach.range } : reach);
