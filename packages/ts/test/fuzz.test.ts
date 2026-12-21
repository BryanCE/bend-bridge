// Fuzzing the runtime codecs: seeded random values, valid and hostile, through every codec.
// Three properties hold for every input:
//   1. toBend either builds a value or throws BridgeError: never another error.
//   2. A value toBend accepts comes back from fromBend as the value the TS type promises.
//   3. Every valid value is accepted (no false rejects).
//   4. Nothing outside the TS type is accepted (`domain` is the TS type, written out as a check).
//   5. fromBend on a value of the wrong Bend shape throws, or returns something inside the TS type.
// Hostile input includes values that try to make the reader run app code (getters, Map method
// overrides), read past the object (inherited keys), or nest past MAX_DEPTH; Bend-side junk includes loops.
// A failure prints the seed and the input, so it can be replayed exactly.
import { describe, expect, test } from "bun:test";
import * as rt from "../src/runtime/index.ts";

const RUNS = 3000;
const MAX = rt.NAT_MAX;

/** mulberry32: a small seeded PRNG, so every failure replays from its seed. */
const prng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
type Rand = () => number;
const int = (r: Rand, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T,>(r: Rand, xs: readonly T[]): T => xs[int(r, 0, xs.length - 1)]!;

// Bend's Map, as the compiled builder makes it; the codecs only read its leaves.
const build: rt.MapBuilder = (list) => {
  const leaves: rt.BendMap<unknown>[] = [];
  for (let l = list; l.$ === "Con"; l = l.tail) leaves.push({ $: "MLeaf", key: l.head.fst, val: l.head.snd });
  return leaves.reduceRight<rt.BendMap<unknown>>((hi, lo) => ({ $: "MNode", pos: 0, lo, hi }), { $: "MTip" });
};

const STRINGS = ["", "a", "__proto__", "constructor", "toString", "2026-01-01", "1", "NaN", "\u0000", "é", "😀", "\ud800", "\udc00abc", "a\ud83d\ude00b", " ", "null", "2024-02-29", "2025-02-29", "2026-13-01", "2026-04-31", "2026-01-01T24:00", "2026-01-01T23:59:59.999Z", "0050-01-01"];
const NUMBERS = [0, -0, 1, -1, 1.5, -1.5, NaN, Infinity, -Infinity, MAX, MAX + 1, -MAX, -MAX - 1, 2 ** 32 - 1, 2 ** 32, 2 ** 53, Number.MIN_VALUE, Number.EPSILON];

/** A value that contains itself: an array in itself, or a tree node among its own children. */
const cyclic = (r: Rand): object => {
  const a: unknown[] = [];
  a.push(a);
  const n: { label: string; children: unknown[] } = { label: "loop", children: [] };
  n.children.push(n);
  return r() < 0.5 ? n : a;
};

/** App code the reader must never run: if it does, the error isn't a BridgeError and property 1 fails. */
const ran = (what: string) => (): never => {
  throw new Error(`the reader ran app code: ${what}`);
};

/** Values that try to make the reader run app code or read past the object itself. */
const sly = (r: Rand, depth: number): unknown => {
  switch (int(r, 0, 5)) {
    case 0: return Object.defineProperty({ type: "refund", children: [] }, pick(r, ["label", "amountCents", "type", "a"]), { get: ran("a getter"), enumerable: true });
    case 1: return Object.create({ label: "inherited", children: [], type: "refund", amountCents: 1 }) as object;
    case 2: return Object.assign(new Map([["usd", junk(r, depth + 1)]]), { entries: ran("Map.entries"), keys: ran("Map.keys"), forEach: ran("Map.forEach") });
    case 3: return Object.create(Map.prototype) as object;
    case 4: return Object.defineProperty({ label: "x", children: [] }, pick(r, STRINGS), { value: junk(r, depth + 1), enumerable: false });
    default: {
      // Nesting past MAX_DEPTH: refused with a path, never a stack overflow.
      let deep: unknown = { label: "leaf", children: [] };
      for (let i = 0; i < rt.MAX_DEPTH + 5; i++) deep = r() < 0.5 ? { label: "n", children: [deep] } : [deep];
      return deep;
    }
  }
};

/** A Bend list or map node that loops back on itself (a malformed result): refused, never walked forever. */
const looping = (r: Rand): object => {
  if (r() < 0.5) {
    const l: { $: "Con"; head: unknown; tail: unknown } = { $: "Con", head: 1, tail: undefined };
    l.tail = l;
    return l;
  }
  const n: { $: "MNode"; pos: number; lo: unknown; hi: unknown } = { $: "MNode", pos: 0, lo: { $: "MLeaf", key: "a", val: 1 }, hi: undefined };
  n.hi = n;
  return n;
};

/** Any JS value, biased toward the edges codecs get wrong. */
const junk = (r: Rand, depth = 0): unknown => {
  const leaf = depth > 2;
  switch (int(r, 0, leaf ? 7 : 17)) {
    case 0: return undefined;
    case 1: return null;
    case 2: return r() < 0.5;
    case 3: return pick(r, NUMBERS);
    case 4: return (r() - 0.5) * 2 ** int(r, 0, 60);
    case 5: return pick(r, STRINGS);
    case 6: return pick(r, [Symbol("s"), 10n, () => 1, new Date(NaN), Object.assign(new Date(0), { getTime: () => 1.5 }), Object.create(Date.prototype) as object, cyclic(r)]);
    case 7: return new Date(int(r, -1, 2) * 2 ** int(r, 0, 50));
    case 8: return Array.from({ length: int(r, 0, 3) }, () => junk(r, depth + 1));
    case 9: return Object.fromEntries(Array.from({ length: int(r, 0, 3) }, () => [pick(r, STRINGS), junk(r, depth + 1)]));
    case 10: return Object.assign(Object.create(null) as object, { [pick(r, STRINGS)]: junk(r, depth + 1) });
    case 11: return new Map(Array.from({ length: int(r, 0, 2) }, () => [r() < 0.8 ? pick(r, STRINGS) : int(r, 0, 9), junk(r, depth + 1)]));
    case 12: return new Set([junk(r, depth + 1)]);
    case 13: return [pick(r, STRINGS), junk(r, depth + 1)];
    case 14: return { type: pick(r, ["pay", "refund", "nope", ""]), amountCents: junk(r, depth + 1) };
    case 15:
    case 16: return sly(r, depth);
    default: return { label: junk(r, depth + 1), children: r() < 0.5 ? [] : [junk(r, depth + 1)] };
  }
};

type Pay = { type: "pay"; amountCents: rt.Nat } | { type: "refund" };
type BPay = { $: "Pay"; amount: number } | { $: "Refund" };
type Node = { label: string; children: Node[] };
type BNode = { $: "Node"; label: string; children: rt.BendList<BNode> };
const node: rt.Codec<Node, BNode> = rt.record<Node, BNode>()({ ctor: "Node", fields: { label: ["label", rt.string()], children: ["children", rt.array(rt.lazy(() => node))] } });

/** A codec under fuzz: its TS type as a check, a valid-value generator, and what an accepted value must read back as. */
type Case = {
  readonly name: string;
  readonly codec: { toBend(v: unknown, path?: string): unknown; fromBend(b: unknown): unknown };
  readonly domain: (v: unknown) => boolean;
  readonly valid: (r: Rand) => unknown;
  /** What fromBend(toBend(v)) must equal for an accepted v; undefined skips the check (the codec drops or rounds by design). */
  readonly back?: (v: unknown) => unknown;
};
const same = (v: unknown) => v;
const isNat = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX;
const isInt = (v: unknown) => typeof v === "number" && Number.isInteger(v) && Math.abs(v) <= MAX;
/** Valid Unicode text: no surrogate without its partner (checked by walking code points, apart from the runtime's regex). */
const isText = (v: unknown): v is string => {
  if (typeof v !== "string") return false;
  for (let i = 0; i < v.length; i++) {
    const c = v.charCodeAt(i);
    const high = c >= 0xd800 && c <= 0xdbff;
    const next = v.charCodeAt(i + 1);
    if (high && next >= 0xdc00 && next <= 0xdfff) i++;
    else if (c >= 0xd800 && c <= 0xdfff) return false;
  }
  return true;
};
/** The strings valid as text, for generators of valid values. */
const TEXT = STRINGS.filter(isText);
const isPlain = (v: unknown): v is Record<string, unknown> => {
  const proto: unknown = typeof v === "object" && v !== null ? Object.getPrototypeOf(v) : undefined;
  return proto === Object.prototype || proto === null;
};
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
// An oracle written apart from the runtime: real field ranges and real days of the month.
const ISO = /^(\d{4})-(\d{2})-(\d{2})(T(\d{2}):(\d{2})(:(\d{2})(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const realIso = (s: string): boolean => {
  const m = ISO.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const ok = mo >= 1 && mo <= 12 && d >= 1 && d <= (mo === 2 && leap ? 29 : DAYS[mo - 1]!);
  return ok && (m[4] === undefined || (Number(m[5]) < 24 && Number(m[6]) < 60 && (m[8] === undefined || Number(m[8]) < 60)));
};
/** A real Date's own timestamp, never an overridden getTime. */
const ownMs = (v: object): number => {
  try {
    return Date.prototype.getTime.call(v);
  } catch {
    return NaN;
  }
};
const msOf = (v: unknown) => (typeof v === "string" ? (realIso(v) ? Date.parse(v) : NaN) : typeof v === "object" && v !== null ? ownMs(v) : NaN);
const isNode = (v: unknown): boolean => isObject(v) && isText(v.label) && Array.isArray(v.children) && v.children.every(isNode);
const asDate = (v: unknown) => new Date(msOf(v));

const CASES: readonly Case[] = [
  { name: "nat", codec: rt.nat(), domain: isNat, valid: (r) => pick(r, [0, 1, MAX, int(r, 0, MAX)]), back: same },
  { name: "u32", codec: rt.u32(), domain: (v) => isNat(v) && (v as number) <= 2 ** 32 - 1, valid: (r) => int(r, 0, 2 ** 32 - 1), back: same },
  { name: "int", codec: rt.int(), domain: isInt, valid: (r) => pick(r, [0, -MAX, MAX, int(r, -MAX, MAX)]), back: (v) => (Object.is(v, -0) ? 0 : v) },
  { name: "f32", codec: rt.f32(), domain: (v) => typeof v === "number", valid: (r) => (r() - 0.5) * 1e6, back: (v) => Math.fround(v as number) },
  { name: "string", codec: rt.string(), domain: isText, valid: (r) => pick(r, TEXT), back: same },
  { name: "bool", codec: rt.bool(), domain: (v) => typeof v === "boolean", valid: (r) => r() < 0.5, back: same },
  { name: "date", codec: rt.date(), domain: (v) => isNat(msOf(v)), valid: (r) => new Date(int(r, 0, MAX)), back: asDate },
  { name: "readonly_array(string)", codec: rt.readonly_array(rt.string()), domain: (v) => Array.isArray(v) && v.every(isText), valid: (r) => Array.from({ length: int(r, 0, 3) }, () => pick(r, TEXT)), back: same },
  { name: "array(nat)", codec: rt.array(rt.nat()), domain: (v) => Array.isArray(v) && v.every(isNat), valid: (r) => Array.from({ length: int(r, 0, 5) }, () => int(r, 0, MAX)), back: same },
  { name: "nullable(string)", codec: rt.nullable(rt.string()), domain: (v) => v === null || isText(v), valid: (r) => (r() < 0.3 ? null : pick(r, TEXT)), back: same },
  { name: "optional(nat)", codec: rt.optional(rt.nat()), domain: (v) => v === undefined || isNat(v), valid: (r) => (r() < 0.3 ? undefined : int(r, 0, MAX)), back: same },
  { name: "nullish(bool)", codec: rt.nullish(rt.bool()), domain: (v) => v == null || typeof v === "boolean", valid: (r) => pick(r, [null, undefined, true, false]), back: (v) => v ?? null },
  {
    name: "tuple(string, int)",
    codec: rt.tuple<[string, rt.Int], { $: "Adj"; v0: string; v1: rt.BendInt }>()("Adj", [rt.string(), rt.int()]),
    domain: (v) => Array.isArray(v) && v.length === 2 && isText(v[0]) && isInt(v[1]),
    valid: (r) => [pick(r, TEXT), int(r, -MAX, MAX)],
    back: (v) => (v as unknown[]).map((x) => (Object.is(x, -0) ? 0 : x)),
  },
  {
    name: "record_map(nat)",
    codec: rt.record_map(rt.nat(), build),
    domain: (v) => isPlain(v) && Object.entries(v).every(([k, x]) => isText(k) && isNat(x)),
    valid: (r) => Object.fromEntries(Array.from({ length: int(r, 0, 4) }, () => [pick(r, TEXT), int(r, 0, MAX)])),
    // Keys come back as own enumerable properties of a plain object, "__proto__" included.
    back: (v) => Object.fromEntries(Object.entries(v as object)),
  },
  {
    name: "js_map(int)",
    codec: rt.js_map(rt.int(), build),
    domain: (v) => v instanceof Map && [...v].every(([k, x]) => isText(k) && isInt(x)),
    valid: (r) => new Map(Array.from({ length: int(r, 0, 4) }, () => [pick(r, TEXT), int(r, -MAX, MAX)])),
    back: same,
  },
  { name: "enum", domain: (v) => v === "usd" || v === "eur", codec: rt.enumOf<"usd" | "eur", { $: "Usd" } | { $: "Eur" }>()({ usd: "Usd", eur: "Eur" }), valid: (r) => pick(r, ["usd", "eur"]), back: same },
  {
    name: "union",
    domain: (v) => isObject(v) && (v.type === "refund" || (v.type === "pay" && isNat(v.amountCents))),
    codec: rt.union<Pay, BPay>()("type", { pay: { ctor: "Pay", fields: { amountCents: ["amount", rt.nat()] } }, refund: { ctor: "Refund" } }),
    valid: (r) => (r() < 0.5 ? { type: "refund" } : { type: "pay", amountCents: int(r, 0, MAX) }),
  },
  { name: "record (recursive)", codec: node, domain: isNode, valid: (r) => ({ label: pick(r, TEXT), children: r() < 0.5 ? [] : [{ label: "x", children: [] }] }) },
];

/** Run one input through a codec; a broken property comes back as a message with the input. */
const check = (c: Case, v: unknown, mustAccept: boolean): string | undefined => {
  let b: unknown;
  try {
    b = c.codec.toBend(v);
  } catch (e) {
    if (!(e instanceof rt.BridgeError)) return `threw ${String(e)} (not a BridgeError)`;
    return mustAccept ? `refused a valid value: ${e.message}` : undefined;
  }
  if (!c.domain(v)) return "accepted a value outside its TS type";
  if (!c.back) return undefined;
  let out: unknown;
  try {
    out = c.codec.fromBend(b);
  } catch (e) {
    return `fromBend threw ${String(e)} on what toBend built`;
  }
  return Bun.deepEquals(out, c.back(v), true) ? undefined : `read back ${Bun.inspect(out)}, expected ${Bun.inspect(c.back(v))}`;
};

/** A Bend-side value: junk, or a Bend constructor shape with junk inside (what a mismatched binding could get back). */
const bendJunk = (r: Rand): unknown =>
  r() < 0.4
    ? junk(r)
    : pick(r, [
        { $: "IntPos", n: junk(r) }, { $: "IntNeg", n: pick(r, NUMBERS) }, { $: "Con", head: junk(r), tail: pick(r, [{ $: "Nil" }, { $: "Oops" }, null]) },
        { $: "Some", value: junk(r) }, { $: "None" }, { $: "MLeaf", key: junk(r), val: junk(r) }, { $: "MNode", pos: 0, lo: { $: "MTip" }, hi: junk(r) },
        { $: "Node", label: junk(r), children: { $: "Nil" } }, { $: "Pay", amount: junk(r) }, { $: "Usd" }, { $: "Adj", v0: junk(r), v1: junk(r) }, { $: pick(r, STRINGS) },
        looping(r), { $: "Node", label: "x", children: looping(r) }, { $: "Some", value: looping(r) },
      ]);

/** Decode a Bend-side value; a broken property comes back as a message. */
const checkDecode = (c: Case, b: unknown): string | undefined => {
  let out: unknown;
  try {
    out = c.codec.fromBend(b);
  } catch (e) {
    // A refusal: the wrong shape, or a value with no form in the TS type (an Int past its range, text
    // with a non-Unicode Char, a result nested too deep), each phrased "a(n) ... result"; bind reports those as BendRuntimeError.
    const refused = e instanceof Error && (e.message.startsWith("bend-ts: Bend returned") || /^an? [\w ]+ result /.test(e.message));
    return refused ? undefined : `fromBend threw ${String(e)} (not a refusal)`;
  }
  return c.domain(out) ? undefined : `fromBend returned ${Bun.inspect(out)}, outside its TS type`;
};

describe("fuzz: every codec, valid and hostile input", () => {
  for (const [i, c] of CASES.entries()) {
    test(c.name, () => {
      const failures: string[] = [];
      for (let run = 0; run < RUNS && failures.length < 5; run++) {
        const seed = i * 1_000_003 + run;
        const r = prng(seed);
        const hostile = run % 2 === 0;
        const v = hostile ? junk(r) : c.valid(r);
        const why = check(c, v, !hostile);
        if (why) failures.push(`seed ${seed}, input ${Bun.inspect(v)}: ${why}`);
        const b = bendJunk(r);
        const whyDecode = checkDecode(c, b);
        if (whyDecode) failures.push(`seed ${seed}, Bend value ${Bun.inspect(b)}: ${whyDecode}`);
      }
      expect(failures).toEqual([]);
    });
  }
});
