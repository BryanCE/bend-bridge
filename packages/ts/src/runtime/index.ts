/**
 * @bend-bridge/ts runtime: what generated bindings and your app import.
 *
 * Lets a TypeScript app keep its own types and call proven Bend code. The
 * generator writes one codec per type (your TS type <-> its Bend type); tsc
 * checks each against both sides, and at run time every value is checked
 * against Bend's rules before it reaches proven code. No dependencies.
 *
 * @module
 */

// ---------------------------------------------------------------------------
// Number kinds. TS has one `number`; Bend has several with different rules.
// These are "soft brands": plain numbers and arithmetic results are accepted,
// they widen back to `number` freely, but tsc rejects mixing two kinds
// (a Nat where a U32 is expected). The generator reads the brand to pick the
// Bend type, so a field typed `Nat` becomes `Nat` in Bend.

/** Bend `Nat`: a whole number 0..2^48-1. */
export type Nat = number & { readonly __bend?: "Nat" };
/** Bend `U32`: a whole number 0..2^32-1; arithmetic in Bend wraps. */
export type U32 = number & { readonly __bend?: "U32" };
/** Bend `F32`: single precision; Bend can prove nothing about floats. */
export type F32 = number & { readonly __bend?: "F32" };

// ---------------------------------------------------------------------------
// Bend's runtime shapes (structurally identical to bend-emit's declarations)

export type BendList<T> = { $: "Nil" } | { $: "Con"; head: T; tail: BendList<T> };
export type BendMaybe<T> = { $: "None" } | { $: "Some"; value: T };

// ---------------------------------------------------------------------------
// Codec

export class BridgeError extends Error {
  constructor(readonly path: string, readonly problem: string, readonly value: unknown) {
    super(`${path}: ${problem}`);
    this.name = "BridgeError";
  }
}

/**
 * T is the app's TS type, B the Bend value. Both are invariant on purpose:
 * a mapping must match each side exactly, not just be assignable.
 */
export type Codec<T, B> = {
  /** Check an untrusted value shaped like T and build the Bend value. */
  readonly toBend: (v: unknown, path?: string) => B;
  /** Turn a Bend value (it came out of proven code) back into T. */
  readonly fromBend: (b: B) => T;
  /** One step of an encode, inside a larger value. Call `toBend`; codecs call this for their parts. */
  readonly encode: (v: unknown, at: At) => B;
  /** One step of a decode, inside a larger value. Call `fromBend`; codecs call this for their parts. */
  readonly decode: (b: B, at: At) => T;
  readonly __variance?: (t: T, b: B) => [T, B];
};

// Codec halves, for generic constraints and for storage: Codec itself is invariant in both sides.
/** Builds Bend values of type B. */
type Encodes<B> = { readonly toBend: (v: unknown, path?: string) => B };
/** Gives back TS values of type T. */
type Decodes<T> = { readonly fromBend: (b: never) => T };
/** A codec whose types were checked where it was made, as specs and bindings store it (a method parameter accepts every codec). */
type StoredCodec = { encode(v: unknown, at: At): unknown; decode(b: unknown, at: At): unknown };

/** A codec from its two steps; `toBend` and `fromBend` each start a fresh walk, so separate calls never share one. */
const codec = <T, B>(encode: (v: unknown, at: At) => B, decode: (b: B, at: At) => T): Codec<T, B> => ({
  encode,
  decode,
  toBend: (v, path = "$") => encode(v, begin("in", path)),
  fromBend: (b) => decode(b, begin("out", "$")),
});

export type TsOf<C> = C extends Decodes<infer T> ? T : never;
export type BendOf<C> = C extends Encodes<infer B> ? B : never;

const fail = (path: string, problem: string, value: unknown): never => {
  throw new BridgeError(path, problem, value);
};

/** Bend returned a value of another shape than the binding declares: the Bend def's type and its TS binding disagree. */
const wrongShape = (expected: string, b: unknown): never => {
  throw new Error(`bend-ts: Bend returned ${describe(b)} where ${expected} was expected (the Bend def's type doesn't match its binding; rebuild)`);
};
/** A Bend result outside the range its TS type promises. `bind` reports it as BendRuntimeError. */
class OutOfRange extends Error {}
const isNatValue = (b: unknown): b is number => typeof b === "number" && Number.isInteger(b) && b >= 0 && b <= NAT_MAX;
const isObjectValue = (b: unknown): b is object => typeof b === "object" && b !== null;

// ---------------------------------------------------------------------------
// Reading app values. Codecs read a JS value only through these, so a prototype,
// a getter, an overridden Map method, a cycle or very deep input is met here,
// once, and refused with its path. Nothing here runs app code.

/** Deepest nesting a value may have; deeper input is refused instead of overflowing the JS stack. */
export const MAX_DEPTH = 1000;

/**
 * Where one encode ("in") or decode ("out") is: the path for messages, the depth, and the
 * objects open on the current path. Each `toBend`/`fromBend` call starts its own.
 */
