/**
 * `@bend-bridge/ts/check`: the property runner `bend-ts build` starts in a child process.
 *
 * It generates values of each law's parameter types (from bend-bridge's type IR), seeded so a
 * failure replays, and runs the law against the app's original TS function. It runs each original,
 * bend-ts's reading of it (the host IR) and its translated candidate on the same inputs, so a
 * disagreement names the step that is wrong. Every combination of the parameters' top-level
 * cases runs before the random inputs. A failing case is shrunk before it is reported. An input past
 * compiled Bend's whole-number limit is compared with the reading only, and is counted on its own.
 * One where JavaScript itself rounds a whole number is counted apart too, and says nothing: a law is
 * proven for the inputs where every number stays exact.
 * Nothing here reads files or the clock: the seed and the inputs come in.
 *
 * @module
 */
import { hostFromJson, runHost, type Decl, type HostFn, type HostRun, type K } from "@bend-bridge/core";
import { isClaim, isLaw, outcomeOf, THREW } from "./laws.ts";
import { BendRuntimeError, BridgeError, NAT_MAX, U32_MAX } from "./index.ts";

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

/** How deep a generated value nests before recursive types are made to end. */
const DEPTH = 5;

/** The largest finite single-precision number. */
const F32_MAX = (2 - 2 ** -23) * 2 ** 127;

type NumKind = Extract<K, { k: "num" }>["bend"];

/** The largest number of each kind. An Int goes as far below zero. */
const LARGEST: Record<NumKind, number> = { Nat: NAT_MAX, U32: U32_MAX, Int: NAT_MAX, F32: F32_MAX };

/** The largest whole number drawn for a parameter that bounds a loop, so a run of the function ends soon. */
export const LOOP_BOUND_MAX = 64;

/** A parameter to draw values for. `boundsLoop`: it can decide how many rounds a loop runs (core's `loopBounds`), so every whole number in it is at most {@link LOOP_BOUND_MAX}. */
export type Drawn = { readonly k: K; readonly boundsLoop: boolean };

/** `params` as parameters to draw, where `bounding` names those that bound a loop. */
export const drawnParams = (params: HostFn["params"], bounding: ReadonlySet<string> | undefined): readonly Drawn[] => params.map(({ name, k }) => ({ k, boundsLoop: bounding?.has(name) ?? false }));

/** One top-level case of a type: how to make a value of it, and whether a value is one. */
type Shape = { readonly make: (r: Random) => unknown; readonly holds: (v: unknown) => boolean };
const exactly = (x: unknown): Shape => ({ make: () => x, holds: (v) => Object.is(v, x) });
/** A type with no cases to tell apart: any value of it. */
const whatever = (make: Shape["make"]): Shape => ({ make, holds: () => true });
const tagOf = (v: unknown, tagKey: string): unknown => (typeof v === "object" && v !== null ? Reflect.get(v, tagKey) : undefined);

/** Values of the type IR, made and made smaller. */
type Generator = ReturnType<typeof generator>;

