/**
 * The inputs a law or a function is run on: values of its parameter types (bend-bridge's type IR), seeded so a failure replays.
 *
 * Parameters that can be only a few values together are run on every one of them. Else every combination of their top-level cases comes
 * first, then every case of every part of them, then random rows. The numbers and strings written in the code that is run
 * decide where it changes its answer, so those, and the numbers beside them, are among the cases and are drawn often. A value drawn once
 * in a row is drawn again in that row, so two keys or amounts are often equal. The names every object inherits are drawn as strings and
 * as the keys of maps, since JavaScript finds those in an object that has no such key of its own. No row comes twice.
 *
 * @module
 */
import type { Decl, HostFn, K } from "@bend-bridge/core";
import { textOf } from "./equality.ts";
import { NAT_MAX, U32_MAX } from "./index.ts";

/** A source of numbers in [0, 1), seeded: the same seed gives the same cases. */
type Random = () => number;

/** mulberry32: small, fast, and good enough to spread test cases. */
const seeded = (seed: number): Random => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Text with ASCII, accents, CJK and an astral character, every one well formed. */
const ALPHABET = ["a", "b", "z", "A", "0", " ", "-", "é", "ß", "中", "😀"];

/** Names that every object inherits something at. Assigning to `__proto__` adds no key, so that one has cases of its own. */
const PROTO = "__proto__";
const INHERITED = ["toString", "constructor", "hasOwnProperty"] as const;

/** How deep a generated value nests before recursive types are made to end. */
const DEPTH = 5;

/** How deep inside a parameter each case of each part has a row of its own. */
const PART_DEPTH = 3;

/** The longest string and list made to have a length that is written in the code, and the longest string that is drawn again as part of another. */
const LONGEST = { text: 300, list: 24, part: 32 } as const;

/** How many draws in a row that give no new row end the drawing: the values of some types, a list of booleans say, are few in practice. */
const MOST_DRY = 500;

/** The largest finite single-precision number. */
const F32_MAX = (2 - 2 ** -23) * 2 ** 127;

/** The latest time drawn: the year 3000. */
const DATE_MAX = 32_503_680_000_000;

type NumKind = Extract<K, { k: "num" }>["bend"];

/** The largest number of each kind. An Int goes as far below zero. */
const LARGEST: Record<NumKind, number> = { Nat: NAT_MAX, U32: U32_MAX, Int: NAT_MAX, F32: F32_MAX };

/** The largest whole number drawn for a parameter that bounds a loop, so a run of the function ends soon. */
export const LOOP_BOUND_MAX = 64;

/** A parameter to draw values for. `boundsLoop`: it can decide how many rounds a loop runs (core's `loopBounds`), so every whole number in it is at most {@link LOOP_BOUND_MAX}. */
export type Drawn = { readonly k: K; readonly boundsLoop: boolean };

/** `params` as parameters to draw, where `bounding` names those that bound a loop. */
export const drawnParams = (params: HostFn["params"], bounding: ReadonlySet<string> | undefined): readonly Drawn[] => params.map(({ name, k }) => ({ k, boundsLoop: bounding?.has(name) ?? false }));

/** What one row is drawn from: the random numbers, and the numbers and strings the row has so far. */
type Draw = { readonly next: Random; readonly numbers: number[]; readonly texts: string[] };
const drawing = (next: Random): Draw => ({ next, numbers: [], texts: [] });

type Make = (d: Draw) => unknown;

/** One top-level case of a type: how to make a value of it, and whether a value is one. */
type Shape = { readonly make: Make; readonly holds: (v: unknown) => boolean };
const exactly = (x: unknown): Shape => ({ make: () => x, holds: (v) => Object.is(v, x) });
/** A type with no cases to tell apart: any value of it. */
const whatever = (make: Make): Shape => ({ make, holds: () => true });
const tagOf = (v: unknown, tagKey: string): unknown => (typeof v === "object" && v !== null ? Reflect.get(v, tagKey) : undefined);

type Fields = Extract<Decl, { kind: "record" }>["fields"];
type UnionCase = Extract<Decl, { kind: "union" }>["cases"][number];

