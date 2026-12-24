/**
 * The type description every target shares.
 *
 * A language target (TypeScript today) reads the app's own types into this IR;
 * core turns the IR into Bend types, and reads compiled Bend modules back into
 * bindings described in the same IR, which the target turns into typed code.
 * Nothing here knows about any host language.
 *
 * @module
 */

/** Bend number kinds a host number can map to. `Int` is bend-bridge's own (see bend/int.bend). */
export type NumKind = "Nat" | "U32" | "F32" | "Int";

/** The type of one value crossing the boundary. */
export type K =
  | { readonly k: "bool" }
  | { readonly k: "string" }
  | { readonly k: "num"; readonly bend: NumKind }
  /** A point in time, as a Bend Nat of milliseconds since 1970. */
  | { readonly k: "date" }
  /** `readonly: true` for a TS `readonly T[]` (the host shape; Bend has one List). */
  | { readonly k: "array"; readonly item: K; readonly readonly?: true }
  /** `style` records how the host spells "absent": TS `null`, a missing field (`undefined`), or either (`nullish`, read back as `null`). */
  | { readonly k: "maybe"; readonly inner: K; readonly style: "null" | "undefined" | "nullish" }
  /** A string-keyed map. `style` is the host shape; `helper` names its Bend builder def. */
  | { readonly k: "map"; readonly value: K; readonly style: MapStyle; readonly helper: string }
  /** A named declaration (see {@link Decl}). */
  | { readonly k: "ref"; readonly name: string };

export const BOOL: K = { k: "bool" };
export const STRING: K = { k: "string" };
/** The type of a position `at` and `slice` read, of a list's length, and of a loop's count. */
export const NAT: K = { k: "num", bend: "Nat" };
export const U32: K = { k: "num", bend: "U32" };
/** The type of the position a `findIndex` gives, which is -1 where nothing matches. */
export const INT: K = { k: "num", bend: "Int" };

/** The largest `Nat` that crosses into Bend; an `Int` goes as far from 0 on either side. */
export const NAT_MAX = 2 ** 48 - 1;
/** The largest `U32`. */
export const U32_MAX = 2 ** 32 - 1;

/** One field: its host name, its Bend name (sanitized), its type, and `optional: true` for a TS `x?:` (the key may be absent). */
export type Field = { readonly ts: string; readonly bend: string; readonly type: K; readonly optional?: true };

/**
 * A named type. `name` is the host-side name, `bendName` the Bend type name
 * (renamed when it would collide with Bend's Base library), and `tsExpr` how
 * generated host code refers to the type. The first name in `tsExpr` is the module that exports
 * the type it starts from: the app's types file, or the source file `declaredIn` when that is set.
 * A type written inline in a signature has no module: its `tsExpr` is `$inPlace ` and the type's text.
 */
export type Decl =
  | {
      readonly kind: "union";
      readonly name: string;
      readonly bendName: string;
      readonly tsExpr: string;
      readonly declaredIn?: string;
      /** The host field that tells the cases apart, e.g. `type` or `status`. */
      readonly tagKey: string;
      /** `tag` is the literal the host's field holds: a string, or a boolean such as the `true` of `{ ok: true }`. */
      readonly cases: readonly { readonly tag: string | boolean; readonly ctor: string; readonly fields: readonly Field[] }[];
    }
  | {
      readonly kind: "enum";
      readonly name: string;
      readonly bendName: string;
      readonly tsExpr: string;
      readonly declaredIn?: string;
      readonly values: readonly { readonly value: string; readonly ctor: string }[];
    }
  | {
      readonly kind: "record";
      readonly name: string;
      readonly bendName: string;
      readonly tsExpr: string;
      readonly declaredIn?: string;
      readonly ctor: string;
      readonly fields: readonly Field[];
    }
  | {
      /** A fixed-length tuple, as a Bend record with fields v0, v1, ... */
      readonly kind: "tuple";
      readonly name: string;
      readonly bendName: string;
      readonly tsExpr: string;
      readonly declaredIn?: string;
      readonly ctor: string;
      readonly items: readonly K[];
    }
  | {
      /** One of several plain values, which the host holds bare and tells apart by `typeof`: a Bend type with a constructor per case, each with the one field `value`. */
      readonly kind: "either";
      readonly name: string;
      readonly bendName: string;
      readonly tsExpr: string;
      readonly declaredIn?: string;
      /** `is` is what `typeof` answers for the case, and no two cases share one. `type` is a string, a boolean or one number type. */
      readonly cases: readonly { readonly is: PlainType; readonly ctor: string; readonly type: K }[];
    };