/** Generates values of type IR `k` over `decls`, and smaller values of the same type for shrinking. `size` bounds lists and nesting, so recursive types end. `boundsLoop` is {@link Drawn}'s. */
export function generator(decls: ReadonlyMap<string, Decl>, boundsLoop: boolean) {
  const pick = <T>(r: Random, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const whole = (r: Random, max: number): number => {
    const roll = r();
    if (roll < 0.25) return pick(r, [0, 1, 2]);
    if (roll < 0.6) return Math.floor(r() * 100);
    if (roll < 0.9) return Math.floor(r() * 1_000_000);
    return roll < 0.95 ? max : Math.floor(r() * max);
  };
  const largest = (bend: NumKind): number => (boundsLoop && bend !== "F32" ? LOOP_BOUND_MAX : LARGEST[bend]);
  /** The numbers a kind is always tried with: zero, one and its largest, and for Int the negatives too. */
  const edges = (bend: NumKind): readonly number[] => [0, 1, largest(bend), ...(bend === "Int" ? [-1, -largest(bend)] : [])];
  const wholeOf = (bend: NumKind, r: Random): number => (boundsLoop ? Math.floor(r() * (LOOP_BOUND_MAX + 1)) : whole(r, largest(bend)));
  const num = (bend: NumKind, r: Random): number => {
    switch (bend) {
      case "Nat":
      case "U32": return wholeOf(bend, r);
      case "Int": return (r() < 0.5 ? -1 : 1) * wholeOf(bend, r) || 0;
      case "F32": return Math.fround((r() - 0.5) * 1000);
    }
  };
  const gen = (k: K, r: Random, size: number): unknown => {
    switch (k.k) {
      case "bool": return r() < 0.5;
      case "string": return Array.from({ length: Math.floor(r() * Math.min(size, 6)) }, () => pick(r, ALPHABET)).join("");
      case "date": return new Date(whole(r, 32_503_680_000_000));
      case "num": return num(k.bend, r);
      case "array": return Array.from({ length: Math.floor(r() * Math.min(size, 4)) }, () => gen(k.item, r, size - 1));
      case "maybe": return r() < 0.3 ? (k.style === "undefined" ? undefined : null) : gen(k.inner, r, size - 1);
      case "map": {
        const entries = Array.from({ length: Math.floor(r() * Math.min(size, 3)) }, () => [gen({ k: "string" }, r, 4), gen(k.value, r, size - 1)] as [string, unknown]);
        return k.style === "map" ? new Map(entries) : Object.fromEntries(entries);
      }
      case "ref": return genDecl(k.name, r, size);
    }
  };
  const genFields = (fields: readonly { readonly ts: string; readonly type: K; readonly optional?: true }[], r: Random, size: number): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      const v = gen(f.type, r, size - 1);
      if (!(f.optional && v === undefined)) out[f.ts] = v;
    }
    return out;
  };
  const declOf = (name: string): Decl => {
    const d = decls.get(name);
    if (!d) throw new Error(`bend-bridge check: no type ${name}`);
    return d;
  };
  const genCase = (tagKey: string, c: Extract<Decl, { kind: "union" }>["cases"][number], r: Random, size: number): unknown => ({ [tagKey]: c.tag, ...genFields(c.fields, r, size) });
  const genDecl = (name: string, r: Random, size: number): unknown => {
    const d = declOf(name);
    switch (d.kind) {
      case "enum": return pick(r, d.values).value;
      case "record": return genFields(d.fields, r, size);
      case "tuple": return d.items.map((k) => gen(k, r, size - 1));
      case "either": return gen(pick(r, d.cases).type, r, size);
      case "union": {
        // Past the size bound, prefer a case with no fields of its own type, so recursion ends.
        const c = size > 0 ? pick(r, d.cases) : (d.cases.find((x) => x.fields.every((f) => f.type.k !== "ref" || f.type.name !== name)) ?? pick(r, d.cases));
        return genCase(d.tagKey, c, r, size);
      }
    }
  };
  /** The top-level cases of `k`: each case of a union or value of an enum, false and true, missing and present, a number's bounds. */
  const split = (k: K): readonly Shape[] => {
    switch (k.k) {
      case "bool": return [exactly(false), exactly(true)];
      case "num": return edges(k.bend).map(exactly);
      case "maybe": return [
        { make: () => (k.style === "undefined" ? undefined : null), holds: (v) => v === null || v === undefined },
        { make: (r) => gen(k.inner, r, DEPTH - 1), holds: (v) => v !== null && v !== undefined },
      ];
      case "ref": return splitDecl(k.name);
      case "string":
      case "date":
      case "array":
      case "map": return [whatever((r) => gen(k, r, DEPTH))];
    }
  };
  const splitDecl = (name: string): readonly Shape[] => {
    const d = declOf(name);
    switch (d.kind) {
      case "enum": return d.values.map((x) => exactly(x.value));
      case "union": return d.cases.map((c) => ({ make: (r) => genCase(d.tagKey, c, r, DEPTH), holds: (v) => tagOf(v, d.tagKey) === c.tag }));
      case "either": return d.cases.map((c) => ({ make: (r) => gen(c.type, r, DEPTH), holds: (v) => typeof v === c.is }));
      case "record":
      case "tuple": return [whatever((r) => genDecl(name, r, DEPTH))];
    }
  };
  /** Values of type `k` smaller than `v`, simplest first: every one is still of type `k` (a union keeps its tag). */
  const smaller = (v: unknown, k: K): unknown[] => {
    switch (k.k) {
      case "bool": return v === true ? [false] : [];
      case "num": return typeof v === "number" ? towardZero(v) : [];
      case "date": return v instanceof Date ? towardZero(v.getTime()).map((t) => new Date(t)) : [];
      // Drop the first code point (the text stays well formed).
      case "string": return typeof v === "string" && v !== "" ? ["", v.replace(/^[\s\S]/u, "")] : [];
      case "maybe": return v === null || v === undefined ? [] : [k.style === "undefined" ? undefined : null, ...smaller(v, k.inner)];
      case "array": {
        if (!Array.isArray(v)) return [];
        const items: readonly unknown[] = v;
        return items.length === 0 ? [] : [[], items.slice(1), items.slice(0, -1), ...items.flatMap((x, i) => smaller(x, k.item).map((s) => items.map((y, j) => (i === j ? s : y))))];
      }
      case "map": {
        const entries: [string, unknown][] = v instanceof Map ? [...v.entries()].map(([key, x]): [string, unknown] => [String(key), x]) : typeof v === "object" && v !== null ? Object.entries(v) : [];
        const rebuild = (es: [string, unknown][]) => (k.style === "map" ? new Map(es) : Object.fromEntries(es));
        return entries.length === 0 ? [] : [rebuild([]), ...entries.map((_, i) => rebuild(entries.filter((__, j) => j !== i)))];
      }
      case "ref": return smallerDecl(v, k.name);
    }
  };
  const smallerFields = (v: unknown, fields: readonly { readonly ts: string; readonly type: K }[]): unknown[] => {
    if (typeof v !== "object" || v === null) return [];
    const own: Record<string, unknown> = { ...v };
    return fields.flatMap((f) => (f.ts in own ? smaller(own[f.ts], f.type).map((s) => ({ ...own, [f.ts]: s })) : []));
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
    value: (k: K, r: Random): unknown => gen(k, r, DEPTH),
    /** One value for each top-level case of `k`; a type with none gets one random value. */
    shapes: (k: K, r: Random): unknown[] => split(k).map((s) => s.make(r)),
    /** Which of `shapes(k)` the value `v` is, or -1 when it is none of them (a number off its bounds). */
    shapeOf: (v: unknown, k: K): number => split(k).findIndex((s) => s.holds(v)),
    /** How many of `shapes(k)` there are. */
    shapeCount: (k: K): number => split(k).length,
    smaller,
  };
}

