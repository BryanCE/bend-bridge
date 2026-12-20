// bend-ts-bridge (prototype)
//
// Lets a TypeScript app keep its own types and call proven Bend code.
// You write one mapping per type: your TS type <-> the Bend type bend-emit
// declares. tsc checks the mapping against both sides; at run time every
// value is checked against Bend's rules before it reaches proven code.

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
export interface Codec<T, B> {
  readonly kind: string;
  /** Check an untrusted value shaped like T and build the Bend value. */
  readonly toBend: (v: unknown, path?: string) => B;
  /** Turn a Bend value (it came out of proven code) back into T. */
  readonly fromBend: (b: B) => T;
  readonly __variance?: (t: T, b: B) => [T, B];
}

export type TsOf<C> = C extends Codec<infer T, any> ? T : never;
export type BendOf<C> = C extends Codec<any, infer B> ? B : never;

const fail = (path: string, problem: string, value: unknown): never => {
  throw new BridgeError(path, problem, value);
};

const describe = (v: unknown): string =>
  v === null ? "null" : v === undefined ? "nothing (field missing)" : Array.isArray(v) ? "an array" : typeof v === "string" ? `string ${JSON.stringify(v)}` : `${typeof v} ${String(v)}`;

// ---------------------------------------------------------------------------
// Numbers: TS has one `number`; Bend has three with different rules.

/** Largest Nat the compiled runtime carries; past it the program stops. */
export const NAT_MAX = 2 ** 48 - 1;
export const U32_MAX = 2 ** 32 - 1;

const integer = (kind: string, max: number): Codec<number, number> => ({
  kind,
  toBend: (v, path = "$") => {
    if (typeof v !== "number") return fail(path, `expected a ${kind} (number), got ${describe(v)}`, v);
    if (!Number.isInteger(v)) return fail(path, `expected a whole number for ${kind}, got ${v}`, v);
    if (v < 0 || v > max) return fail(path, `${kind} must be 0..${max}, got ${v}`, v);
    return v;
  },
  fromBend: (b) => b,
});

/** Bend `Nat`: a whole number 0..2^48-1. */
export const nat = (): Codec<number, number> => integer("Nat", NAT_MAX);
/** Bend `U32`: a whole number 0..2^32-1. Arithmetic in Bend wraps. */
export const u32 = (): Codec<number, number> => integer("U32", U32_MAX);
/** Bend `F32`: rounded to single precision on the way in. */
export const f32 = (): Codec<number, number> => ({
  kind: "F32",
  toBend: (v, path = "$") => (typeof v === "number" ? Math.fround(v) : fail(path, `expected an F32 (number), got ${describe(v)}`, v)),
  fromBend: (b) => b,
});

export const string = (): Codec<string, string> => ({
  kind: "String",
  toBend: (v, path = "$") => (typeof v === "string" ? v : fail(path, `expected a string, got ${describe(v)}`, v)),
  fromBend: (b) => b,
});

export const bool = (): Codec<boolean, boolean> => ({
  kind: "Bool",
  toBend: (v, path = "$") => (typeof v === "boolean" ? v : fail(path, `expected a boolean, got ${describe(v)}`, v)),
  fromBend: (b) => b,
});

// ---------------------------------------------------------------------------
// Containers: plain JS arrays and null/undefined, not Bend's linked shapes.

/** TS `T[]` <-> Bend `List<B>`. */
export const array = <T, B>(item: Codec<T, B>): Codec<T[], BendList<B>> => ({
  kind: `List<${item.kind}>`,
  toBend: (v, path = "$") => {
    if (!Array.isArray(v)) return fail(path, `expected an array, got ${describe(v)}`, v);
    let out: BendList<B> = { $: "Nil" };
    for (let i = v.length - 1; i >= 0; i--) out = { $: "Con", head: item.toBend(v[i], `${path}[${i}]`), tail: out };
    return out;
  },
  fromBend: (b) => {
    const out: T[] = [];
    for (let l = b; l.$ === "Con"; l = l.tail) out.push(item.fromBend(l.head));
    return out;
  },
});

/** TS `T | null` <-> Bend `Maybe<B>`. */
export const nullable = <T, B>(inner: Codec<T, B>): Codec<T | null, BendMaybe<B>> => ({
  kind: `Maybe<${inner.kind}>`,
  toBend: (v, path = "$") => (v === null || v === undefined ? { $: "None" } : { $: "Some", value: inner.toBend(v, path) }),
  fromBend: (b) => (b.$ === "Some" ? inner.fromBend(b.value) : null),
});

/** TS optional `T | undefined` (e.g. `x?: T`) <-> Bend `Maybe<B>`. */
export const optional = <T, B>(inner: Codec<T, B>): Codec<T | undefined, BendMaybe<B>> => ({
  kind: `Maybe<${inner.kind}>`,
  toBend: (v, path = "$") => (v === null || v === undefined ? { $: "None" } : { $: "Some", value: inner.toBend(v, path) }),
  fromBend: (b) => (b.$ === "Some" ? inner.fromBend(b.value) : undefined),
});

// ---------------------------------------------------------------------------
// Data types: your tagged unions and plain objects <-> Bend constructors.

type Ctor = { $: string };
type CtorOf<B extends Ctor, N> = Extract<B, { $: N }>;
type BendFieldsOf<BC> = Exclude<keyof BC, "$">;

/** One TS field: which Bend field it becomes, and how. */
type FieldFor<TV, BC> = {
  [BF in BendFieldsOf<BC>]: readonly [BF, Codec<TV, BC[BF]>];
}[BendFieldsOf<BC>];