export type At = { readonly side: "in" | "out"; readonly path: string; readonly depth: number; readonly open: Set<object> };

const begin = (side: At["side"], path: string): At => ({ side, path, depth: 0, open: new Set() });
/** `at`, one key or index further along the path. */
const step = (at: At, suffix: string): At => ({ ...at, path: `${at.path}${suffix}` });

/** Run `read` with `v` open on the path: `v` inside itself is a cycle (Bend values are trees), and nesting stops at MAX_DEPTH. */
const inside = <R>(at: At, v: object, read: (at: At) => R): R => {
  if (at.open.has(v))
    return at.side === "in" ? fail(at.path, "this value contains itself (a cycle); Bend values can't", v) : wrongShape("a tree (this value contains itself)", v);
  if (at.depth >= MAX_DEPTH) {
    if (at.side === "in") return fail(at.path, `this value is nested deeper than ${MAX_DEPTH} levels, past what the bridge reads`, v);
    throw new OutOfRange(`a result nested deeper than ${MAX_DEPTH} levels is past what the bridge reads`);
  }
  at.open.add(v);
  try {
    return read({ ...at, depth: at.depth + 1 });
  } finally {
    at.open.delete(v);
  }
};

/** What an object holds at an own key: a data value, nothing (an inherited key counts as nothing), or a getter. */
type Slot = { readonly kind: "data"; readonly value: unknown } | { readonly kind: "absent"; readonly inherited: boolean } | { readonly kind: "getter" };
const slot = (v: object, k: string): Slot => {
  const d = Object.getOwnPropertyDescriptor(v, k);
  if (!d) return { kind: "absent", inherited: k in v };
  return "value" in d ? { kind: "data", value: d.value as unknown } : { kind: "getter" };
};
const GETTER = "is a getter; only plain data properties cross into Bend (a getter would run app code)";

/** The value at own key `k`, or undefined when the object has no own `k`. A getter is refused. */
const ownValue = (v: object, k: string, at: At): unknown => {
  const s = slot(v, k);
  return s.kind === "data" ? s.value : s.kind === "getter" ? fail(at.path, GETTER, v) : undefined;
};

/** Every own string key and its data value, hidden (non-enumerable) ones too. A symbol key or a getter is refused. */
const ownEntries = (v: object, at: At): [string, unknown][] =>
  Reflect.ownKeys(v).map((k) => {
    if (typeof k === "symbol") return fail(at.path, `has the symbol key ${String(k)}; a Bend Map has string keys only`, v);
    return [k, ownValue(v, k, step(at, `[${JSON.stringify(k)}]`))];
  });

/** An array's items by own index; a hole is undefined, never a value from Array.prototype. */
const ownItems = (v: readonly unknown[], at: At): unknown[] => Array.from({ length: v.length }, (_, i) => ownValue(v, String(i), step(at, `[${i}]`)));

/** A real Map's entries, read once with the built-in iterator, or undefined for anything else (including an object that only inherits from Map). */
const entriesOfMap = (v: unknown): [unknown, unknown][] | undefined => {
  if (!(v instanceof Map)) return undefined;
  try {
    // The built-in iterator, called on the Map: an own `entries` or `keys` on the app's Map can't change what crosses.
    const list: [unknown, unknown][] = [...Map.prototype.entries.call(v)];
    return list;
  } catch {
    return undefined;
  }
};

const describe = (v: unknown): string => {
  if (v === null) return "null";
  if (Array.isArray(v)) return "an array";
  switch (typeof v) {
    case "undefined": return "nothing (field missing)";
    case "string": return `string ${JSON.stringify(v)}`;
    case "object": {
      const proto: unknown = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) {
        const ctor = typeof proto === "object" ? slot(proto, "constructor") : undefined;
        const name = ctor?.kind === "data" && typeof ctor.value === "function" ? slot(ctor.value, "name") : undefined;
        return name?.kind === "data" && typeof name.value === "string" && name.value ? `a ${name.value}` : "a non-plain object";
      }
      return `an object with keys ${Object.keys(v).join(", ") || "(none)"}`;
    }
    case "function": return "a function";
    case "symbol": return `symbol ${v.toString()}`;
    case "number": case "boolean": case "bigint": return `${typeof v} ${String(v)}`;
  }
  return fail("$", "unsupported value", v);
};

// ---------------------------------------------------------------------------
// Numbers: TS has one `number`; Bend has three with different rules.

/** Largest Nat the compiled runtime carries; past it the program stops. */
export const NAT_MAX = 2 ** 48 - 1;
export const U32_MAX = 2 ** 32 - 1;

const integer = (kind: string, max: number): Codec<number, number> =>
  codec(
    (v, { path }) => {
      if (typeof v !== "number") return fail(path, `expected a ${kind} (number), got ${describe(v)}`, v);
      if (!Number.isInteger(v)) return fail(path, `expected a whole number for ${kind}, got ${v}`, v);
      if (v < 0 || v > max) return fail(path, `${kind} must be 0..${max}, got ${v}`, v);
      return v;
    },
    (b) => (isNatValue(b) && b <= max ? b : wrongShape(`a ${kind}`, b)),
  );