/** `x` and a copy of it, so what writes to one leaves the other alone. */
const twice = (x: unknown): unknown[] => [x, structuredClone(x)];

/** `x`, kept in `drawn` for the rest of the row to be drawn from. */
const noted = <T>(drawn: T[], x: T): T => {
  drawn.push(x);
  return x;
};

const pick = <T>({ next }: Draw, xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!;

/** Values of the type IR, made and made smaller. */
type Generator = ReturnType<typeof generator>;

/**
 * Generates values of type IR `k` over `decls`, and smaller values of the same type for shrinking. `size` bounds lists and nesting, so recursive types end.
 * `boundsLoop` is {@link Drawn}'s. `literals` are the numbers and strings written in the code the values are for.
 */
export function generator(decls: ReadonlyMap<string, Decl>, boundsLoop: boolean, literals: Iterable<string | number> = []) {
  const written = [...literals];
  const texts = written.filter((x) => typeof x === "string");
  /** Each whole number written in the code and the two beside it. */
  const near = [...new Set(written.flatMap((x) => (typeof x === "number" && Number.isInteger(x) ? [x - 1, x, x + 1] : [])))];
  const lengthsTo = (longest: number): readonly number[] => near.filter((n) => n >= 0 && n <= longest);
  const lengths = { text: lengthsTo(LONGEST.text), list: lengthsTo(LONGEST.list) };

  const largest = (bend: NumKind): number => (boundsLoop && bend !== "F32" ? LOOP_BOUND_MAX : LARGEST[bend]);
  const lowest = (bend: NumKind): number => (bend === "Int" || bend === "F32" ? -largest(bend) : 0);
  const fits = (bend: NumKind) => (n: number): boolean => n >= lowest(bend) && n <= largest(bend);
  const nearOf: Record<NumKind, readonly number[]> = { Nat: near.filter(fits("Nat")), U32: near.filter(fits("U32")), Int: near.filter(fits("Int")), F32: near.filter(fits("F32")) };
  /** The numbers a kind is always tried with: zero, one and its largest, and for Int the negatives too. */
  const edges = (bend: NumKind): readonly number[] => [0, 1, largest(bend), ...(bend === "Int" ? [-1, -largest(bend)] : [])];

  const whole = (d: Draw, max: number): number => {
    const roll = d.next();
    if (roll < 0.25) return pick(d, [0, 1, 2]);
    if (roll < 0.6) return Math.floor(d.next() * 100);
    if (roll < 0.9) return Math.floor(d.next() * 1_000_000);
    return roll < 0.95 ? max : Math.floor(d.next() * max);
  };
  const anyNum = (bend: NumKind, d: Draw): number => {
    if (bend === "F32") return Math.fround((d.next() - 0.5) * 1000);
    const size = boundsLoop ? Math.floor(d.next() * (LOOP_BOUND_MAX + 1)) : whole(d, largest(bend));
    return bend === "Int" && d.next() < 0.5 ? -size || 0 : size;
  };
  const num = (bend: NumKind, d: Draw): number => {
    const roll = d.next();
    const before = roll < 0.35 ? d.numbers.filter(fits(bend)) : [];
    return noted(d.numbers, before.length ? pick(d, before) : roll < 0.6 && nearOf[bend].length ? pick(d, nearOf[bend]) : anyNum(bend, d));
  };

  /** A string of up to `size` parts, and at most five: characters, and strings of the code and the row. */
  const joined = (d: Draw, size: number): string => {
    const parts = [...texts, ...d.texts.filter((x) => x.length <= LONGEST.part)];
    return Array.from({ length: Math.floor(d.next() * Math.min(size, 6)) }, () => pick(d, parts.length && d.next() < 0.25 ? parts : ALPHABET)).join("");
  };
  const text = (d: Draw, size: number): string => {
    const roll = d.next();
    const from = roll < 0.35 ? d.texts : roll < 0.45 ? texts : roll < 0.48 ? [PROTO, ...INHERITED] : [];
    return noted(d.texts, from.length ? pick(d, from) : roll > 0.95 && lengths.text.length ? "a".repeat(pick(d, lengths.text)) : joined(d, size));
  };

  const listOf = (length: number, item: K, d: Draw, size: number): unknown[] => Array.from({ length }, () => gen(item, d, size - 1));
  const mapOf = (entries: readonly (readonly [string, unknown])[], k: Extract<K, { k: "map" }>): unknown => (k.style === "map" ? new Map(entries) : Object.fromEntries(entries));
  const absent = (k: Extract<K, { k: "maybe" }>): null | undefined => (k.style === "undefined" ? undefined : null);

  const gen = (k: K, d: Draw, size: number): unknown => {
    switch (k.k) {
      case "bool": return d.next() < 0.5;
      case "string": return text(d, size);
      case "date": return new Date(whole(d, DATE_MAX));
      case "num": return num(k.bend, d);
      case "array": {
        // Only near the top, so that lists of long lists stay few.
        const long = size >= DEPTH - 1 && lengths.list.length > 0 && d.next() < 0.08;
        return listOf(long ? pick(d, lengths.list) : Math.floor(d.next() * Math.min(size, 4)), k.item, d, size);
      }
      case "maybe": return d.next() < 0.3 ? absent(k) : gen(k.inner, d, size - 1);
      case "map": {
        // Half the keys are strings the row had before the map, so that a key it is read at is often there.
        const before = [...d.texts];
        const key = (): string => (before.length && d.next() < 0.5 ? pick(d, before) : text(d, 4));
        return mapOf(Array.from({ length: Math.floor(d.next() * Math.min(size, 3)) }, () => [key(), gen(k.value, d, size - 1)] as const), k);
      }
      case "ref": return genDecl(k.name, d, size);
    }
  };
  /** A value of each of `fields`, by `make` where it gives one. */
  const fieldsBy = (fields: Fields, make: (f: Fields[number]) => unknown): Record<string, unknown> =>
    Object.fromEntries(fields.flatMap((f): [string, unknown][] => {
      const v = make(f);
      return f.optional && v === undefined ? [] : [[f.ts, v]];
    }));
  const declOf = (name: string): Decl => {
    const d = decls.get(name);
    if (!d) throw new Error(`bend-bridge check: no type ${name}`);
    return d;
  };
  const genCase = (tagKey: string, c: UnionCase, d: Draw, size: number): unknown => ({ [tagKey]: c.tag, ...fieldsBy(c.fields, (f) => gen(f.type, d, size - 1)) });
  const genDecl = (name: string, d: Draw, size: number): unknown => {
    const decl = declOf(name);
    switch (decl.kind) {
      case "enum": return pick(d, decl.values).value;
      case "record": return fieldsBy(decl.fields, (f) => gen(f.type, d, size - 1));
      case "tuple": return decl.items.map((k) => gen(k, d, size - 1));
      case "either": return gen(pick(d, decl.cases).type, d, size);
      case "union": {
        // Past the size bound, prefer a case with no fields of its own type, so recursion ends.
        const c = size > 0 ? pick(d, decl.cases) : (decl.cases.find((x) => x.fields.every((f) => f.type.k !== "ref" || f.type.name !== name)) ?? pick(d, decl.cases));
        return genCase(decl.tagKey, c, d, size);
      }
    }
  };

  const splitDecl = (name: string): readonly Shape[] => {
    const decl = declOf(name);
    switch (decl.kind) {
      case "enum": return decl.values.map((x) => exactly(x.value));
      case "union": return decl.cases.map((c) => ({ make: (d) => genCase(decl.tagKey, c, d, DEPTH), holds: (v) => tagOf(v, decl.tagKey) === c.tag }));
      case "either": return decl.cases.map((c) => ({ make: (d) => gen(c.type, d, DEPTH), holds: (v) => typeof v === c.is }));
      case "record":
      case "tuple": return [whatever((d) => genDecl(name, d, DEPTH))];
    }
  };
  const splitKind = (k: K): readonly Shape[] => {
    switch (k.k) {
      case "bool": return [exactly(false), exactly(true)];
      case "num": return edges(k.bend).map(exactly);
      case "maybe": return [
        { make: () => absent(k), holds: (v) => v === null || v === undefined },
        { make: (d) => gen(k.inner, d, DEPTH - 1), holds: (v) => v !== null && v !== undefined },
      ];
      case "ref": return splitDecl(k.name);
      case "string":
      case "date":
      case "array":
      case "map": return [whatever((d) => gen(k, d, DEPTH))];
    }
  };
  const splits = new Map<K, readonly Shape[]>();
  /** The top-level cases of `k`: each case of a union or value of an enum, false and true, missing and present, a number's bounds. */
  const split = (k: K): readonly Shape[] => {
    const shapes = splits.get(k) ?? splitKind(k);
    splits.set(k, shapes);
    return shapes;
  };

  /** Values with each case of one of `fields` in turn, the others random. */
  const partsOfFields = (fields: Fields, depth: number): readonly ((d: Draw) => Record<string, unknown>)[] =>
    fields.flatMap((one) => partCases(one.type, depth - 1).map((make) => (d: Draw) => fieldsBy(fields, (f) => (f === one ? make(d) : gen(f.type, d, DEPTH - 1)))));
  const partsOfDecl = (name: string, depth: number): readonly Make[] => {
    const decl = declOf(name);
    switch (decl.kind) {
      case "enum": return splitDecl(name).map((s) => s.make);
      case "record": return partsOfFields(decl.fields, depth);
      case "union": return decl.cases.flatMap((c): readonly Make[] => (c.fields.length ? partsOfFields(c.fields, depth).map((make) => (d) => ({ [decl.tagKey]: c.tag, ...make(d) })) : [() => ({ [decl.tagKey]: c.tag })]));
      case "tuple": return decl.items.flatMap((one, i) => partCases(one, depth - 1).map((make): Make => (d) => decl.items.map((k, j) => (i === j ? make(d) : gen(k, d, DEPTH - 1)))));
      case "either": return decl.cases.flatMap((c) => partCases(c.type, depth));
    }
  };
  /** A map with each of `keys`. */
  const mapWith = (keys: readonly string[], k: Extract<K, { k: "map" }>): Make => (d) => mapOf(keys.map((key) => [noted(d.texts, key), gen(k.value, d, DEPTH - 1)]), k);
  /** Every case of `k` and of its parts, down to `depth`: empty, one and many items, two equal ones, each number and string the code is written with, the numbers beside it, and names every object inherits. */
  const partCases = (k: K, depth: number): readonly Make[] => {
    if (depth <= 0) return [(d) => gen(k, d, DEPTH - 1)];
    switch (k.k) {
      case "bool": return split(k).map((s) => s.make);
      case "num": return [...new Set([...edges(k.bend), ...nearOf[k.bend]])].map((n): Make => (d) => noted(d.numbers, n));
      case "string": return [...[...new Set(["", ...texts, ...lengths.text.map((n) => "a".repeat(n)), PROTO])].map((x): Make => (d) => noted(d.texts, x)), (d) => noted(d.texts, pick(d, INHERITED))];
      case "date": return [0, ...near.filter((n) => n > 0 && n <= DATE_MAX)].map((t) => () => new Date(t));
      case "maybe": return [() => absent(k), ...partCases(k.inner, depth)];
      case "array": return [...[...new Set([0, 2, 3, ...lengths.list])].map((n): Make => (d) => listOf(n, k.item, d, DEPTH)), (d) => twice(gen(k.item, d, DEPTH - 1)), ...partCases(k.item, depth - 1).map((make): Make => (d) => [make(d)])];
      case "map": return [...[[], ["a", "b", "z"], [PROTO], [PROTO, ...INHERITED], ...(texts.length ? [texts] : [])].map((keys) => mapWith(keys, k)), ...partCases(k.value, depth - 1).map((make): Make => (d) => mapOf([[text(d, 4), make(d)]], k))];
      case "ref": return partsOfDecl(k.name, depth);
    }
  };

  /** How many values `k` has: `Infinity` where that is too many to run. `inside` are the types this one is part of. */
  const countOf = (k: K, inside: readonly string[] = []): number => {
    switch (k.k) {
      case "bool": return 2;
      case "num": return boundsLoop && k.bend !== "F32" ? largest(k.bend) - lowest(k.bend) + 1 : Infinity;
      case "maybe": return 1 + countOf(k.inner, inside);
      case "string":
      case "date":
      case "array":
      case "map": return Infinity;
      case "ref": {
        if (inside.includes(k.name)) return Infinity;
        const decl = declOf(k.name);
        const product = (ks: readonly K[]): number => combinationCount(ks.map((x) => countOf(x, [...inside, k.name])));
        switch (decl.kind) {
          case "enum": return decl.values.length;
          case "record": return product(decl.fields.map((f) => f.type));
          case "tuple": return product(decl.items);
          case "union": return decl.cases.reduce((sum, c) => sum + product(c.fields.map((f) => f.type)), 0);
          case "either": return decl.cases.reduce((sum, c) => sum + countOf(c.type, inside), 0);
        }
      }
    }
  };
  /** The value number `n` of `k`, which has {@link countOf} of them, each made anew. */
  const nth = (k: K, n: number): unknown => {
    switch (k.k) {
      case "bool": return n === 1;
      case "num": return n + lowest(k.bend);
      case "maybe": return n === 0 ? absent(k) : nth(k.inner, n - 1);
      case "ref": {
        const decl = declOf(k.name);
        switch (decl.kind) {
          case "enum": return decl.values[n]?.value;
          case "record": return nthFields(decl.fields, n);
          case "tuple": return nthOf(decl.items, n);
          case "union": {
            const { one, left } = nthAmong(decl.cases, (c) => combinationCount(c.fields.map((f) => countOf(f.type))), n);
            return { [decl.tagKey]: one.tag, ...nthFields(one.fields, left) };
          }
          case "either": {
            const { one, left } = nthAmong(decl.cases, (c) => countOf(c.type), n);
            return nth(one.type, left);
          }
        }
      }
      case "string":
      case "date":
      case "array":
      case "map": throw new Error(`bend-bridge check: a ${k.k} has no last value`);
    }
  };
  /** Which of `options`, each with as many values as `count` says, has value number `n` of them all, and which of its own that is. */
  const nthAmong = <T>(options: readonly T[], count: (option: T) => number, n: number): { readonly one: T; readonly left: number } => {
    let left = n;
    for (const one of options) {
      const own = count(one);
      if (left < own) return { one, left };
      left -= own;
    }
    throw new Error(`bend-bridge check: there is no value number ${n}`);
  };
  /** Combination number `n` of a value of each of `ks`: the last changes fastest. */
  const nthOf = (ks: readonly K[], n: number): unknown[] => digits(ks.map((k) => countOf(k)), n).map((digit, i) => nth(ks[i]!, digit));
  const nthFields = (fields: Fields, n: number): Record<string, unknown> => {
    const values = nthOf(fields.map((f) => f.type), n);
    return fieldsBy(fields, (f) => values[fields.indexOf(f)]);
  };

  /** Values of type `k` smaller than `v`, simplest first: every one is still of type `k` (a union keeps its tag). */
  const smaller = (v: unknown, k: K): unknown[] => {
    switch (k.k) {
      case "bool": return v === true ? [false] : [];
      case "num": return typeof v === "number" ? towardZero(v) : [];
      case "date": return v instanceof Date ? towardZero(v.getTime()).map((t) => new Date(t)) : [];
      // Drop the first code point (the text stays well formed).
      case "string": return typeof v === "string" && v !== "" ? ["", v.replace(/^[\s\S]/u, "")] : [];
      case "maybe": return v === null || v === undefined ? [] : [absent(k), ...smaller(v, k.inner)];
      case "array": {
        if (!Array.isArray(v)) return [];
        const items: readonly unknown[] = v;
        return items.length === 0 ? [] : [[], items.slice(1), items.slice(0, -1), ...items.flatMap((x, i) => smaller(x, k.item).map((s) => items.map((y, j) => (i === j ? s : y))))];
      }
      case "map": {
        const entries: [string, unknown][] = v instanceof Map ? [...v.entries()].map(([key, x]): [string, unknown] => [String(key), x]) : typeof v === "object" && v !== null ? Object.entries(v) : [];
        return entries.length === 0 ? [] : [mapOf([], k), ...entries.map((_, i) => mapOf(entries.filter((__, j) => j !== i), k)), ...entries.flatMap(([key, x], i) => smaller(x, k.value).map((s) => mapOf(entries.with(i, [key, s]), k)))];
      }
      case "ref": return smallerDecl(v, k.name);
    }
  };
  const smallerFields = (v: unknown, fields: readonly { readonly ts: string; readonly type: K }[]): unknown[] => {
    if (typeof v !== "object" || v === null) return [];
    const own: Record<string, unknown> = { ...v };
    return fields.flatMap((f) => (Object.hasOwn(own, f.ts) ? smaller(own[f.ts], f.type).map((s) => ({ ...own, [f.ts]: s })) : []));
  };
  const smallerDecl = (v: unknown, name: string): unknown[] => {
    const d = decls.get(name);
    if (!d) return [];
    switch (d.kind) {
      case "enum": return d.values[0] && v !== d.values[0].value ? [d.values[0].value] : [];
      case "record": return smallerFields(v, d.fields);
      case "tuple": {
        if (!Array.isArray(v)) return [];
        const items: readonly unknown[] = v;
        return d.items.flatMap((k, i) => smaller(items[i], k).map((s) => d.items.map((_, j) => (i === j ? s : items[j]))));
      }
      case "union": {
        const tag = tagOf(v, d.tagKey);
        const c = d.cases.find((x) => x.tag === tag);
        return c ? smallerFields(v, c.fields) : [];
      }
      case "either": {
        const c = d.cases.find((x) => x.is === typeof v);
        return c ? smaller(v, c.type) : [];
      }
    }
  };
  return {
    value: (k: K, r: Random): unknown => gen(k, drawing(r), DEPTH),
    /** One value for each top-level case of `k`; a type with none gets one random value. */
    shapes: (k: K, r: Random): unknown[] => split(k).map((s) => s.make(drawing(r))),
    /** Which of `shapes(k)` the value `v` is, or -1 when it is none of them (a number off its bounds). */
    shapeOf: (v: unknown, k: K): number => split(k).findIndex((s) => s.holds(v)),
    /** How many of `shapes(k)` there are. */
    shapeCount: (k: K): number => split(k).length,
    /** What a row makes a parameter of type `k` from: any value, one of a top-level case, or one of a case of any part. */
    makers: (k: K): { readonly any: Make; readonly shapes: readonly Make[]; readonly parts: readonly Make[] } => ({ any: (d) => gen(k, d, DEPTH), shapes: split(k).map((s) => s.make), parts: partCases(k, PART_DEPTH) }),
    countOf: (k: K): number => countOf(k),
    nth,
    smaller,
  };
}

/** The generator of each parameter's values, for code written with `literals`. */
export const generatorsOver = (decls: ReadonlyMap<string, Decl>, literals: Iterable<string | number>): ((p: Drawn) => Generator) => {
  const written = [...literals];
  const any = generator(decls, false, written);
  const bounding = generator(decls, true, written);
  return (p) => (p.boundsLoop ? bounding : any);
};

/** How many ways there are to take one of each count. */
export const combinationCount = (counts: readonly number[]): number => counts.reduce((product, n) => product * n, 1);

/** Way number `n` to take one index below each count: the last changes fastest. */
const digits = (counts: readonly number[], n: number): readonly number[] => {
  let left = n;
  return counts.toReversed().map((count) => {
    const digit = left % count;
    left = Math.floor(left / count);
    return digit;
  }).toReversed();
};

const upTo = (n: number): readonly number[] => Array.from({ length: n }, (_, i) => i);

/** Rows that pair each index of one parameter with each of every other, at most `most` of them: each index of each parameter has one row first, and `any` picks what is left open. */
const pairings = (counts: readonly number[], most: number, any: (count: number) => number): readonly (readonly number[])[] => {
  const met = new Set<string>();
  const rows: (readonly number[])[] = [];
  const add = (fixed: ReadonlyMap<number, number>): void => {
    const row = counts.map((count, j) => fixed.get(j) ?? any(count));
    for (const [i, x] of row.entries()) for (const [j, y] of row.entries()) if (i < j) met.add(`${i} ${x} ${j} ${y}`);
    rows.push(row);
  };
  for (const [i, count] of counts.entries()) for (const x of upTo(count)) add(new Map([[i, x]]));
  for (const [i, count] of counts.entries())
    for (const [j, other] of counts.entries())
      if (i < j) for (const x of upTo(count)) for (const y of upTo(other)) if (rows.length < most && !met.has(`${i} ${x} ${j} ${y}`)) add(new Map([[i, x], [j, y]]));
  return rows;
};

/** How many values each of `params` has. */
const sizesOf = (genOf: ReturnType<typeof generatorsOver>, params: readonly Drawn[]): readonly number[] => params.map((p) => genOf(p).countOf(p.k));

/** Whether `params` have so few values together that {@link caseRows} gives every one of them, whatever its seed. */
export const areFew = (decls: ReadonlyMap<string, Decl>, params: readonly Drawn[], runs: number): boolean => combinationCount(sizesOf(generatorsOver(decls, []), params)) <= runs;

/**
 * The argument rows for `params`, `runs` in total, each once. Where the parameters have no more values than that, the rows are all of those. Else: every combination of
 * their top-level cases, or where those outnumber `runs`, each case of each parameter, even past `runs`, and then as many pairs of two parameters' cases as fit in three quarters of them;
 * then each case of each part of a parameter, in half of what is left, each as often as fits, up to eight times; then random rows until there are `runs`. They stop short of that only for a type that has values without end and where {@link MOST_DRY} draws in a row give nothing new.
 * The same seed gives the same rows. `literals` are those of the code the rows are for.
 */
export function caseRows(decls: ReadonlyMap<string, Decl>, params: readonly Drawn[], seed: number, runs: number, literals: Iterable<string | number>): readonly unknown[][] {
  const genOf = generatorsOver(decls, literals);
  const sizes = sizesOf(genOf, params);
  const all = combinationCount(sizes);
  const rowNumber = (n: number): unknown[] => digits(sizes, n).map((digit, i) => genOf(params[i]!).nth(params[i]!.k, digit));
  if (all <= runs) return upTo(all).map(rowNumber);

  const next = seeded(seed);
  const makers = params.map((p) => genOf(p).makers(p.k));
  const rows = new Map<string, unknown[]>();
  /** Whether `row` is new: it is kept then. */
  const keep = (row: unknown[]): boolean => {
    const text = row.map(textOf).join(", ");
    if (rows.has(text)) return false;
    rows.set(text, row);
    return true;
  };
  /** Whether a new row came of what `fixed` makes for a parameter, where it does, and any value where not. What `fixed` makes comes first, so the others can be equal to it. */
  const add = (fixed: (place: number) => Make | undefined): boolean => {
    const d = drawing(next);
    const given = makers.map((_, j) => fixed(j)).map((make) => make && { value: make(d) });
    return keep(makers.map(({ any }, j) => (given[j] ?? { value: any(d) }).value));
  };

  const counts = makers.map(({ shapes }) => shapes.length);
  const shapeRows = combinationCount(counts) <= runs ? upTo(combinationCount(counts)).map((n) => digits(counts, n)) : pairings(counts, (runs * 3) / 4, (count) => Math.floor(next() * count));
  for (const row of shapeRows) add((j) => makers[j]?.shapes[row[j] ?? 0]);

  // In a random order, so that where not all fit, those that do are spread over the parameters.
  const parts = makers.flatMap(({ parts: own }, i) => own.map((make) => ({ i, make, order: next() }))).toSorted((a, b) => a.order - b.order);
  const spare = Math.max(0, Math.floor((runs - rows.size) / 2));
  for (const n of upTo(Math.min(spare, parts.length * 8))) {
    const part = parts[n % parts.length];
    add((j) => (j === part?.i ? part.make : undefined));
  }
  for (let dry = 0; dry < MOST_DRY && rows.size < runs;) dry = add(() => undefined) ? 0 : dry + 1;
  // Where the values have an end, taking them in order finds the rest.
  if (Number.isFinite(all)) for (let n = 0; n < all && rows.size < runs; n++) keep(rowNumber(n));
  return [...rows.values()];
}

/** Whole numbers between `n` and 0, closest to 0 first, halving the distance: a failing bound is found in log steps. */
const towardZero = (n: number): number[] => {
  const out: number[] = [];
  for (let d = n; d !== 0; d = Math.trunc(d / 2)) out.push(n - d);
  return out;
};
