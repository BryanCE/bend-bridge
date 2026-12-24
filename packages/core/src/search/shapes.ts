/**
 * Candidate shapes: which of a law's parameters a proof splits, and into what, simplest first.
 *
 * @module
 */
import type { BendLaw } from "../bend-term.ts";
import { bendTypeOf } from "../emit-bend.ts";
import { TRANSLATION_ALIASES } from "../bend-libraries.ts";
import { optionalOf } from "../host-ir.ts";
import { BOOL, NAT, STRING, type Decl, type Field } from "../ir.ts";
import { casesOf, ctorOf } from "../cases.ts";

/** The most arms a candidate may have; a larger one is skipped. */
export const MAX_ARMS = 64;

/** One field a constructor binds: its Bend name, how the developer writes it after the value it is read from (`.suspended`), and what the proof does with it. */
type Slot = { readonly name: string; readonly read: string } & (
  | { readonly use: "bound" }
  /** A smaller value of the type being matched, which the law may be called on. A constructor may have several. */
  | { readonly use: "smaller" }
  /** Matched in turn, right inside the arm. */
  | { readonly use: "opened"; readonly patterns: readonly Pattern[] }
);

/** One constructor a variable is split into: its Bend name, and its fields. */
export type Pattern = { readonly ctor: string; readonly fields: readonly Slot[] };

/** Whether these are the constructors of a list. */
export const ofList = (patterns: readonly Pattern[]): boolean => patterns.some((p) => p.ctor === "Con");

/** Whether these are the constructors of a string. */
export const ofString = (patterns: readonly Pattern[]): boolean => patterns.some((p) => p.ctor === "SCon");

/** A variable to match on, and the constructors of its type. */
export type Split = { readonly on: string; readonly patterns: readonly Pattern[] };

/** The constructors to split a type into, by the type's Bend text; undefined when it can't be split this way. */
export type PatternsOf = (type: string) => readonly Pattern[] | undefined;

/** The ways to split a parameter: into its cases, or for induction, most direct first. `choices` is for a value a goal waits on: its cases too, those of an optional, and an empty list or one with a first item. `number` is the Bend type of a `Nat`, and `fields` has the types of a constructor's fields, by its Bend name. */
export type Ways = { readonly number: string; readonly fields: ReadonlyMap<string, readonly string[]>; readonly cases: PatternsOf; readonly choices: PatternsOf; readonly inductions: readonly PatternsOf[] };

/** What reads the type a Bend type of one argument is over, such as a list's item; undefined for any other type. `of` is that type over `inner`. */
function insideOf(of: string, inner: string): (type: string) => string | undefined {
  const [open = "", close = ""] = of.split(inner);
  return (type) => (type.startsWith(open) && type.endsWith(close) ? type.slice(open.length, -close.length) : undefined);
}

/** The parameters a proof matches on, in order; none for a proof with no match. */
export type Shape = readonly Split[];

/**
 * How a parameter of each type can be split, over the types in `decls`.
 *
 * Induction on a declared type is for one that has a field of that very type, such as a tree's `left` and `right`: each such field is a
 * smaller value. A type that refers to itself only through a list or an optional field, or through another declared type, has none: a
 * law about the type says nothing of a list of them, an optional one, or the other type.
 */
