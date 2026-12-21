/**
 * The language-neutral form of a host function or law, the one shape every language frontend
 * (TypeScript today; Go, Python and others later) reads its source into. Core lowers it to Bend
 * ({@link lowerFunctions}), so the translation's rules have one owner and each frontend only
 * parses its own syntax and refuses what its own language means differently.
 *
 * Control flow is already structured: a statement list runs in order; a {@link Stmt} `branch`
 * picks an arm by a variable's tag, and an arm that doesn't return falls out to the statements
 * after the branch. Frontends resolve their own fallthrough and `break` into that shape.
 *
 * @module
 */
import type { K } from "./ir.ts";

/** Where in the host source something is, for messages: e.g. `src/payments.ts:12 step`. */
export type Where = string;

/** A host expression. Every name is a host name; core picks the Bend names. */
export type Value =
  /** A parameter or local. */
  | { readonly v: "var"; readonly name: string; readonly at: Where }
  /** A field of a variable: `of.field`, by the field's host name. */
  | { readonly v: "field"; readonly of: string; readonly field: string; readonly at: Where }
  /** A constructed value of declared type `type`: a union case by its `tag` (no tag for a record), fields by host name. */
  | { readonly v: "make"; readonly type: K; readonly tag: string | undefined; readonly fields: ReadonlyMap<string, Value>; readonly at: Where }
  /** A call of another translated function, by its id. */
  | { readonly v: "call"; readonly fn: string; readonly args: readonly Value[]; readonly at: Where }
  /** A literal of type `k`. */
  | { readonly v: "lit"; readonly k: K; readonly value: string | number | boolean; readonly at: Where };

/** A statement. */
export type Stmt =
  | { readonly s: "return"; readonly value: Value; readonly at: Where }
  /**
   * Branch on variable `on`'s tag (a union case or an enum value). The first arm listing the tag
   * runs; a tag no arm lists runs `otherwise`. An arm that doesn't return continues after the branch.
   */
  | { readonly s: "branch"; readonly on: string; readonly arms: readonly { readonly tags: readonly string[]; readonly body: readonly Stmt[] }[]; readonly otherwise: readonly Stmt[]; readonly at: Where };

/** A host function to translate. `id` is the frontend's stable name for it (calls refer to it). */
export type HostFn = {
  readonly id: string;
  readonly name: string;
  readonly doc: readonly string[];
  readonly params: readonly { readonly name: string; readonly k: K }[];
  readonly ret: K;
  readonly body: readonly Stmt[];
  readonly at: Where;
};

/** A law the developer wrote in the host language: `lhs` equals `rhs` (both of type `k`) for every value of `params`. */
export type HostLaw = {
  readonly name: string;
  readonly doc: readonly string[];
  readonly params: readonly { readonly name: string; readonly k: K }[];
  readonly lhs: Value;
  readonly rhs: Value;
  readonly k: K;
  readonly at: Where;
};

/** `v` and every value inside it. */
const within = (v: Value): readonly Value[] =>
  v.v === "make" ? [v, ...[...v.fields.values()].flatMap(within)] : v.v === "call" ? [v, ...v.args.flatMap(within)] : [v];

/** Every value in `stmts`, on any path. */
const valuesOf = (stmts: readonly Stmt[]): readonly Value[] =>
  stmts.flatMap((s) => (s.s === "return" ? within(s.value) : [...s.arms.flatMap((a) => valuesOf(a.body)), ...valuesOf(s.otherwise)]));

/** The ids of the functions `values` call, at any depth. */
export const callsIn = (...values: readonly Value[]): readonly string[] => values.flatMap(within).flatMap((v) => (v.v === "call" ? [v.fn] : []));

/** The ids of the functions `stmts` call, on any path. */
export const callsOf = (stmts: readonly Stmt[]): readonly string[] => callsIn(...valuesOf(stmts));

const branchesOn = (name: string, stmts: readonly Stmt[]): boolean =>
  stmts.some((s) => s.s === "branch" && (s.on === name || s.arms.some((a) => branchesOn(name, a.body)) || branchesOn(name, s.otherwise)));

/** Whether `stmts` depend on which case variable `name` is: they branch on it, or read a field of it. */
export const looksInside = (name: string, stmts: readonly Stmt[]): boolean =>
  branchesOn(name, stmts) || valuesOf(stmts).some((v) => v.v === "field" && v.of === name);