/** The generator of each parameter's values. */
const generatorsOver = (decls: ReadonlyMap<string, Decl>): ((p: Drawn) => Generator) => {
  const any = generator(decls, false);
  const bounding = generator(decls, true);
  return (p) => (p.boundsLoop ? bounding : any);
};

/** Every way to take one index below each count, in order. */
const combinations = (counts: readonly number[]): number[][] =>
  counts.reduce<number[][]>((rows, n) => rows.flatMap((row) => Array.from({ length: n }, (_, x) => [...row, x])), [[]]);

/** How many rows `combinations(counts)` has. */
const combinationCount = (counts: readonly number[]): number => counts.reduce((product, n) => product * n, 1);

/**
 * The argument rows for `params`: every combination of their top-level cases,
 * then random rows, `runs` in total. When the combinations outnumber `runs`, one row per case of
 * each parameter takes their place, and all of those are made even past `runs`. The same seed
 * gives the same rows.
 */
export function caseRows(decls: ReadonlyMap<string, Decl>, params: readonly Drawn[], seed: number, runs: number): readonly unknown[][] {
  const genOf = generatorsOver(decls);
  const r = seeded(seed);
  /** One row: shape `fixed[j]` of parameter j where given, a random value where not. */
  const row = (fixed: readonly (number | undefined)[]): unknown[] =>
    params.map((p, j) => {
      const x = fixed[j];
      return x === undefined ? genOf(p).value(p.k, r) : genOf(p).shapes(p.k, r)[x];
    });
  // `shapes` draws from `r`, so this count is part of what a seed gives.
  const counts = params.map((p) => genOf(p).shapes(p.k, r).length);
  const first = combinationCount(counts) <= runs
    ? combinations(counts).map(row)
    : counts.flatMap((n, i) => Array.from({ length: n }, (_, x) => row(params.map((__, j) => (i === j ? x : undefined)))));
  return [...first, ...Array.from({ length: Math.max(0, runs - first.length) }, () => row([]))];
}

/** Whole numbers between `n` and 0, closest to 0 first, halving the distance: a failing bound is found in log steps. */
const towardZero = (n: number): number[] => {
  const out: number[] = [];
  for (let d = n; d !== 0; d = Math.trunc(d / 2)) out.push(n - d);
  return out;
};