export function waysToSplit(decls: ReadonlyMap<string, Decl>): Ways {
  const types = `${TRANSLATION_ALIASES.types}.`;
  const bool = bendTypeOf(BOOL, decls);
  const byType = new Map<string, readonly Pattern[]>([[bool, [{ ctor: "True", fields: [] }, { ctor: "False", fields: [] }]]]);
  const recursive = new Map<string, readonly Pattern[]>();
  const fields = new Map([...decls.values()].flatMap(casesOf).map((c) => [ctorOf(types, c), c.fields.map((f) => bendTypeOf(f.type, decls, types))] as const));
  for (const [name, decl] of decls) {
    const type = bendTypeOf({ k: "ref", name }, decls, types);
    // The developer writes the plain value of an `either` as the `either` itself.
    const read = (field: string): string => (decl.kind === "either" ? "" : decl.kind === "tuple" ? `[${field}]` : `.${field}`);
    const isSmaller = ({ type: k }: Field): boolean => k.k === "ref" && k.name === name;
    /** The type's constructors, with `use` for each field. */
    const patterns = (use: (field: Field) => "bound" | "smaller"): readonly Pattern[] =>
      casesOf(decl).map((c) => ({ ctor: ctorOf(types, c), fields: c.fields.map((f) => ({ name: f.bend, read: read(f.ts), use: use(f) })) }));
    byType.set(type, patterns(() => "bound"));
    if (casesOf(decl).some((c) => c.fields.some(isSmaller))) recursive.set(type, patterns((f) => (isSmaller(f) ? "smaller" : "bound")));
  }
  const nat = bendTypeOf(NAT, decls);
  const itemOf = insideOf(bendTypeOf({ k: "array", item: NAT }, decls), nat);
  const presentIn = insideOf(bendTypeOf(optionalOf(NAT), decls), nat);
  /** The field `slot` of a value a goal waits on, of the type `inner`. One with one constructor is opened too: that adds no arm, and a def that reads its fields computes no further without them. */
  const within = (slot: Pick<Slot, "name" | "read">, inner: string): Slot => {
    const patterns = byType.get(inner);
    return patterns?.length === 1 ? { ...slot, use: "opened", patterns } : { ...slot, use: "bound" };
  };
  /** The two cases of an optional over the type `inner`. The developer writes a present value as the optional itself. */
  const optional = (inner: string): readonly Pattern[] => [{ ctor: "None", fields: [] }, { ctor: "Some", fields: [within({ name: "value", read: "" }, inner)] }];
  /** The two cases of a string. One is split only to know whether it is empty, so neither its first character nor the rest is split further. */
  const string: readonly Pattern[] = [{ ctor: "SNil", fields: [] }, { ctor: "SCon", fields: [{ name: "head", read: "[0]", use: "bound" }, { name: "tail", read: ".slice(1)", use: "bound" }] }];
  const text = bendTypeOf(STRING, decls);
  const HEAD = { name: "head", read: "[0]" } as const;
  const list = (head: Slot, tail: "bound" | "smaller"): readonly Pattern[] => [{ ctor: "Nil", fields: [] }, { ctor: "Con", fields: [head, { name: "tail", read: ".slice(1)", use: tail }] }];
  return {
    number: nat,
    fields,
    cases: (type) => byType.get(type),
    choices: (type) => {
      if (type === text) return string;
      const [inner, item] = [presentIn(type), itemOf(type)];
      if (item !== undefined) return list(within(HEAD, item), "bound");
      return inner === undefined ? byType.get(type) : optional(inner);
    },
    inductions: [
      (type) => (type === nat ? [{ ctor: "Zero", fields: [] }, { ctor: "Succ", fields: [{ name: "pred", read: " - 1", use: "smaller" }] }] : undefined),
      (type) => (itemOf(type) === undefined ? undefined : list({ ...HEAD, use: "bound" }, "smaller")),
      (type) => {
        const patterns = byType.get(itemOf(type) ?? "");
        return patterns && list({ ...HEAD, use: "opened", patterns }, "smaller");
      },
      (type) => recursive.get(type),
    ],
  };
}

/** How many arms matching on every one of `splits` gives. */
const armsOf = (splits: Shape): number =>
  splits.reduce((n, s) => n * s.patterns.reduce((sum, p) => sum + armsOf(p.fields.flatMap((f) => (f.use === "opened" ? [{ on: f.name, patterns: f.patterns }] : []))), 0), 1);

/** A split of each parameter of `law` that `way` splits. */
export const splitsBy = (law: BendLaw, way: PatternsOf): Shape =>
  law.params.flatMap((p) => {
    const patterns = way(p.type);
    return patterns ? [{ on: p.name, patterns }] : [];
  });

/** The shapes of a proof of `law`, simplest first. */
export function shapesOf(law: BendLaw, ways: Ways): readonly Shape[] {
  const cases = splitsBy(law, ways.cases);
  const inductions = ways.inductions.flatMap((way) => splitsBy(law, way));
  // Bend matches parameters only in the order they are declared.
  const inOrder = (splits: Shape): Shape => law.params.flatMap((p) => splits.filter((s) => s.on === p.name));
  return [
    [],
    ...cases.map((s) => [s]),
    ...cases.flatMap((a, i) => cases.slice(i + 1).map((b) => [a, b])),
    ...inductions.map((s) => [s]),
    ...inductions.flatMap((s) => cases.filter((c) => c.on !== s.on).map((c) => inOrder([c, s]))),
  ].filter((shape) => armsOf(shape) <= MAX_ARMS);
}
