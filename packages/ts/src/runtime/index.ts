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
  readonly __variance?: (t: T, b: B) => [T, B];
};

// Codec halves, for generic constraints and for storage: Codec itself is invariant in both sides.
/** Builds Bend values of type B. */
type Encodes<B> = { readonly toBend: (v: unknown, path?: string) => B };
/** Gives back TS values of type T. */
type Decodes<T> = { readonly fromBend: (b: never) => T };
/** A codec whose types were checked where it was made, as specs and bindings store it (a method parameter accepts every codec). */
type StoredCodec = { toBend(v: unknown, path?: string): unknown; fromBend(b: unknown): unknown };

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

const describe = (v: unknown): string => {
  if (v === null) return "null";
  if (Array.isArray(v)) return "an array";
  switch (typeof v) {
    case "undefined": return "nothing (field missing)";
    case "string": return `string ${JSON.stringify(v)}`;
    case "object": {
      const proto: unknown = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) {
        const name = (v as { constructor?: { name?: string } }).constructor?.name;
        return name ? `a ${name}` : "a non-plain object";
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

const integer = (kind: string, max: number): Codec<number, number> => ({
  toBend: (v, path = "$") => {
    if (typeof v !== "number") return fail(path, `expected a ${kind} (number), got ${describe(v)}`, v);
    if (!Number.isInteger(v)) return fail(path, `expected a whole number for ${kind}, got ${v}`, v);
    if (v < 0 || v > max) return fail(path, `${kind} must be 0..${max}, got ${v}`, v);
    return v;
  },
  fromBend: (b) => (isNatValue(b) && b <= max ? b : wrongShape(`a ${kind}`, b)),
});

export const nat = (): Codec<Nat, number> => integer("Nat", NAT_MAX);
export const u32 = (): Codec<U32, number> => integer("U32", U32_MAX);
/** Rounded to single precision on the way in. */
export const f32 = (): Codec<F32, number> => ({
  toBend: (v, path = "$") => (typeof v === "number" ? Math.fround(v) : fail(path, `expected an F32 (number), got ${describe(v)}`, v)),
  fromBend: (b) => (typeof b === "number" ? b : wrongShape("an F32", b)),
});

/** A UTF-16 surrogate with no partner. Bend reads strings by code point, and a lone \uDC00 is its marker for a packed Char, so such text would be misread. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export const string = (): Codec<string, string> => ({
  toBend: (v, path = "$") =>
    typeof v !== "string"
      ? fail(path, `expected a string, got ${describe(v)}`, v)
      : LONE_SURROGATE.test(v)
        ? fail(path, "this string has a lone UTF-16 surrogate, so it isn't valid Unicode text (Bend reads strings by code point)", v)
        : v,
  fromBend: (b) => {
    if (typeof b !== "string") return wrongShape("a String", b);
    if (LONE_SURROGATE.test(b)) throw new OutOfRange("a String result holds a Char that isn't a Unicode character, so it has no JS text");
    return b;
  },
});

export const bool = (): Codec<boolean, boolean> => ({
  toBend: (v, path = "$") => (typeof v === "boolean" ? v : fail(path, `expected a boolean, got ${describe(v)}`, v)),
  fromBend: (b) => (typeof b === "boolean" ? b : wrongShape("a Bool", b)),
});

/** An ISO 8601 date or date-time with real field ranges (`2026-12-20`, `2026-12-20T10:00:00.000Z`). */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;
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
export const date = (): Codec<Date, number> => ({
  toBend: (v, path = "$") => {
    const ms = typeof v === "string" ? isoMs(v) : typeof v === "object" && v !== null ? dateMs(v) : NaN;
    if (Number.isNaN(ms)) return fail(path, `expected a Date or ISO date string, got ${describe(v)}`, v);
    if (ms < 0) return fail(path, `dates before 1970 cannot be a Bend Nat, got ${new Date(ms).toISOString()}`, v);
    if (ms > NAT_MAX) return fail(path, `dates after ${new Date(NAT_MAX).toISOString()} cannot be a Bend Nat, got ${new Date(ms).toISOString()}`, v);
    return ms;
  },
  fromBend: (b) => (isNatValue(b) ? new Date(b) : wrongShape("a Nat of milliseconds", b)),
});

/** Refer to a codec defined later (recursive and mutually recursive types). */
export const lazy = <T, B>(get: () => Codec<T, B>): Codec<T, B> => ({
  toBend: (v, path) => get().toBend(v, path),
  fromBend: (b) => get().fromBend(b),
});

/** TS string literal union `"a" | "b"` <-> Bend constructors with no fields. */
export const enumOf =
  <T extends string, B extends Ctor>() =>
  <const S extends Readonly<Record<T, B["$"]>>>(
    spec: S & ([Exclude<B["$"], S[keyof S]>] extends [never] ? unknown : { "ERROR: these Bend constructors have no TS value": Exclude<B["$"], S[keyof S]> }) & Stale<Exclude<keyof S, T>, "these values are">,
  ): Codec<T, B> => {
    const toCtor = spec as unknown as Record<string, string>;
    const toTs = new Map(Object.entries(toCtor).map(([k, c]) => [c, k]));
    const values = Object.keys(toCtor);
    return {
      toBend: (v, path = "$") =>
        typeof v === "string" && Object.hasOwn(toCtor, v)
          ? ({ $: toCtor[v] } as B)
          : fail(path, `expected one of ${values.map((x) => JSON.stringify(x)).join(", ")}, got ${describe(v)}`, v),
      fromBend: (b) => {
        if (!isObjectValue(b)) return wrongShape("an enum", b);
        const t = toTs.get(b.$);
        if (t === undefined) return wrongShape("a known enum constructor", b);
        return t as T;
      },
    };
  };

// The objects being encoded right now, on the current path. Encoding is synchronous, so one set serves every call.
const encoding = new Set<object>();
/** Encode `v` once on this path: a value that contains itself has no Bend form (Bend values are trees). */
const visit = <R>(v: object, path: string, encode: () => R): R => {
  if (encoding.has(v)) return fail(path, "this value contains itself (a cycle); Bend values can't", v);
  encoding.add(v);
  try {
    return encode();
  } finally {
    encoding.delete(v);
  }
};

// ---------------------------------------------------------------------------
// Containers: plain JS arrays and null/undefined, not Bend's linked shapes.

/** TS `T[]` <-> Bend `List<B>`. */
export const array = <T, B>(item: Codec<T, B>): Codec<T[], BendList<B>> => ({
  toBend: (v, path = "$") => {
    if (!Array.isArray(v)) return fail(path, `expected an array, got ${describe(v)}`, v);
    let out: BendList<B> = { $: "Nil" };
    return visit(v, path, () => {
      for (let i = v.length - 1; i >= 0; i--) out = { $: "Con", head: item.toBend(v[i], `${path}[${i}]`), tail: out };
      return out;
    });
  },
  fromBend: (b) => {
    if (!isObjectValue(b)) return wrongShape("a List", b);
    const out: T[] = [];
    let l: BendList<B> = b;
    for (; isObjectValue(l) && l.$ === "Con"; l = l.tail) out.push(item.fromBend(l.head));
    if (!isObjectValue(l) || l.$ !== "Nil") wrongShape("a List", l);
    return out;
  },
});

/** TS `readonly T[]` <-> Bend `List<B>`. */
export const readonly_array = <T, B>(item: Codec<T, B>): Codec<readonly T[], BendList<B>> => {
  const a = array(item);
  return { toBend: a.toBend, fromBend: a.fromBend };
};

/** TS `T | null` <-> Bend `Maybe<B>`. A missing value (undefined) is refused: the field is required. */
export const nullable = <T, B>(inner: Codec<T, B>): Codec<T | null, BendMaybe<B>> => ({
  toBend: (v, path = "$") => (v === null ? { $: "None" } : { $: "Some", value: inner.toBend(v, path) }),
  fromBend: (b) => (!isObjectValue(b) ? wrongShape("a Maybe", b) : b.$ === "Some" ? inner.fromBend(b.value) : b.$ === "None" ? null : wrongShape("a Maybe", b)),
});

/** TS optional `T | undefined` (e.g. `x?: T`) <-> Bend `Maybe<B>`. An explicit null is refused. */
export const optional = <T, B>(inner: Codec<T, B>): Codec<T | undefined, BendMaybe<B>> => ({
  toBend: (v, path = "$") => (v === undefined ? { $: "None" } : { $: "Some", value: inner.toBend(v, path) }),
  fromBend: (b) => (!isObjectValue(b) ? wrongShape("a Maybe", b) : b.$ === "Some" ? inner.fromBend(b.value) : b.$ === "None" ? undefined : wrongShape("a Maybe", b)),
});

/** TS `x?: T | null`: either absence crosses as Bend `None`, which comes back as `null`. */
export const nullish = <T, B>(inner: Codec<T, B>): Codec<T | null | undefined, BendMaybe<B>> => ({
  toBend: (v, path = "$") => (v === null || v === undefined ? { $: "None" } : { $: "Some", value: inner.toBend(v, path) }),
  fromBend: (b) => (!isObjectValue(b) ? wrongShape("a Maybe", b) : b.$ === "Some" ? inner.fromBend(b.value) : b.$ === "None" ? null : wrongShape("a Maybe", b)),
});

// ---------------------------------------------------------------------------
// Data types: your tagged unions and plain objects <-> Bend constructors.

type Ctor = { $: string };
type CtorOf<B extends Ctor, N> = Extract<B, { $: N }>;
type BendFieldsOf<BC> = Exclude<keyof BC, "$">;

/** A tsc error naming spec keys the TS type no longer has: the generated file is older than your types (rebuild). */
type Stale<Keys, What extends string> = [Keys] extends [never] ? unknown : Record<`ERROR: ${What} not in the TS type (rebuild)`, Keys>;
type FieldKeys<C> = C extends { fields: infer F } ? keyof F : never;

type IsOptional<TC, F extends keyof TC> = Record<never, never> extends Pick<TC, F> ? true : false;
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

type Variant<T, K extends keyof T, V> = Extract<T, Record<K, V>>;

type UnionSpec<T, B extends Ctor, K extends keyof T> = {
  readonly [V in T[K] & string]: CaseFor<Variant<T, K, V>, B, K>;
};

// Coverage the type system can check on the inferred spec:
type CtorsUsed<S> = { [V in keyof S]: S[V] extends { ctor: infer N } ? N : never }[keyof S];
type BendFieldsUsed<C> = C extends { fields: infer F }
  ? { [k in keyof F]: F[k] extends readonly [infer BF, ...unknown[]] ? BF : never }[keyof F]
  : never;
type FieldGaps<B extends Ctor, S> = {
  [V in keyof S]: S[V] extends { ctor: infer N } ? Exclude<BendFieldsOf<CtorOf<B, N>>, BendFieldsUsed<S[V]>> : never;
}[keyof S];
type Covered<B extends Ctor, S> = ([Exclude<B["$"], CtorsUsed<S>>] extends [never]
  ? unknown
  : { "ERROR: these Bend constructors have no TS case": Exclude<B["$"], CtorsUsed<S>> }) &
  ([FieldGaps<B, S>] extends [never] ? unknown : { "ERROR: these Bend fields are never filled": FieldGaps<B, S> });

type RuntimeField = readonly [string, StoredCodec] | readonly [string, StoredCodec, "optional"];
type RuntimeCase = { ctor: string; fields?: Record<string, RuntimeField> };

/** Set an own property, so a key like "__proto__" is ordinary data, never the prototype. */
const setOwn = (o: object, k: string, v: unknown): void => {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
};
/** A case's fields, TS -> Bend. A required key must be present (its value may still be undefined, if the type allows). */
const encodeFields = (v: object, c: RuntimeCase, path: string, out: object): void => {
  for (const [tsField, [bendField, codec, optional]] of Object.entries(c.fields ?? {})) {
    if (!optional && !(tsField in v)) fail(`${path}.${tsField}`, "required field is missing", undefined);
    setOwn(out, bendField, codec.toBend((v as Record<string, unknown>)[tsField], `${path}.${tsField}`));
  }
};
/** A case's fields, Bend -> TS. An optional key that comes back undefined is left out; a required one is always set. */
const decodeFields = (b: object, c: RuntimeCase, out: object): void => {
  for (const [tsField, [bendField, codec, optional]] of Object.entries(c.fields ?? {})) {
    const x = codec.fromBend((b as Record<string, unknown>)[bendField]);
    if (!optional || x !== undefined) setOwn(out, tsField, x);
  }
};

/**
 * Map a TS discriminated union onto a Bend data type.
 *
 *   union<PaymentState, Payment>()("status", {
 *     paid: { ctor: "Paid", fields: { amountCents: ["amount", nat()] } },
 *     ...
 *   })
 *
 * tsc requires: every TS tag has a case, every Bend constructor is used,
 * every Bend field is filled, and each field codec matches both field types.
 */
export const union =
  <T, B extends Ctor>() =>
  <K extends keyof T & string, const S extends UnionSpec<T, B, K>>(tagKey: K, spec: S & Covered<B, S> & Stale<Exclude<keyof S, T[K]>, "these tags are"> & Stale<{ [V in keyof S]: Exclude<FieldKeys<S[V]>, keyof Variant<T, K, V>> }[keyof S], "these fields are">): Codec<T, B> => {
    const cases = spec as unknown as Record<string, RuntimeCase>;
    const byCtor = new Map<string, [string, RuntimeCase]>();
    for (const [tag, c] of Object.entries(cases)) {
      if (byCtor.has(c.ctor)) throw new Error(`bridge: TS tags "${byCtor.get(c.ctor)![0]}" and "${tag}" both map to Bend ${c.ctor}`);
      byCtor.set(c.ctor, [tag, c]);
    }
    const tags = Object.keys(cases);
    return {
      toBend: (v, path = "$") => {
        if (typeof v !== "object" || v === null || Array.isArray(v)) return fail(path, `expected an object, got ${describe(v)}`, v);
        const tag = (v as Record<string, unknown>)[tagKey];
        if (typeof tag !== "string" || !Object.hasOwn(cases, tag))
          return fail(`${path}.${tagKey}`, `expected one of ${tags.map((t) => JSON.stringify(t)).join(", ")}, got ${describe(tag)}`, tag);
        const c = cases[tag]!;
        return visit(v, path, () => {
          const out: Record<string, unknown> = { $: c.ctor };
          encodeFields(v, c, path, out);
          return out as B;
        });
      },
      fromBend: (b) => {
        if (!isObjectValue(b)) return wrongShape("a union", b);
        const hit = byCtor.get(b.$);
        if (!hit) return wrongShape("a known union constructor", b);
        const [tag, c] = hit;
        const out: Record<string, unknown> = {};
        setOwn(out, tagKey, tag);
        decodeFields(b, c, out);
        return out as T;
      },
    };
  };

/** Map a plain TS object type (no tag) onto a single-constructor Bend type. */
export const record =
  <T, B extends Ctor>() =>
  <const S extends CaseFor<T, B, never>>(spec: S & Covered<B, { only: S }> & Stale<Exclude<FieldKeys<S>, keyof T>, "these fields are">): Codec<T, B> => {
    const c = spec as unknown as RuntimeCase;
    return {
      toBend: (v, path = "$") => {
        if (typeof v !== "object" || v === null || Array.isArray(v)) return fail(path, `expected an object, got ${describe(v)}`, v);
        return visit(v, path, () => {
          const out: Record<string, unknown> = { $: c.ctor };
          encodeFields(v, c, path, out);
          return out as B;
        });
      },
      fromBend: (b) => {
        if (!isObjectValue(b) || b.$ !== c.ctor) return wrongShape(c.ctor, b);
        const out: Record<string, unknown> = {};
        decodeFields(b, c, out);
        return out as T;
      },
    };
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
    const bendArgs = codecs.map((c, i) => c.toBend(xs[i], `${name}(arg ${i})`));
    let out: R;
    try {
      out = (f as unknown as (...a: unknown[]) => R)(...bendArgs);
    } catch (e) {
      // Bend's runtime throws strings (e.g. a Nat past 2^48-1). The inputs were valid,
      // so this means a result too big for Bend's numbers, never a wrong answer.
      throw new BendRuntimeError(name, typeof e === "string" ? e : e instanceof Error ? e.message : String(e), e);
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


export const int = (): Codec<Int, BendInt> => ({
  toBend: (v, path = "$") => {
    if (typeof v !== "number") return fail(path, `expected an Int (number), got ${describe(v)}`, v);
    if (!Number.isInteger(v)) return fail(path, `expected a whole number for Int, got ${v}`, v);
    if (v < -NAT_MAX || v > NAT_MAX) return fail(path, `Int must be ${-NAT_MAX}..${NAT_MAX}, got ${v}`, v);
    return v >= 0 ? { $: "IntPos", n: v === 0 ? 0 : v } : { $: "IntNeg", n: -v - 1 }; // -0 becomes 0
  },
  fromBend: (b) => {
    if (!isObjectValue(b) || (b.$ !== "IntPos" && b.$ !== "IntNeg") || !isNatValue(b.n)) return wrongShape("an Int", b);
    const v = b.$ === "IntPos" ? b.n : -b.n - 1;
    if (v < -NAT_MAX) throw new OutOfRange(`an Int result ${v} is past ${-NAT_MAX}`);
    return v;
  },
});

// ---------------------------------------------------------------------------
// Tuples: TS [A, B, ...] <-> a generated Bend record {v0, v1, ...}.

export const tuple =
  <T extends readonly unknown[], B extends Ctor>() =>
  (ctor: B["$"], items: { readonly [I in keyof T]: Codec<T[I], B[`v${I & string}` & keyof B]> }): Codec<T, B> => {
    const codecs = items as unknown as readonly StoredCodec[];
    return {
      toBend: (v, path = "$") => {
        if (!Array.isArray(v)) return fail(path, `expected a ${codecs.length}-item array, got ${describe(v)}`, v);
        if (v.length !== codecs.length) return fail(path, `expected exactly ${codecs.length} items, got ${v.length}`, v);
        return visit(v, path, () => {
          const out: Record<string, unknown> = { $: ctor };
          codecs.forEach((c, i) => setOwn(out, `v${i}`, c.toBend(v[i], `${path}[${i}]`)));
          return out as B;
        });
      },
      fromBend: (b) => {
        if (!isObjectValue(b) || b.$ !== ctor) return wrongShape(ctor, b);
        return codecs.map((c, i) => c.fromBend((b as Record<string, unknown>)[`v${i}`])) as unknown as T;
      },
    };
  };

// ---------------------------------------------------------------------------
// Maps: Record<string, V> / Map<string, V> <-> Bend Map<V> (string keys).
// Built by Bend's own Map.from_list (a builder compiled from the Bend types file), so Bend's
// Map invariants hold; read back by walking the map's leaves.

export type BendMap<V> = { $: "MTip" } | { $: "MLeaf"; key: string; val: V } | { $: "MNode"; pos: number; lo: BendMap<V>; hi: BendMap<V> };

/** One builder per map value type, compiled from the Bend types file (`bendts.map_fromN`). */
export type MapBuilder = (kvs: BendList<{ $: "Tuple"; fst: string; snd: unknown }>) => unknown;

const mapToBend = <V, BV>(entries: [string, unknown][], value: Codec<V, BV>, build: MapBuilder, path: string): BendMap<BV> => {
  let list: BendList<{ $: "Tuple"; fst: string; snd: BV }> = { $: "Nil" };
  for (let i = entries.length - 1; i >= 0; i--) {
    const [k, raw] = entries[i]!;
    if (LONE_SURROGATE.test(k)) fail(`${path}.keys`, `the key ${JSON.stringify(k)} has a lone UTF-16 surrogate, so it isn't valid Unicode text (Bend reads strings by code point)`, k);
    list = { $: "Con", head: { $: "Tuple", fst: k, snd: value.toBend(raw, `${path}[${JSON.stringify(k)}]`) }, tail: list };
  }
  return build(list) as BendMap<BV>;
};

const mapLeaves = <BV>(m: BendMap<BV>, out: [string, BV][] = []): [string, BV][] => {
  const stack: BendMap<BV>[] = [m];
  while (stack.length) {
    const n = stack.pop()!;
    if (!isObjectValue(n)) return wrongShape("a Map", n);
    if (n.$ === "MLeaf") {
      if (typeof n.key !== "string") return wrongShape("a Map", n);
      out.push([n.key, n.val]);
    } else if (n.$ === "MNode") stack.push(n.hi, n.lo);
    else if (n.$ !== "MTip") return wrongShape("a Map", n);
  }
  return out;
};

/** TS `Record<string, V>` / `{ [k: string]: V }` <-> Bend `Map<V>`. */
export const record_map = <V, BV>(value: Codec<V, BV>, build: MapBuilder): Codec<Record<string, V>, BendMap<BV>> => ({
  toBend: (v, path = "$") => {
    const proto: unknown = typeof v === "object" && v !== null ? Object.getPrototypeOf(v) : undefined;
    if (proto !== Object.prototype && proto !== null) return fail(path, `expected a plain object of string keys, got ${describe(v)}`, v);
    return visit(v as object, path, () => mapToBend(Object.entries(v as object), value, build, path));
  },
  fromBend: (b) => {
    const out: Record<string, V> = {};
    // defineProperty, so a key like "__proto__" is an ordinary key, never the prototype
    for (const [k, x] of mapLeaves(b)) setOwn(out, k, value.fromBend(x));
    return out;
  },
});

/** TS `Map<string, V>` <-> Bend `Map<V>`. */
export const js_map = <V, BV>(value: Codec<V, BV>, build: MapBuilder): Codec<Map<string, V>, BendMap<BV>> => ({
  toBend: (v, path = "$") => {
    if (!(v instanceof Map)) return fail(path, `expected a Map, got ${describe(v)}`, v);
    for (const k of v.keys()) if (typeof k !== "string") return fail(`${path}.keys`, `Map keys must be strings, got ${describe(k)}`, k);
    return visit(v, path, () => mapToBend([...v.entries()] as [string, unknown][], value, build, path));
  },
  fromBend: (b) => new Map(mapLeaves(b).map(([k, x]) => [k, value.fromBend(x)])),
});

/** The value type of a Map or Record type, for generated code. */
export type MapValue<M> = M extends ReadonlyMap<string, infer V> ? V : M extends Record<string, infer V> ? V : never;