/**
 * Structural equality of data: own fields, items, Map entries and Date times; an absent field equals an undefined one.
 * Numbers are equal when `===` says so (so -0 is 0, as the app sees it) or both are NaN.
 */
export function same(a: unknown, b: unknown): boolean {
  if (a === b || Object.is(a, b)) return true;
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  if (a instanceof Map || b instanceof Map) {
    if (!(a instanceof Map && b instanceof Map) || a.size !== b.size) return false;
    return [...a].every(([key, x]) => b.has(key) && same(x, b.get(key)));
  }
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const fa: Record<string, unknown> = { ...a };
  const fb: Record<string, unknown> = { ...b };
  return [...keys].every((key) => same(fa[key], fb[key]));
}

/**
 * `value`, of type `k`, as the generated bindings give it back. Where `k` allows both `null` and `undefined`, Bend has one absent
 * value for the two, and the bindings read it as `null`. Everything else stays as it is.
 */
const asBound = (value: unknown, k: K, decls: ReadonlyMap<string, Decl>): unknown => {
  const inFields = (fields: Extract<Decl, { kind: "record" }>["fields"]): unknown =>
    typeof value === "object" && value !== null ? { ...value, ...Object.fromEntries(fields.map((f) => [f.ts, asBound(Reflect.get(value, f.ts), f.type, decls)])) } : value;
  switch (k.k) {
    case "maybe":
      if (value === null || value === undefined) return k.style === "nullish" ? null : value;
      return asBound(value, k.inner, decls);
    case "array": return Array.isArray(value) ? value.map((x: unknown) => asBound(x, k.item, decls)) : value;
    case "map":
      if (value instanceof Map) return new Map([...value].map(([key, x]): [unknown, unknown] => [key, asBound(x, k.value, decls)]));
      return typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value).map(([key, x]) => [key, asBound(x, k.value, decls)])) : value;
    case "ref": {
      const d = decls.get(k.name);
      switch (d?.kind) {
        case "record": return inFields(d.fields);
        case "union": return inFields(d.cases.find((c) => c.tag === tagOf(value, d.tagKey))?.fields ?? []);
        case "tuple": return Array.isArray(value) ? d.items.map((item, i) => asBound(value[i], item, decls)) : value;
        case "enum":
        case "either":
        case undefined: return value;
      }
    }
    case "bool":
    case "string":
    case "num":
    case "date": return value;
  }
};

/** A value as the report shows it: JSON, with Dates, Maps and undefined spelled out. */
export const show = (v: unknown): string =>
  v === undefined ? "undefined"
  : v instanceof Date ? `new Date(${JSON.stringify(v.toISOString())})`
  : v instanceof Map ? `new Map(${show([...v])})`
  : Array.isArray(v) ? `[${v.map(show).join(", ")}]`
  : typeof v === "object" && v !== null ? `{ ${Object.entries(v).map(([key, x]) => `${JSON.stringify(key)}: ${show(x)}`).join(", ")} }`
  : JSON.stringify(v);

/** What an input is where JavaScript rounds a whole number, as messages say it. */
export const PAST_EXACT = "past the whole numbers JavaScript holds exactly (2^53 - 1)";

/** What an input past compiled Bend's whole-number limit is, as messages say it. */
export const PAST_BEND_WHOLE = "past the whole numbers compiled Bend can hold (2^48 - 1)";

/** How a Bend stop at that limit is worded: by Bend's runtime for a Nat, and by the `int` codec for an Int result one below its lowest. */
const LIMIT_STOPS: readonly RegExp[] = [/a Nat past the largest immediate/, /^an Int result -\d+ is past -\d+$/];

/**
 * Whether `e` says only that a whole number passed what compiled Bend holds (2^48 - 1 either side of 0):
 * Bend stopped on it, or a codec refused it on the way in. JavaScript is exact up to 2^53 - 1, so this
 * says nothing about the translation.
 */
const pastBendLimit = (e: unknown): boolean =>
  e instanceof BendRuntimeError ? LIMIT_STOPS.some((stop) => stop.test(e.reason))
  : e instanceof BridgeError && typeof e.value === "number" && Number.isInteger(e.value) && Math.abs(e.value) > NAT_MAX;