export const nat = (): Codec<Nat, number> => integer("Nat", NAT_MAX);
export const u32 = (): Codec<U32, number> => integer("U32", U32_MAX);
/** Rounded to single precision on the way in. */
export const f32 = (): Codec<F32, number> =>
  codec(
    (v, { path }) => (typeof v === "number" ? Math.fround(v) : fail(path, `expected an F32 (number), got ${describe(v)}`, v)),
    (b) => (typeof b === "number" ? b : wrongShape("an F32", b)),
  );

/** A UTF-16 surrogate with no partner. Bend reads strings by code point, and a lone \uDC00 is its marker for a packed Char, so such text would be misread. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** App text, TS -> Bend: every string crossing in (a field, an item, a map key) is checked here. */
const textIn = (v: string, path: string, what: string): string =>
  LONE_SURROGATE.test(v) ? fail(path, `${what} has a lone UTF-16 surrogate, so it isn't valid Unicode text (Bend reads strings by code point)`, v) : v;
/** Bend text, Bend -> TS: every string coming back (a String result, a map key) is checked here. */
const textOut = (b: unknown, what: string): string => {
  if (typeof b !== "string") return wrongShape(what, b);
  if (LONE_SURROGATE.test(b)) throw new OutOfRange(`${what} result holds a Char that isn't a Unicode character, so it has no JS text`);
  return b;
};

export const string = (): Codec<string, string> =>
  codec(
    (v, { path }) => (typeof v === "string" ? textIn(v, path, "this string") : fail(path, `expected a string, got ${describe(v)}`, v)),
    (b) => textOut(b, "a String"),
  );

export const bool = (): Codec<boolean, boolean> =>
  codec(
    (v, { path }) => (typeof v === "boolean" ? v : fail(path, `expected a boolean, got ${describe(v)}`, v)),
    (b) => (typeof b === "boolean" ? b : wrongShape("a Bool", b)),
  );