/** The declaration `k` names; undefined for any other type. */
export const declOf = (k: K | undefined, decls: ReadonlyMap<string, Decl>): Decl | undefined => (k?.k === "ref" ? decls.get(k.name) : undefined);

/** What JavaScript's `typeof` answers for a value an `either` can hold. */
export type PlainType = "string" | "number" | "boolean";

/** What the host IR calls a union's case: its tag as a string. */
export const tagName = ({ tag }: { readonly tag: string | boolean }): string => String(tag);

/** The literal the host writes for the case of `d` that the host IR calls `name` ({@link tagName}); undefined when `d` has no such case. */
export const tagLiteral = (d: Extract<Decl, { kind: "union" }>, name: string | undefined): string | boolean | undefined => d.cases.find((c) => tagName(c) === name)?.tag;

/** A host's two shapes of a string-keyed map. */
export type MapStyle = "record" | "map";

/** A Bend def that builds a Map with Bend's own Map.from_list, one per map value type. `styles`: the host shapes the types use it with. */
export type MapHelper = { readonly helper: string; readonly value: K; readonly styles: readonly MapStyle[] };

/** A problem in the app's types, with where it is and how to fix it. */
export type Problem = { readonly where: string; readonly problem: string; readonly fix: string };

/** What a target's type reader produces. */
export type TypeSet = {
  readonly decls: readonly Decl[];
  readonly problems: readonly Problem[];
  /** Human-readable notes about names changed to avoid Bend's own names. */
  readonly renames: readonly string[];
  readonly maps: readonly MapHelper[];
  /** The types of exported aliases used inline (no Bend type of their own), so what they use still ships. */
  readonly inline: readonly K[];
  /** Further export names of a declared type (`export type Payer = Wallet`): `name` is the same type as decl `of`. */
  readonly aliases: readonly { readonly name: string; readonly of: string }[];
};

/** Words Bend reserves; never used as generated names. */
export const BEND_KEYWORDS: ReadonlySet<string> = new Set([
  "import", "type", "def", "law", "for", "exs", "where", "match", "case", "do", "return",
  "is", "as", "let", "in", "Data", "Type", "Kind", "Quant", "True", "False",
]);

/** Names declared by bend-bridge's own Bend library (bend/int.bend). */
export const BRIDGE_BEND_NAMES: readonly string[] = ["Int", "IntPos", "IntNeg"];

/** `"pay-later"` -> `"PayLater"`; always starts with a letter. */
export const pascal = (s: string): string => {
  const p = s.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join("");
  return /^[A-Za-z]/.test(p) ? p : `V${p}`;
};

/** The direct children of a type. */
export const childrenOf = (k: K): readonly K[] =>
  k.k === "array" ? [k.item] : k.k === "maybe" ? [k.inner] : k.k === "map" ? [k.value] : [];

/** True if `k` or anything inside it satisfies `p`. */
export const someK = (k: K, p: (k: K) => boolean): boolean => p(k) || childrenOf(k).some((c) => someK(c, p));

/** Every field/item type a declaration contains (one level). */
export const typesIn = (d: Decl): readonly K[] =>
  d.kind === "record" ? d.fields.map((f) => f.type)
  : d.kind === "union" ? d.cases.flatMap((c) => c.fields.map((f) => f.type))
  : d.kind === "tuple" ? d.items
  : d.kind === "either" ? d.cases.map((c) => c.type)
  : [];

/** True if any type in the set uses bend-bridge's Int (so int.bend must ship with it). */
export const usesInt = (t: TypeSet): boolean =>
  [...t.decls.flatMap(typesIn), ...t.maps.map((m) => m.value), ...t.inline].some((k) => someK(k, (x) => x.k === "num" && x.bend === "Int"));