/** What happened on one input: a value, Bend's whole-number limit, another Bend stop, or another throw. */
type Outcome<T> = { readonly kind: "value"; readonly value: T } | { readonly kind: "beyond-bend" | "stop" | "threw"; readonly message: string };
const attempt = <T>(f: () => T): Outcome<T> => {
  try {
    return { kind: "value", value: f() };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (pastBendLimit(e)) return { kind: "beyond-bend", message };
    return { kind: e instanceof BendRuntimeError ? "stop" : "threw", message };
  }
};

/** One law to run against the original: its name, its parameters, and the exported `law(...)`. */
export type LawCase = { readonly name: string; readonly params: readonly Drawn[]; readonly law: unknown };
/** One translated function: the original TS, its reading and the candidate (the bound Bend translation). */
export type CompareCase = {
  readonly name: string;
  /** The function's id in the reading. */
  readonly fn: string;
  readonly params: readonly Drawn[];
  /** Whether the original can throw. The reading and the candidate then give an outcome, that it threw or the value it returned, and the original is compared by its own. */
  readonly canThrow: boolean;
  /** Methods, so any function with typed parameters is one (the generated inputs are of those types). */
  original(...args: unknown[]): unknown;
  candidate(...args: unknown[]): unknown;
};

/** How many combinations of the parameters' top-level cases ran, out of how many there are. */
export type Pairs = { readonly covered: number; readonly of: number };

/** The runner's report, one entry per law and per function. A failure carries the shrunk case and the seed that found it. */
export type CheckReport = {
  readonly seed: number;
  /**
   * `applied`: how many of the cases run met every condition of the law, so reached an `eq`.
   * `beyondExact`: how many took a whole number past what JavaScript holds exactly, so were not run.
   */
  readonly laws: readonly ({ readonly name: string; readonly cases: number; readonly applied: number; readonly beyondExact: number; readonly pairs: Pairs } & ({ readonly ok: true } | { readonly ok: false; readonly args: string; readonly why: string }))[];
  /**
   * `reading`: how many inputs the reading agreed with the original on. `agreed`: how many the translation did.
   * `beyondBend`: how many were past compiled Bend's whole-number limit, so the translation neither agreed nor failed.
   * `beyondExact`: how many took a whole number past what JavaScript holds exactly, so neither the reading nor the translation was compared.
   */
  readonly compared: readonly ({ readonly name: string; readonly cases: number; readonly pairs: Pairs; readonly reading: number; readonly agreed: number; readonly beyondBend: number; readonly beyondExact: number } & ({ readonly ok: true } | { readonly ok: false; readonly args: string; readonly why: string }))[];
};

/** A failing case, shrunk while it still fails (a bounded number of steps): its arguments as shown, and why it fails. */
const shrink = (args: unknown[], why: string, failure: (a: unknown[]) => string | undefined, params: readonly Drawn[], genOf: (p: Drawn) => Generator): { args: string; why: string } => {
  let best = { args, why };
  for (let step = 0, better = true; better && step < 500; step++) {
    better = false;
    for (const [i, x] of best.args.entries()) {
      const p = params[i];
      for (const s of p ? genOf(p).smaller(x, p.k) : []) {
        const next = best.args.map((y, j) => (i === j ? s : y));
        const w = failure(next);
        if (w === undefined) continue;
        best = { args: next, why: w };
        better = true;
        break;
      }
      if (better) break;
    }
  }
  return { args: best.args.map(show).join(", "), why: best.why };
};

/** One law case: its `eq` held, a condition was false so there was nothing to check, or it failed. */
type Verdict = { readonly kind: "held" } | { readonly kind: "inapplicable" } | { readonly kind: "failed"; readonly why: string; readonly threw: boolean };
const failed = (why: string, threw = false): Verdict => ({ kind: "failed", why, threw });

const judgeClaim = (said: unknown): Verdict => {
  if (!isClaim(said)) return failed("the law didn't return eq(lhs, rhs) or implies(when, claim)");
  switch (said.kind) {
    case "eq": return same(said.lhs, said.rhs) ? { kind: "held" } : failed(`left side ${show(said.lhs)} isn't the right side ${show(said.rhs)}`);
    case "implies": return said.when ? judgeClaim(said.claim()) : { kind: "inapplicable" };
  }
};

const judge = (law: unknown, args: unknown[]): Verdict => {
  if (!isLaw(law)) return failed("this export isn't a law(...) (the build read it as one)");
  const run = attempt(() => judgeClaim(law.holds(...args)));
  return run.kind === "value" ? run.value : failed(`the law threw: ${run.message}`, true);
};