type FieldsFor<TC, BC, K extends PropertyKey> = [Exclude<keyof TC, K>] extends [never]
  ? { readonly fields?: {} }
  : { readonly fields: { readonly [F in Exclude<keyof TC, K>]-?: FieldFor<TC[F], BC> } };

/** One TS case: which Bend constructor it is, and its fields. */
type CaseFor<TC, B extends Ctor, K extends PropertyKey> = {
  [N in B["$"]]: { readonly ctor: N } & FieldsFor<TC, CtorOf<B, N>, K>;
}[B["$"]];

type Variant<T, K extends keyof T, V> = Extract<T, { [P in K]: V }>;

type UnionSpec<T, B extends Ctor, K extends keyof T> = {
  readonly [V in T[K] & string]: CaseFor<Variant<T, K, V>, B, K>;
};

// Coverage the type system can check on the inferred spec:
type CtorsUsed<S> = { [V in keyof S]: S[V] extends { ctor: infer N } ? N : never }[keyof S];
type BendFieldsUsed<C> = C extends { fields: infer F }
  ? { [k in keyof F]: F[k] extends readonly [infer BF, any] ? BF : never }[keyof F]
  : never;
type FieldGaps<B extends Ctor, S> = {
  [V in keyof S]: S[V] extends { ctor: infer N } ? Exclude<BendFieldsOf<CtorOf<B, N>>, BendFieldsUsed<S[V]>> : never;
}[keyof S];
type Covered<B extends Ctor, S> = ([Exclude<B["$"], CtorsUsed<S>>] extends [never]
  ? unknown
  : { "ERROR: these Bend constructors have no TS case": Exclude<B["$"], CtorsUsed<S>> }) &
  ([FieldGaps<B, S>] extends [never] ? unknown : { "ERROR: these Bend fields are never filled": FieldGaps<B, S> });

type RuntimeCase = { ctor: string; fields?: Record<string, readonly [string, Codec<any, any>]> };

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
  <K extends keyof T & string, const S extends UnionSpec<T, B, K>>(tagKey: K, spec: S & Covered<B, S>): Codec<T, B> => {
    const cases = spec as unknown as Record<string, RuntimeCase>;
    const byCtor = new Map<string, [string, RuntimeCase]>();
    for (const [tag, c] of Object.entries(cases)) {
      if (byCtor.has(c.ctor)) throw new Error(`bridge: TS tags "${byCtor.get(c.ctor)![0]}" and "${tag}" both map to Bend ${c.ctor}`);
      byCtor.set(c.ctor, [tag, c]);
    }
    const tags = Object.keys(cases);
    return {
      kind: `union(${tagKey}: ${tags.join("|")})`,
      toBend: (v, path = "$") => {
        if (typeof v !== "object" || v === null || Array.isArray(v)) return fail(path, `expected an object, got ${describe(v)}`, v);
        const tag = (v as Record<string, unknown>)[tagKey];
        if (typeof tag !== "string" || !Object.hasOwn(cases, tag))
          return fail(`${path}.${tagKey}`, `expected one of ${tags.map((t) => JSON.stringify(t)).join(", ")}, got ${describe(tag)}`, tag);
        const c = cases[tag]!;
        const out: Record<string, unknown> = { $: c.ctor };
        for (const [tsField, [bendField, codec]] of Object.entries(c.fields ?? {}))
          out[bendField] = codec.toBend((v as Record<string, unknown>)[tsField], `${path}.${tsField}`);
        return out as B;
      },
      fromBend: (b) => {
        const hit = byCtor.get(b.$);
        if (!hit) throw new Error(`bridge: Bend returned constructor ${b.$}, which this mapping does not know (rebuild after changing the Bend file)`);
        const [tag, c] = hit;
        const out: Record<string, unknown> = { [tagKey]: tag };
        for (const [tsField, [bendField, codec]] of Object.entries(c.fields ?? {}))
          out[tsField] = codec.fromBend((b as Record<string, unknown>)[bendField]);
        return out as T;
      },
    };
  };

/** Map a plain TS object type (no tag) onto a single-constructor Bend type. */
export const record =
  <T, B extends Ctor>() =>
  <const S extends CaseFor<T, B, never>>(spec: S & Covered<B, { only: S }>): Codec<T, B> => {
    const c = spec as unknown as RuntimeCase;
    return {
      kind: `record(${c.ctor})`,
      toBend: (v, path = "$") => {
        if (typeof v !== "object" || v === null || Array.isArray(v)) return fail(path, `expected an object, got ${describe(v)}`, v);
        const out: Record<string, unknown> = { $: c.ctor };
        for (const [tsField, [bendField, codec]] of Object.entries(c.fields ?? {}))
          out[bendField] = codec.toBend((v as Record<string, unknown>)[tsField], `${path}.${tsField}`);
        return out as B;
      },
      fromBend: (b) => {
        const out: Record<string, unknown> = {};
        for (const [tsField, [bendField, codec]] of Object.entries(c.fields ?? {}))
          out[tsField] = codec.fromBend((b as Record<string, unknown>)[bendField]);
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
  const A extends { readonly [I in keyof P]: Codec<any, P[I]> },
  C extends Codec<any, R>,
>(
  name: string,
  f: (...args: P) => R,
  args: A,
  ret: C,
): ((...args: { -readonly [I in keyof A]: TsOf<A[I]> }) => TsOf<C>) => {
  const codecs = args as unknown as readonly Codec<any, any>[];
  return ((...xs: unknown[]) => {
    if (xs.length !== codecs.length) throw new BridgeError(name, `expected ${codecs.length} arguments, got ${xs.length}`, xs);
    const bendArgs = codecs.map((c, i) => c.toBend(xs[i], `${name}(arg ${i})`));
    return ret.fromBend((f as unknown as (...a: unknown[]) => R)(...bendArgs));
  }) as never;
};
