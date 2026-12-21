/**
 * `@bend-bridge/ts/check`: the property runner `bend-ts build` starts in a child process.
 *
 * It generates values of each law's parameter types (from bend-bridge's type IR), seeded so a
 * failure replays, runs the law against the app's original TS function, and runs each original
 * against its translated candidate on the same inputs. A failing case is shrunk before it is
 * reported. Nothing here reads files or the clock: the seed and the inputs come in.
 *
 * @module
 */
import type { Decl, K } from "@bend-bridge/core";
import { isLaw } from "./laws.ts";
import { BendRuntimeError, NAT_MAX, U32_MAX } from "./index.ts";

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

/** Values of the type IR, made and made smaller. */
type Generator = ReturnType<typeof generator>;

/** Generates values of type IR `k` over `decls`, and smaller values of the same type for shrinking. `size` bounds lists and nesting, so recursive types end. */
export function generator(decls: ReadonlyMap<string, Decl>) {
  const pick = <T>(r: Random, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const whole = (r: Random, max: number): number => {
    const roll = r();
    if (roll < 0.25) return pick(r, [0, 1, 2]);
    if (roll < 0.6) return Math.floor(r() * 100);
    if (roll < 0.9) return Math.floor(r() * 1_000_000);
    return roll < 0.95 ? max : Math.floor(r() * max);
  };
  const gen = (k: K, r: Random, size: number): unknown => {
    switch (k.k) {
      case "bool": return r() < 0.5;
      case "string": return Array.from({ length: Math.floor(r() * Math.min(size, 6)) }, () => pick(r, ALPHABET)).join("");
      case "date": return new Date(whole(r, 32_503_680_000_000));
      case "num":
        if (k.bend === "Nat") return whole(r, NAT_MAX);
        if (k.bend === "U32") return whole(r, U32_MAX);
        if (k.bend === "Int") return (r() < 0.5 ? -1 : 1) * whole(r, NAT_MAX) || 0;
        return Math.fround((r() - 0.5) * 1000);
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
  const genDecl = (name: string, r: Random, size: number): unknown => {
    const d = decls.get(name);
    if (!d) throw new Error(`bend-bridge check: no type ${name}`);
    switch (d.kind) {
      case "enum": return pick(r, d.values).value;
      case "record": return genFields(d.fields, r, size);
      case "tuple": return d.items.map((k) => gen(k, r, size - 1));
      case "union": {
        // Past the size bound, prefer a case with no fields of its own type, so recursion ends.
        const c = size > 0 ? pick(r, d.cases) : (d.cases.find((x) => x.fields.every((f) => f.type.k !== "ref" || f.type.name !== name)) ?? pick(r, d.cases));
        return { [d.tagKey]: c.tag, ...genFields(c.fields, r, size) };
      }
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
        const tag: unknown = typeof v === "object" && v !== null ? Reflect.get(v, d.tagKey) : undefined;
        const c = d.cases.find((x) => x.tag === tag);
        return c ? smallerFields(v, c.fields) : [];
      }
    }
  };
  return { value: (k: K, r: Random): unknown => gen(k, r, 5), smaller };
}

/** Whole numbers between `n` and 0, closest to 0 first, halving the distance: a failing bound is found in log steps. */
const towardZero = (n: number): number[] => {
  const out: number[] = [];
  for (let d = n; d !== 0; d = Math.trunc(d / 2)) out.push(n - d);
  return out;
};

/** Structural equality of data: own fields, items, Map entries and Date times; an absent field equals an undefined one. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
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

/** A value as the report shows it: JSON, with Dates, Maps and undefined spelled out. */
export const show = (v: unknown): string =>
  v === undefined ? "undefined"
  : v instanceof Date ? `new Date(${JSON.stringify(v.toISOString())})`
  : v instanceof Map ? `new Map(${show([...v])})`
  : Array.isArray(v) ? `[${v.map(show).join(", ")}]`
  : typeof v === "object" && v !== null ? `{ ${Object.entries(v).map(([key, x]) => `${JSON.stringify(key)}: ${show(x)}`).join(", ")} }`
  : JSON.stringify(v);

/** What happened on one input: a value, a Bend stop, or another throw. */
type Outcome = { readonly kind: "value"; readonly value: unknown } | { readonly kind: "stop"; readonly message: string } | { readonly kind: "threw"; readonly message: string };
const attempt = (f: () => unknown): Outcome => {
  try {
    return { kind: "value", value: f() };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return e instanceof BendRuntimeError ? { kind: "stop", message } : { kind: "threw", message };
  }
};

/** One law to run against the original: its name, parameter types, and the exported `law(...)`. */
export type LawCase = { readonly name: string; readonly params: readonly K[]; readonly law: unknown };
/** One translated function: the original TS and the candidate (the bound Bend translation). */
export type CompareCase = {
  readonly name: string;
  readonly params: readonly K[];
  /** Methods, so any function with typed parameters is one (the generated inputs are of those types). */
  original(...args: unknown[]): unknown;
  candidate(...args: unknown[]): unknown;
};

/** The runner's report, one entry per law and per function. A failure carries the shrunk case and the seed that found it. */
export type CheckReport = {
  readonly seed: number;
  readonly laws: readonly ({ readonly name: string; readonly cases: number } & ({ readonly ok: true } | { readonly ok: false; readonly args: string; readonly why: string }))[];
  readonly compared: readonly ({ readonly name: string; readonly cases: number; readonly agreed: number } & ({ readonly ok: true } | { readonly ok: false; readonly args: string; readonly why: string }))[];
};

/** A failing case, shrunk while it still fails (a bounded number of steps): its arguments as shown, and why it fails. */
const shrink = (args: unknown[], why: string, failure: (a: unknown[]) => string | undefined, params: readonly K[], smaller: Generator["smaller"]): { args: string; why: string } => {
  let best = { args, why };
  for (let step = 0, better = true; better && step < 500; step++) {
    better = false;
    for (const [i, x] of best.args.entries()) {
      const k = params[i];
      for (const s of k ? smaller(x, k) : []) {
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

/** Why one law case fails, or undefined when it holds. */
const lawFailure = (law: unknown, args: unknown[]): string | undefined => {
  if (!isLaw(law)) return "this export isn't a law(...) (the build read it as one)";
  const run = attempt(() => law.holds(...args));
  if (run.kind !== "value") return `the law threw: ${run.message}`;
  const claim = run.value;
  if (typeof claim !== "object" || claim === null || !("lhs" in claim) || !("rhs" in claim)) return "the law didn't return eq(lhs, rhs)";
  return same(claim.lhs, claim.rhs) ? undefined : `left side ${show(claim.lhs)} isn't the right side ${show(claim.rhs)}`;
};

/** Why the candidate disagrees with the original on one input, or undefined when they agree (or the input is outside the original's domain). */
const disagreement = (c: CompareCase, args: unknown[]): string | undefined => {
  const [o, t] = [attempt(() => c.original(...args)), attempt(() => c.candidate(...args))];
  if (o.kind !== "value") return undefined;
  if (t.kind === "stop") return `the translation stopped where your TS returned ${show(o.value)}: ${t.message}`;
  if (t.kind === "threw") return `the translation threw where your TS returned ${show(o.value)}: ${t.message}`;
  return same(o.value, t.value) ? undefined : `your TS returned ${show(o.value)}, the translation ${show(t.value)}`;
};

/** Run every law against the originals and compare every original with its candidate, `runs` cases each. */
export function runChecks(input: { readonly decls: readonly Decl[]; readonly seed: number; readonly runs: number; readonly laws: readonly LawCase[]; readonly compare: readonly CompareCase[] }): CheckReport {
  const gen = generator(new Map(input.decls.map((d) => [d.name, d])));
  const cases = (params: readonly K[], salt: number): unknown[][] => {
    const r = seeded(input.seed ^ salt);
    return Array.from({ length: input.runs }, () => params.map((k) => gen.value(k, r)));
  };
  const laws = input.laws.map((l, i) => {
    for (const args of cases(l.params, i + 1)) {
      const why = lawFailure(l.law, args);
      if (why !== undefined) return { name: l.name, cases: input.runs, ok: false as const, ...shrink(args, why, (a) => lawFailure(l.law, a), l.params, gen.smaller) };
    }
    return { name: l.name, cases: input.runs, ok: true as const };
  });
  const compared = input.compare.map((c, i) => {
    let agreed = 0;
    for (const args of cases(c.params, 1000 + i)) {
      const why = disagreement(c, args);
      if (why !== undefined) return { name: c.name, cases: input.runs, agreed, ok: false as const, ...shrink(args, why, (a) => disagreement(c, a), c.params, gen.smaller) };
      if (attempt(() => c.original(...args)).kind === "value") agreed++;
    }
    return agreed === 0
      ? { name: c.name, cases: input.runs, agreed, ok: false as const, args: "(every case)", why: "your TS threw on every generated input, so nothing was compared" }
      : { name: c.name, cases: input.runs, agreed, ok: true as const };
  });
  return { seed: input.seed, laws, compared };
}