/** bend-ts's reading of the functions, each by its id, and of the laws, each as the function core's `lawAsFn` makes of it. */
type Reading = {
  readonly run: (fn: string, args: readonly unknown[]) => HostRun;
  /** What function `fn` returned, as its bindings give it back ({@link asBound}). */
  readonly bound: (fn: string, returned: unknown) => unknown;
};

/**
 * What law `name` comes to on `args`, or that it takes a whole number past what JavaScript holds exactly. A side that throws ends the
 * law before the other side runs, so there the reading says whether both throw, which makes them equal. The comparison of each function
 * with its reading is what that rests on.
 */
const lawVerdict = ({ name, law }: LawCase, reading: Reading, args: unknown[]): Verdict | { readonly kind: "beyond-exact" } => {
  const read = reading.run(name, args);
  if (read.kind === "inexact") return { kind: "beyond-exact" };
  const verdict = judge(law, args);
  const bothThrow = verdict.kind === "failed" && verdict.threw && read.kind === "value" && same(read.value, [THREW, THREW]);
  return bothThrow ? { kind: "held" } : verdict;
};

/** Why one law case fails, or undefined when it holds or says nothing (so a shrunk case still meets the conditions). */
const lawFailure = (l: LawCase, reading: Reading, args: unknown[]): string | undefined => {
  const verdict = lawVerdict(l, reading, args);
  return verdict.kind === "failed" ? verdict.why : undefined;
};

/** The step that got a function wrong: bend-ts reading its TypeScript, or translating that reading to Bend. */
type Culprit = "reader" | "translator";

/** One input run through all three: they agreed, the original has no value there and neither does its reading, compiled Bend can't hold it, JavaScript can't hold it exactly, or one differs. */
type Comparison = { readonly kind: "agreed" | "outside" | "beyond-bend" | "beyond-exact" } | { readonly kind: "differs"; readonly culprit: Culprit; readonly why: string };

/** `ours`: what the original did. `reading`: what its reading did. */
const misread = (c: CompareCase, ours: string, reading: string): Comparison => ({
  kind: "differs",
  culprit: "reader",
  why: `bend-ts read ${c.name} differently from your TypeScript: your TypeScript ${ours}, the reading ${reading}; this is a bug in bend-ts's TypeScript reader, please report it`,
});

/** `value`: what the original and its reading returned. `translation`: what the translation did. */
const mistranslated = (c: CompareCase, value: unknown, translation: string): Comparison => ({
  kind: "differs",
  culprit: "translator",
  why: `the Bend translation of ${c.name} differs from bend-ts's reading of it: the reading returned ${show(value)}, the translation ${translation}; this is a bug in bend-ts's translator, please report it`,
});

const compareOn = (c: CompareCase, reading: Reading, args: unknown[]): Comparison => {
  const original = attempt(() => (c.canThrow ? outcomeOf(() => c.original(...args)) : c.original(...args)));
  const read = reading.run(c.fn, args);
  if (read.kind === "inexact") return { kind: "beyond-exact" };
  if (original.kind !== "value") return read.kind === "stuck" ? { kind: "outside" } : misread(c, `threw (${original.message})`, `returned ${show(read.value)}`);
  if (read.kind === "stuck") return misread(c, `returned ${show(original.value)}`, `stopped (${read.why})`);
  if (!same(original.value, read.value)) return misread(c, `returned ${show(original.value)}`, `returned ${show(read.value)}`);
  const translation = attempt(() => c.candidate(...args));
  switch (translation.kind) {
    case "value": return same(reading.bound(c.fn, read.value), translation.value) ? { kind: "agreed" } : mistranslated(c, read.value, `returned ${show(translation.value)}`);
    case "beyond-bend": return { kind: "beyond-bend" };
    case "stop": return mistranslated(c, read.value, `stopped (${translation.message})`);
    case "threw": return mistranslated(c, read.value, `threw (${translation.message})`);
  }
};

/** Why `culprit` is wrong on one input, or undefined when it isn't (so a shrunk case still shows the same mistake). */
const mistakeOf = (culprit: Culprit, c: CompareCase, reading: Reading, args: unknown[]): string | undefined => {
  const comparison = compareOn(c, reading, args);
  return comparison.kind === "differs" && comparison.culprit === culprit ? comparison.why : undefined;
};

