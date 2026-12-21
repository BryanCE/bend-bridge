/**
 * The language-neutral form of a host function or law, the one shape every language frontend
 * (TypeScript today; Go, Python and others later) reads its source into. Core lowers it to Bend
 * ({@link lowerFunctions}), so the translation's rules have one owner and each frontend only
 * parses its own syntax and refuses what its own language means differently.
 *
 * Control flow is already structured: a statement list runs in order; a {@link Stmt} `branch`
 * picks an arm by a variable's tag, and an arm that doesn't return falls out to the statements
 * after the branch. Frontends resolve their own fallthrough and `break` into that shape. A `let`
 * is seen by the statements after it in its own list, and never shadows a name it can see.
 *
 * @module
 */
import type { K } from "./ir.ts";
import type { OpName } from "./ops.ts";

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
  /** An operation from the `OPS` table (ops.ts), on its arguments in order. */
  | { readonly v: "op"; readonly op: OpName; readonly args: readonly Value[]; readonly at: Where }
  /** A literal of type `k`. */
  | { readonly v: "lit"; readonly k: K; readonly value: string | number | boolean; readonly at: Where };

/** A statement. */
export type Stmt =
  | { readonly s: "return"; readonly value: Value; readonly at: Where }
  /** Bind local `name` (of type `k`) to `value` for the statements after it. A name is bound once. */
  | { readonly s: "let"; readonly name: string; readonly k: K; readonly value: Value; readonly at: Where }
  /** Run `yes` when `cond` (a bool) is true, else `no`. A side that doesn't return continues after the `if`. */
  | { readonly s: "if"; readonly cond: Value; readonly yes: readonly Stmt[]; readonly no: readonly Stmt[]; readonly at: Where }
  /**
   * Branch on variable `on`'s tag (a union case, an enum value, or a bool's `"true"` or `"false"`). The first arm listing the tag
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

/** The values directly inside `v`. */
export const partsOf = (v: Value): readonly Value[] => (v.v === "make" ? [...v.fields.values()] : v.v === "call" || v.v === "op" ? v.args : []);

/** `v` and every value inside it. */
const within = (v: Value): readonly Value[] => [v, ...partsOf(v).flatMap(within)];

/** The statement lists inside `s`, one per side it can take. */
const sidesOf = (s: Stmt): readonly (readonly Stmt[])[] => (s.s === "branch" ? [...s.arms.map((a) => a.body), s.otherwise] : s.s === "if" ? [s.yes, s.no] : []);

/** The value `s` itself computes, if any. */
const ownValue = (s: Stmt): readonly Value[] => (s.s === "return" || s.s === "let" ? [s.value] : s.s === "if" ? [s.cond] : []);

/** Every value in `stmts`, on any path. */
const valuesOf = (stmts: readonly Stmt[]): readonly Value[] => stmts.flatMap((s) => [...ownValue(s).flatMap(within), ...sidesOf(s).flatMap(valuesOf)]);

/** The ids of the functions `values` call, at any depth. */
export const callsIn = (...values: readonly Value[]): readonly string[] => values.flatMap(within).flatMap((v) => (v.v === "call" ? [v.fn] : []));

/** The ids of the functions `stmts` call, on any path. */
export const callsOf = (stmts: readonly Stmt[]): readonly string[] => callsIn(...valuesOf(stmts));

/** The variables `v` reads, each once, in the order it first reads them. */
export const readsOf = (v: Value): readonly string[] => [...new Set(within(v).flatMap((x) => (x.v === "var" ? [x.name] : x.v === "field" ? [x.of] : [])))];

const branchesOn = (name: string, stmts: readonly Stmt[]): boolean => stmts.some((s) => (s.s === "branch" && s.on === name) || sidesOf(s).some((side) => branchesOn(name, side)));

/** Whether `stmts` depend on which case variable `name` is: they branch on it, or read a field of it. `stmts` are {@link direct}. */
export const looksInside = (name: string, stmts: readonly Stmt[]): boolean =>
  branchesOn(name, stmts) || valuesOf(stmts).some((v) => v.v === "field" && v.of === name);

/** Every `let` in `stmts` that binds a name already visible to it: one of `visible`, or a `let` before it. */
export const reboundIn = (visible: readonly string[], stmts: readonly Stmt[]): readonly Extract<Stmt, { s: "let" }>[] => {
  const seen = new Set(visible);
  return stmts.flatMap((s) => {
    if (s.s !== "let") return sidesOf(s).flatMap((side) => reboundIn([...seen], side));
    if (seen.has(s.name)) return [s];
    seen.add(s.name);
    return [];
  });
};

/**
 * `stmts` with every variable named directly: a local bound to a plain variable is that variable,
 * and an `if` on a plain variable is a branch on it. So one variable never goes by two names, and
 * an `if` that is left has a condition to compute. No name in `stmts` is rebound ({@link reboundIn}).
 */
export const direct = (stmts: readonly Stmt[], names: ReadonlyMap<string, string> = new Map()): readonly Stmt[] => {
  const known = new Map(names);
  const nameOf = (name: string): string => known.get(name) ?? name;
  const value = (v: Value): Value => {
    switch (v.v) {
      case "var": return { ...v, name: nameOf(v.name) };
      case "field": return { ...v, of: nameOf(v.of) };
      case "make": return { ...v, fields: new Map([...v.fields].map(([name, x]) => [name, value(x)])) };
      case "call":
      case "op": return { ...v, args: v.args.map(value) };
      case "lit": return v;
    }
  };
  return stmts.flatMap((s): readonly Stmt[] => {
    switch (s.s) {
      case "return": return [{ ...s, value: value(s.value) }];
      case "let":
        if (s.value.v !== "var") return [{ ...s, value: value(s.value) }];
        known.set(s.name, nameOf(s.value.name));
        return [];
      case "branch": return [{ ...s, on: nameOf(s.on), arms: s.arms.map((a) => ({ ...a, body: direct(a.body, known) })), otherwise: direct(s.otherwise, known) }];
      case "if": {
        const yes = direct(s.yes, known);
        const no = direct(s.no, known);
        return s.cond.v === "var"
          ? [{ s: "branch", on: nameOf(s.cond.name), arms: [{ tags: ["true"], body: yes }], otherwise: no, at: s.at }]
          : [{ s: "if", cond: value(s.cond), yes, no, at: s.at }];
      }
    }
  });
};