/** An ISO 8601 date or date-time with real field ranges (`2026-12-20`, `2026-12-20T10:00:00.000Z`, and the expanded `+010000-01-01T00:00:00.000Z` that Date.toISOString writes past 9999). */
const ISO_DATE = /^(\d{4}|\+\d{6})-(\d{2})-(\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;
/** A date string's milliseconds, or NaN unless it is ISO and its day exists (Date.parse turns 2025-02-29 into March 1). */
const isoMs = (s: string): number => {
  const m = ISO_DATE.exec(s);
  if (!m) return NaN;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = new Date(0);
  day.setUTCFullYear(y, mo - 1, d);
  return day.getUTCFullYear() === y && day.getUTCMonth() === mo - 1 && day.getUTCDate() === d ? Date.parse(s) : NaN;
};
/** A Date's own timestamp (not an overridable getTime), or NaN for anything that isn't a Date. */
const dateMs = (v: object): number => {
  try {
    return Date.prototype.getTime.call(v);
  } catch {
    return NaN;
  }
};

/** TS `Date` <-> Bend `Nat` (milliseconds since 1970-01-01 UTC). */
export const date = (): Codec<Date, number> =>
  codec(
    (v, { path }) => {
      const ms = typeof v === "string" ? isoMs(v) : typeof v === "object" && v !== null ? dateMs(v) : NaN;
      if (Number.isNaN(ms)) return fail(path, `expected a Date or ISO date string, got ${describe(v)}`, v);
      if (ms < 0) return fail(path, `dates before 1970 cannot be a Bend Nat, got ${new Date(ms).toISOString()}`, v);
      if (ms > NAT_MAX) return fail(path, `dates after ${new Date(NAT_MAX).toISOString()} cannot be a Bend Nat, got ${new Date(ms).toISOString()}`, v);
      return ms;
    },
    (b) => (isNatValue(b) ? new Date(b) : wrongShape("a Nat of milliseconds", b)),
  );

/** Refer to a codec defined later (recursive and mutually recursive types). */
export const lazy = <T, B>(get: () => Codec<T, B>): Codec<T, B> =>
  codec(
    (v, at) => get().encode(v, at),
    (b, at) => get().decode(b, at),
  );

/** TS string literal union `"a" | "b"`, or an enum of strings, <-> Bend constructors with no fields. */
export const enumOf =
  <T extends string, B extends Ctor>() =>
  <const S extends Readonly<Record<T, B["$"]>>>(
    spec: S &
      ([Exclude<B["$"], S[keyof S]>] extends [never] ? unknown : { "ERROR: these Bend constructors have no TS value": Exclude<B["$"], S[keyof S]> }) &
      Stale<Exclude<keyof S, `${T}`>, "these values are"> &
      Stale<Exclude<T, keyof S>, "these TS values have no Bend constructor; the type is wider than this spec">,
  ): Codec<T, B> => {
    const toCtor = spec as unknown as Record<string, string>;
    const toTs = new Map(Object.entries(toCtor).map(([k, c]) => [c, k]));
    const values = Object.keys(toCtor);
    return codec(
      (v, { path }) =>
        typeof v === "string" && Object.hasOwn(toCtor, v)
          ? ({ $: toCtor[v] } as B)
          : fail(path, `expected one of ${values.map((x) => JSON.stringify(x)).join(", ")}, got ${describe(v)}`, v),
      (b) => {
        if (!isObjectValue(b)) return wrongShape("an enum", b);
        const t = toTs.get(b.$);
        if (t === undefined) return wrongShape("a known enum constructor", b);
        return t as T;
      },
    );
  };

// ---------------------------------------------------------------------------
// Containers: plain JS arrays and null/undefined, not Bend's linked shapes.

/** TS `T[]` <-> Bend `List<B>`. */
export const array = <T, B>(item: Codec<T, B>): Codec<T[], BendList<B>> =>
  codec(
    (v, at) => {
      if (!Array.isArray(v)) return fail(at.path, `expected an array, got ${describe(v)}`, v);
      return inside(at, v, (at) => {
        const items = ownItems(v, at);
        let out: BendList<B> = { $: "Nil" };
        for (let i = items.length - 1; i >= 0; i--) out = { $: "Con", head: item.encode(items[i], step(at, `[${i}]`)), tail: out };
        return out;
      });
    },
    (b, at) => {
      if (!isObjectValue(b)) return wrongShape("a List", b);
      return inside(at, b, (at) => {
        const out: T[] = [];
        const seen = new Set<object>();
        let l: BendList<B> = b;
        for (; isObjectValue(l) && l.$ === "Con"; l = l.tail) {
          if (seen.has(l)) return wrongShape("a List (this one loops back on itself)", l);
          seen.add(l);
          out.push(item.decode(l.head, step(at, `[${out.length}]`)));
        }
        if (!isObjectValue(l) || l.$ !== "Nil") wrongShape("a List", l);
        return out;
      });
    },
  );

/** TS `readonly T[]` <-> Bend `List<B>`. */
export const readonly_array = <T, B>(item: Codec<T, B>): Codec<readonly T[], BendList<B>> => {
  const a = array(item);
  return codec<readonly T[], BendList<B>>(a.encode, a.decode);
};

/** TS `T | null` <-> Bend `Maybe<B>`. A missing value (undefined) is refused: the field is required. */
export const nullable = <T, B>(inner: Codec<T, B>): Codec<T | null, BendMaybe<B>> => maybe(inner, (v) => v === null, null);

/** TS optional `T | undefined` (e.g. `x?: T`) <-> Bend `Maybe<B>`. An explicit null is refused. */
export const optional = <T, B>(inner: Codec<T, B>): Codec<T | undefined, BendMaybe<B>> => maybe(inner, (v) => v === undefined, undefined);

/** TS `x?: T | null`: either absence crosses as Bend `None`, which comes back as `null`. */
export const nullish = <T, B>(inner: Codec<T, B>): Codec<T | null | undefined, BendMaybe<B>> => maybe<T, B, null | undefined>(inner, (v) => v === null || v === undefined, null);

/** TS "no value" (as `none` tells it) <-> Bend `None`; any other value is `Some`. `nothing` is what `None` reads back as. */
function maybe<T, B, N extends null | undefined>(inner: Codec<T, B>, none: (v: unknown) => boolean, nothing: N): Codec<T | N, BendMaybe<B>> {
  return codec(
    (v, at) => (none(v) ? { $: "None" } : { $: "Some", value: inner.encode(v, at) }),
    (b, at) => {
      if (!isObjectValue(b)) return wrongShape("a Maybe", b);
      if (b.$ === "None") return nothing;
      return b.$ === "Some" ? inside(at, b, (at) => inner.decode(b.value, at)) : wrongShape("a Maybe", b);
    },
  );
}

// ---------------------------------------------------------------------------
// Data types: your tagged unions and plain objects <-> Bend constructors.

type Ctor = { $: string };
type CtorOf<B extends Ctor, N> = Extract<B, { $: N }>;
type BendFieldsOf<BC> = Exclude<keyof BC, "$">;

/** A tsc error naming spec keys the TS type no longer has: the generated file is older than your types (rebuild). */
type Stale<Keys, What extends string> = [Keys] extends [never] ? unknown : Record<`ERROR: ${What} not in the TS type (rebuild)`, Keys>;
type FieldKeys<C> = C extends { fields: infer F } ? keyof F : never;

/** Whether TS key F is optional (`x?:`). Compared with its required form, not with `{}`: `{}` has Object's `toString`, so `toString?:` would read as required. */
type IsOptional<TC, F extends keyof TC> = [Pick<TC, F>] extends [Required<Pick<TC, F>>] ? false : true;
/** One TS field: which Bend field it becomes, and how. A TS `x?:` key says so with "optional", so tsc catches a stale spec. */
type FieldFor<TV, BC, Opt extends boolean> = {
  [BF in BendFieldsOf<BC>]: Opt extends true ? readonly [BF, Codec<TV, BC[BF]>, "optional"] : readonly [BF, Codec<TV, BC[BF]>];
}[BendFieldsOf<BC>];

type FieldsFor<TC, BC, K extends PropertyKey> = [Exclude<keyof TC, K>] extends [never]
  ? { readonly fields?: Record<string, never> }
  : { readonly fields: { readonly [F in Exclude<keyof TC, K>]-?: FieldFor<TC[F], BC, IsOptional<TC, F>> } };

/** One TS case: which Bend constructor it is, and its fields. */
type CaseFor<TC, B extends Ctor, K extends PropertyKey> = {
  [N in B["$"]]: { readonly ctor: N } & FieldsFor<TC, CtorOf<B, N>, K>;
}[B["$"]];

/** The literals a tag field K holds, as a spec's keys spell them: `"true"` for `true`. */
type TagNames<T, K extends keyof T> = `${T[K] & (string | boolean)}`;
/** The member of T whose tag is spelled N. */
type Variant<T, K extends keyof T, N> = T extends Record<K, infer V extends string | boolean> ? (`${V}` extends N ? T : never) : never;
/** A case whose tag is a boolean says so, since its key can't. */
type TagFor<V> = V extends boolean ? { readonly tag: V } : { readonly tag?: never };

type UnionSpec<T, B extends Ctor, K extends keyof T> = {
  readonly [N in TagNames<T, K>]: TagFor<Variant<T, K, N>[K]> & CaseFor<Variant<T, K, N>, B, K>;
};

// Coverage the type system can check on the inferred spec:
type CtorsUsed<S> = { [V in keyof S]: S[V] extends { ctor: infer N } ? N : never }[keyof S];
type BendFieldsUsed<C> = C extends { fields: infer F }
  ? { [k in keyof F]: F[k] extends readonly [infer BF, ...unknown[]] ? BF : never }[keyof F]
  : never;
type FieldGaps<B extends Ctor, S> = {
  [V in keyof S]: S[V] extends { ctor: infer N } ? Exclude<BendFieldsOf<CtorOf<B, N>>, BendFieldsUsed<S[V]>> : never;
}[keyof S];
type CtorsCovered<B extends Ctor, S> = [Exclude<B["$"], CtorsUsed<S>>] extends [never]
  ? unknown
  : { "ERROR: these Bend constructors have no TS case": Exclude<B["$"], CtorsUsed<S>> };
type Covered<B extends Ctor, S> = CtorsCovered<B, S> &
  ([FieldGaps<B, S>] extends [never] ? unknown : { "ERROR: these Bend fields are never filled": FieldGaps<B, S> });

type RuntimeField = readonly [string, StoredCodec] | readonly [string, StoredCodec, "optional"];
type RuntimeCase = { tag?: boolean; ctor: string; fields?: Record<string, RuntimeField> };

/** Set an own property, so a key like "__proto__" is ordinary data, never the prototype. */
const setOwn = (o: object, k: string, v: unknown): void => {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
};
/** A case's fields, TS -> Bend, read as own data. A required key must be the object's own (its value may still be undefined, if the type allows). */
const encodeFields = (v: object, c: RuntimeCase, at: At, out: object): void => {
  for (const [tsField, [bendField, field, optional]] of Object.entries(c.fields ?? {})) {
    const here = step(at, `.${tsField}`);
    const s = slot(v, tsField);
    if (s.kind === "getter") fail(here.path, GETTER, v);
    if (s.kind === "absent" && !optional)
      fail(here.path, s.inherited ? "required field is missing (it is inherited; only the object's own data properties cross)" : "required field is missing", undefined);
    setOwn(out, bendField, field.encode(s.kind === "data" ? s.value : undefined, here));
  }
};
/** A case's fields, Bend -> TS. An optional key that comes back undefined is left out; a required one is always set. */
const decodeFields = (b: object, c: RuntimeCase, at: At, out: object): void => {
  for (const [tsField, [bendField, field, optional]] of Object.entries(c.fields ?? {})) {
    const x = field.decode((b as Record<string, unknown>)[bendField], step(at, `.${tsField}`));
    if (!optional || x !== undefined) setOwn(out, tsField, x);
  }
};
/** Check that `v` can hold fields: an object, not an array. */
const fieldsOf = (v: unknown, at: At): object => (typeof v !== "object" || v === null || Array.isArray(v) ? fail(at.path, `expected an object, got ${describe(v)}`, v) : v);

/**
 * Map a TS discriminated union onto a Bend data type.
 *
 *   union<PaymentState, Payment>()("status", {
 *     paid: { ctor: "Paid", fields: { amountCents: ["amount", nat()] } },
 *     ...
 *   })
 *
 * A boolean tag's case is keyed by its name and holds the boolean: `true: { tag: true, ctor: "Paid" }`.
 *
 * tsc requires: every TS tag has a case, every Bend constructor is used,
 * every Bend field is filled, and each field codec matches both field types.
 */
export const union =
  <T, B extends Ctor>() =>
  <K extends keyof T & string, const S extends UnionSpec<T, B, K>>(tagKey: K, spec: S & Covered<B, S> & Stale<Exclude<keyof S, TagNames<T, K>>, "these tags are"> & Stale<{ [V in keyof S]: Exclude<FieldKeys<S[V]>, keyof Variant<T, K, V>> }[keyof S], "these fields are">): Codec<T, B> => {
    const byTag = new Map<unknown, RuntimeCase>(Object.entries(spec as unknown as Record<string, RuntimeCase>).map(([name, c]) => [c.tag ?? name, c]));
    const byCtor = new Map<string, [unknown, RuntimeCase]>();
    for (const [tag, c] of byTag) {
      const other = byCtor.get(c.ctor);
      if (other) throw new Error(`bridge: TS tags ${JSON.stringify(other[0])} and ${JSON.stringify(tag)} both map to Bend ${c.ctor}`);
      byCtor.set(c.ctor, [tag, c]);
    }
    const tags = [...byTag.keys()].map((tag) => JSON.stringify(tag)).join(", ");
    return codec(
      (v, at) => {
        const o = fieldsOf(v, at);
        const tagAt = step(at, `.${tagKey}`);
        const tag = ownValue(o, tagKey, tagAt);
        const c = byTag.get(tag);
        if (!c) return fail(tagAt.path, `expected one of ${tags}, got ${describe(tag)}`, tag);
        return inside(at, o, (at) => {
          const out: Record<string, unknown> = { $: c.ctor };
          encodeFields(o, c, at, out);
          return out as B;
        });
      },
      (b, at) => {
        if (!isObjectValue(b)) return wrongShape("a union", b);
        const hit = byCtor.get(b.$);
        if (!hit) return wrongShape("a known union constructor", b);
        const [tag, c] = hit;
        return inside(at, b, (at) => {
          const out: Record<string, unknown> = {};
          setOwn(out, tagKey, tag);
          decodeFields(b, c, at, out);
          return out as T;
        });
      },
    );
  };

/** Map a plain TS object type (no tag) onto a single-constructor Bend type. */
export const record =
  <T, B extends Ctor>() =>
  <const S extends CaseFor<T, B, never>>(spec: S & Covered<B, { only: S }> & Stale<Exclude<FieldKeys<S>, keyof T>, "these fields are">): Codec<T, B> => {
    const c = spec as unknown as RuntimeCase;
    return codec(
      (v, at) => {
        const o = fieldsOf(v, at);
        return inside(at, o, (at) => {
          const out: Record<string, unknown> = { $: c.ctor };
          encodeFields(o, c, at, out);
          return out as B;
        });
      },
      (b, at) => {
        if (!isObjectValue(b) || b.$ !== c.ctor) return wrongShape(c.ctor, b);
        return inside(at, b, (at) => {
          const out: Record<string, unknown> = {};
          decodeFields(b, c, at, out);
          return out as T;
        });
      },
    );
  };

/** What `typeof` answers for a plain value of type T. */
type PlainName<T> = T extends string ? "string" : T extends number ? "number" : T extends boolean ? "boolean" : never;
/** The part of T that `typeof` answers N for. */
type PlainPart<T, N> = T extends unknown ? (PlainName<T> extends N ? T : never) : never;
/** One plain value: which Bend constructor holds it, and the codec of the value itself. */
type PlainCase<TV, B extends Ctor> = { [N in B["$"]]: CtorOf<B, N> extends { value: infer BV } ? { readonly ctor: N; readonly value: Codec<TV, BV> } : never }[B["$"]];
type EitherSpec<T, B extends Ctor> = { readonly [N in PlainName<T>]: PlainCase<PlainPart<T, N>, B> };
type RuntimePlain = { readonly ctor: string; readonly value: StoredCodec };

/**
 * Map a union of plain values, which TS holds bare, onto a Bend data type with a constructor around each.
 *
 *   either<string | Nat, Label>()({ string: { ctor: "LabelString", value: string() }, number: { ctor: "LabelNumber", value: nat() } })
 *
 * tsc requires a case for each plain value of T, and that every Bend constructor is used.
 */
export const either =
  <T extends string | number | boolean, B extends Ctor>() =>
  <const S extends EitherSpec<T, B>>(spec: S & CtorsCovered<B, S> & Stale<Exclude<keyof S, PlainName<T>>, "these plain values are">): Codec<T, B> => {
    const byType = new Map(Object.entries(spec as unknown as Record<string, RuntimePlain>));
    const byCtor = new Map([...byType.values()].map((c) => [c.ctor, c]));
    const types = [...byType.keys()].join(" or ");
    return codec(
      (v, at) => {
        const c = byType.get(typeof v);
        return c ? ({ $: c.ctor, value: c.value.encode(v, at) } as unknown as B) : fail(at.path, `expected a ${types}, got ${describe(v)}`, v);
      },
      (b, at) => {
        const c = isObjectValue(b) ? byCtor.get(b.$) : undefined;
        return c ? (c.value.decode((b as unknown as { readonly value: unknown }).value, at) as T) : wrongShape("one of several plain values", b);
      },
    );
  };

// ---------------------------------------------------------------------------
// Functions: wrap a proven Bend def so it takes and returns your TS types.

/**
 * bind("replay", Core.replay, [array(PaymentEvent), PaymentState], PaymentState)
 * gives (events: PaymentEvent[], state: PaymentState) => PaymentState.
 * tsc checks each codec's Bend side against the def's declared parameter.
 */
export const bind = <
  P extends readonly unknown[],
  R,
  const A extends { readonly [I in keyof P]: Encodes<P[I]> } & readonly unknown[],
  C extends { readonly fromBend: (b: R) => unknown },
>(
  name: string,
  f: (...args: P) => R,
  args: A,
  ret: C,
): ((...args: { -readonly [I in keyof P]: TsOf<A[I]> }) => TsOf<C>) => {
  const codecs = args as unknown as readonly StoredCodec[];
  return ((...xs: unknown[]) => {
    if (xs.length !== codecs.length) throw new BridgeError(name, `expected ${codecs.length} arguments, got ${xs.length}`, xs);
    const bendArgs = codecs.map((c, i) => c.encode(xs[i], begin("in", `${name}(arg ${i})`)));
    let out: R;
    try {
      out = (f as unknown as (...a: unknown[]) => R)(...bendArgs);
    } catch (e) {
      // Bend's runtime stops by throwing a string (e.g. a Nat past 2^48-1): the inputs were valid,
      // so it means a result too big for Bend's numbers, never a wrong answer. Anything else
      // (an Error from the compiled module or the bridge) is a fault, not a Bend stop, and goes up as it is.
      if (typeof e === "string") throw new BendRuntimeError(name, e, e);
      throw e;
    }
    try {
      return ret.fromBend(out);
    } catch (e) {
      if (e instanceof OutOfRange) throw new BendRuntimeError(name, e.message, out);
      throw e;
    }
  }) as never;
};

/** The proven Bend code stopped instead of returning (it never returns a wrong value). */
export class BendRuntimeError extends Error {
  constructor(readonly fn: string, readonly reason: string, readonly raw: unknown) {
    super(`${fn}: Bend stopped: ${reason.replace(/^bend: /, "")}`);
    this.name = "BendRuntimeError";
  }
}

// ---------------------------------------------------------------------------
// Int: a signed whole number. Bend's Base has none; bend-ts ships int.bend.

/**
 * A whole number from -(2^48-1) to 2^48-1. Bend type `Int` from bend-ts's int.bend.
 * The range is symmetric so Int arithmetic never needs a Nat past Bend's 2^48-1;
 * a result outside the range stops the program (it never wraps).
 */
export type Int = number & { readonly __bend?: "Int" };
export type BendInt = { $: "IntPos"; n: number } | { $: "IntNeg"; n: number };


export const int = (): Codec<Int, BendInt> =>
  codec(
    (v, { path }): BendInt => {
      if (typeof v !== "number") return fail(path, `expected an Int (number), got ${describe(v)}`, v);
      if (!Number.isInteger(v)) return fail(path, `expected a whole number for Int, got ${v}`, v);
      if (v < -NAT_MAX || v > NAT_MAX) return fail(path, `Int must be ${-NAT_MAX}..${NAT_MAX}, got ${v}`, v);
      return v >= 0 ? { $: "IntPos", n: v === 0 ? 0 : v } : { $: "IntNeg", n: -v - 1 }; // -0 becomes 0
    },
    (b: BendInt): Int => {
      if (!isObjectValue(b) || (b.$ !== "IntPos" && b.$ !== "IntNeg") || !isNatValue(b.n)) return wrongShape("an Int", b);
      const v = b.$ === "IntPos" ? b.n : -b.n - 1;
      if (v < -NAT_MAX) throw new OutOfRange(`an Int result ${v} is past ${-NAT_MAX}`);
      return v;
    },
  );

// ---------------------------------------------------------------------------
// Tuples: TS [A, B, ...] <-> a generated Bend record {v0, v1, ...}.

export const tuple =
  <T extends readonly unknown[], B extends Ctor>() =>
  (ctor: B["$"], items: { readonly [I in keyof T]: Codec<T[I], B[`v${I & string}` & keyof B]> }): Codec<T, B> => {
    const codecs = items as unknown as readonly StoredCodec[];
    return codec(
      (v, at) => {
        if (!Array.isArray(v)) return fail(at.path, `expected a ${codecs.length}-item array, got ${describe(v)}`, v);
        if (v.length !== codecs.length) return fail(at.path, `expected exactly ${codecs.length} items, got ${v.length}`, v);
        return inside(at, v, (at) => {
          const items = ownItems(v, at);
          const out: Record<string, unknown> = { $: ctor };
          codecs.forEach((c, i) => setOwn(out, `v${i}`, c.encode(items[i], step(at, `[${i}]`))));
          return out as B;
        });
      },
      (b, at) => {
        if (!isObjectValue(b) || b.$ !== ctor) return wrongShape(ctor, b);
        return inside(at, b, (at) => codecs.map((c, i) => c.decode((b as Record<string, unknown>)[`v${i}`], step(at, `[${i}]`))) as unknown as T);
      },
    );
  };

// ---------------------------------------------------------------------------
// Maps: Record<string, V> / Map<string, V> <-> Bend Map<V> (string keys).
// Built by Bend's own Map.from_list (a builder compiled from the Bend types file), so Bend's
// Map invariants hold; read back by walking the map's leaves.

export type BendMap<V> = { $: "MTip" } | { $: "MLeaf"; key: string; val: V } | { $: "MNode"; pos: number; lo: BendMap<V>; hi: BendMap<V> };

/** One builder per map value type, compiled from the Bend types file (`bendts.map_fromN`). */
export type MapBuilder = (kvs: BendList<{ $: "Tuple"; fst: string; snd: unknown }>) => unknown;

/** Entries -> a Bend Map, built by Bend's own Map.from_list. Every key is checked as text. */
const mapToBend = <V, BV>(entries: readonly (readonly [string, unknown])[], value: Codec<V, BV>, build: MapBuilder, at: At): BendMap<BV> => {
  let list: BendList<{ $: "Tuple"; fst: string; snd: BV }> = { $: "Nil" };
  for (let i = entries.length - 1; i >= 0; i--) {
    const [k, raw] = entries[i]!;
    textIn(k, `${at.path}.keys`, `the key ${JSON.stringify(k)}`);
    list = { $: "Con", head: { $: "Tuple", fst: k, snd: value.encode(raw, step(at, `[${JSON.stringify(k)}]`)) }, tail: list };
  }
  return build(list) as BendMap<BV>;
};

/** A Bend Map's leaves, key and decoded value, walked without recursion; a node seen twice is malformed, and every key is checked as text. */
const mapFromBend = <V, BV>(m: BendMap<BV>, value: Codec<V, BV>, at: At): [string, V][] =>
  inside(at, m, (at) => {
    const out: [string, V][] = [];
    const seen = new Set<object>();
    const stack: BendMap<BV>[] = [m];
    while (stack.length) {
      const n = stack.pop()!;
      if (!isObjectValue(n)) return wrongShape("a Map", n);
      if (seen.has(n)) return wrongShape("a Map (a node of it appears twice)", n);
      seen.add(n);
      if (n.$ === "MLeaf") {
        const k = textOut(n.key, "a Map key");
        out.push([k, value.decode(n.val, step(at, `[${JSON.stringify(k)}]`))]);
      } else if (n.$ === "MNode") stack.push(n.hi, n.lo);
      else if (n.$ !== "MTip") return wrongShape("a Map", n);
    }
    return out;
  });

/** TS `Record<string, V>` / `{ [k: string]: V }` <-> Bend `Map<V>`. Every own key crosses, hidden ones too. */
export const record_map = <V, BV>(value: Codec<V, BV>, build: MapBuilder): Codec<Record<string, V>, BendMap<BV>> =>
  codec(
    (v, at) => {
      const proto: unknown = typeof v === "object" && v !== null ? Object.getPrototypeOf(v) : undefined;
      if (typeof v !== "object" || v === null || (proto !== Object.prototype && proto !== null)) return fail(at.path, `expected a plain object of string keys, got ${describe(v)}`, v);
      return inside(at, v, (at) => mapToBend(ownEntries(v, at), value, build, at));
    },
    (b, at) => {
      const out: Record<string, V> = {};
      for (const [k, x] of mapFromBend(b, value, at)) setOwn(out, k, x);
      return out;
    },
  );

/** TS `Map<string, V>` <-> Bend `Map<V>`. The entries are read once, with the built-in Map iterator. */
export const js_map = <V, BV>(value: Codec<V, BV>, build: MapBuilder): Codec<Map<string, V>, BendMap<BV>> =>
  codec(
    (v, at) => {
      const entries = entriesOfMap(v);
      if (!entries || typeof v !== "object" || v === null) return fail(at.path, `expected a Map, got ${describe(v)}`, v);
      const keyed: [string, unknown][] = [];
      for (const [k, x] of entries) {
        if (typeof k !== "string") return fail(`${at.path}.keys`, `Map keys must be strings, got ${describe(k)}`, k);
        keyed.push([k, x]);
      }
      return inside(at, v, (at) => mapToBend(keyed, value, build, at));
    },
    (b, at) => new Map(mapFromBend(b, value, at)),
  );

/** The value type of a Map or Record type, for generated code. */
export type MapValue<M> = M extends ReadonlyMap<string, infer V> ? V : M extends Record<string, infer V> ? V : never;

// ---------------------------------------------------------------------------
// Laws in TypeScript (see laws.ts)
export { eq, implies, isLaw, law, throws, type Claim, type Law, type Outcome } from "./laws.ts";