/** Run every law against the originals, and compare every original with its reading and its candidate, on `runs` cases each. `reading` is the functions and laws as bend-ts read them, written by `hostToJson`. */
export function runChecks(input: { readonly decls: readonly Decl[]; readonly reading: string; readonly seed: number; readonly runs: number; readonly laws: readonly LawCase[]; readonly compare: readonly CompareCase[] }): CheckReport {
  const decls = new Map(input.decls.map((d) => [d.name, d]));
  const fns = new Map(hostFromJson(input.reading).map((f) => [f.id, f]));
  const reading: Reading = {
    run: (fn, args) => runHost(fns, decls, fn, args),
    bound: (fn, returned) => {
      const ret = fns.get(fn)?.ret;
      return ret ? asBound(returned, ret, decls) : returned;
    },
  };
  const genOf = generatorsOver(decls);
  /** The cases of one law or function ({@link caseRows}), and how many case combinations the first `ran` of them cover, but for those in `skipped`. */
  const cases = (params: readonly Drawn[], salt: number): { readonly rows: readonly unknown[][]; readonly pairs: (ran: number, skipped: ReadonlySet<number>) => Pairs } => {
    const rows = caseRows(decls, params, input.seed ^ salt, input.runs);
    const of = combinationCount(params.map((p) => genOf(p).shapeCount(p.k)));
    // Read before any run: a function under test may write to its arguments.
    const hit = rows.map((args) => params.map((p, j) => genOf(p).shapeOf(args[j], p.k)));
    return { rows, pairs: (ran, skipped) => ({ covered: new Set(hit.slice(0, ran).filter((h, n) => !skipped.has(n) && !h.includes(-1)).map(String)).size, of }) };
  };
  const laws = input.laws.map((l, i) => {
    const { rows, pairs } = cases(l.params, i + 1);
    let applied = 0;
    const inexact = new Set<number>();
    for (const [n, args] of rows.entries()) {
      const verdict = lawVerdict(l, reading, args);
      if (verdict.kind === "beyond-exact") {
        inexact.add(n);
        continue;
      }
      if (verdict.kind !== "inapplicable") applied++;
      if (verdict.kind === "failed") return { name: l.name, cases: rows.length, applied, beyondExact: inexact.size, pairs: pairs(n + 1, inexact), ok: false as const, ...shrink(args, verdict.why, (a) => lawFailure(l, reading, a), l.params, genOf) };
    }
    const ran = { name: l.name, cases: rows.length, applied, beyondExact: inexact.size, pairs: pairs(rows.length, inexact) };
    const untested = inexact.size === rows.length ? `every one of the ${rows.length} generated inputs is ${PAST_EXACT}` : `the law's condition held on none of the ${rows.length - inexact.size} generated inputs${inexact.size === 0 ? "" : " that stay exact"}`;
    return applied === 0
      ? { ...ran, ok: false as const, args: "(every case)", why: `${untested}, so nothing was tested` }
      : { ...ran, ok: true as const };
  });
  const compared = input.compare.map((c, i) => {
    const { rows, pairs } = cases(c.params, 1000 + i);
    let read = 0;
    let agreed = 0;
    let beyondBend = 0;
    const inexact = new Set<number>();
    for (const [n, args] of rows.entries()) {
      const comparison = compareOn(c, reading, args);
      if (comparison.kind !== "beyond-exact" && (comparison.kind !== "differs" || comparison.culprit !== "reader")) read++;
      switch (comparison.kind) {
        case "differs": {
          const { culprit, why } = comparison;
          return { name: c.name, cases: rows.length, pairs: pairs(n + 1, inexact), reading: read, agreed, beyondBend, beyondExact: inexact.size, ok: false as const, ...shrink(args, why, (a) => mistakeOf(culprit, c, reading, a), c.params, genOf) };
        }
        case "agreed": agreed++; break;
        case "beyond-bend": beyondBend++; break;
        case "beyond-exact": inexact.add(n); break;
        case "outside": break;
      }
    }
    const ran = { name: c.name, cases: rows.length, pairs: pairs(rows.length, inexact), reading: read, agreed, beyondBend, beyondExact: inexact.size };
    return inexact.size === rows.length
      ? { ...ran, ok: false as const, args: "(every case)", why: `every one of the ${rows.length} generated inputs is ${PAST_EXACT}, so nothing was compared` }
      : { ...ran, ok: true as const };
  });
  return { seed: input.seed, laws, compared };
}
