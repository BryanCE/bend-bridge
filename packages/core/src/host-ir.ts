/**
 * The language-neutral form of a host function or law, the one shape every language frontend
 * (TypeScript today; Go, Python and others later) reads its source into. Core lowers it to Bend
 * ({@link lowerFunctions}), so the translation's rules have one owner and each frontend only
 * parses its own syntax and refuses what its own language means differently.
 *
 * Control flow is already structured: a statement list runs in order; a {@link Stmt} `branch`
 * picks an arm by a variable's tag, and an arm that doesn't return falls out to the statements
 * after the branch. Frontends resolve their own fallthrough and `break` into that shape. A `let`
 * is seen by the statements after it in its own list, and never shadows a name it can see. A `set`
 * changes only the name it sets: a local bound to that variable earlier keeps the value it was given.
 *
 * @module
 */
import type { K } from "./ir.ts";
import { OPS, type OpName } from "./ops.ts";

/** Where in the host source something is, for messages: e.g. `src/payments.ts:12 step`. */
export type Where = string;

/** A host expression. Every name is a host name; core picks the Bend names. */
export type Value =
  /** A parameter or local. */
  | { readonly v: "var"; readonly name: string; readonly at: Where }
  /** A field of a value: `of.field`, by the field's host name. */
  | { readonly v: "field"; readonly of: Value; readonly field: string; readonly at: Where }
  /** `yes` when `cond` (a bool) is true, else `no`. Only the chosen side is evaluated. */
  | { readonly v: "pick"; readonly cond: Value; readonly yes: Value; readonly no: Value; readonly at: Where }
  /** Whether `of`, a value of the union or string-literal type `type`, is one of `tags`. */
  | { readonly v: "is"; readonly of: Value; readonly type: K; readonly tags: readonly string[]; readonly at: Where }
  /** A constructed value of declared type `type`: a union case by its `tag` (no tag for a record), fields by host name. */
  | { readonly v: "make"; readonly type: K; readonly tag: string | undefined; readonly fields: ReadonlyMap<string, Value>; readonly at: Where }
  /** A call of another translated function, by its id. */
  | { readonly v: "call"; readonly fn: string; readonly args: readonly Value[]; readonly at: Where }
  /** An operation from the `OPS` table (ops.ts), on its arguments in order. */
  | { readonly v: "op"; readonly op: OpName; readonly args: readonly Value[]; readonly at: Where }
  /** A list of `k` items, in order. `[]` has no items. */
  | { readonly v: "list"; readonly k: K; readonly items: readonly Value[]; readonly at: Where }
  /** A literal of type `k`. */
  | { readonly v: "lit"; readonly k: K; readonly value: string | number | boolean; readonly at: Where };

/** A statement. */
export type Stmt =
  | { readonly s: "return"; readonly value: Value; readonly at: Where }
  /** Bind local `name` (of type `k`) to `value` for the statements after it. A name is bound once. */
  | { readonly s: "let"; readonly name: string; readonly k: K; readonly value: Value; readonly at: Where }
  /** Give local `name`, bound by an earlier `let`, a new value for the statements after it. */
  | { readonly s: "set"; readonly name: string; readonly value: Value; readonly at: Where }
  /** Run `body` once for each item of `list`, in order, with the item bound as `item` (of kind `k`). A local the body sets keeps its new value for the next item and after the loop. */
  | { readonly s: "each"; readonly item: string; readonly k: K; readonly list: Value; readonly body: readonly Stmt[]; readonly at: Where }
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

/** A law the developer wrote in the host language: `lhs` equals `rhs` (both of type `k`) for every value of `params` that makes each condition in `given` true. */
export type HostLaw = {
  readonly name: string;
  readonly doc: readonly string[];
  readonly params: readonly { readonly name: string; readonly k: K }[];
  /** The law's conditions, each a bool, outermost first; empty for a law that always holds. */
  readonly given: readonly Value[];
  readonly lhs: Value;
  readonly rhs: Value;
  readonly k: K;
  readonly at: Where;
};

/** The values directly inside `v`. */
export const partsOf = (v: Value): readonly Value[] => {
  switch (v.v) {
    case "field":
    case "is": return [v.of];
    case "pick": return [v.cond, v.yes, v.no];
    case "make": return [...v.fields.values()];
    case "call":
    case "op": return v.args;
    case "list": return v.items;
    case "var":
    case "lit": return [];
  }
};

/** `v` with each value directly inside it replaced by what `to` makes of it; `to` gets its place in {@link partsOf}. */
export const mapParts = (v: Value, to: (part: Value, place: number) => Value): Value => {
  switch (v.v) {
    case "field":
    case "is": return { ...v, of: to(v.of, 0) };
    case "pick": return { ...v, cond: to(v.cond, 0), yes: to(v.yes, 1), no: to(v.no, 2) };
    case "make": return { ...v, fields: new Map([...v.fields].map(([name, x], i) => [name, to(x, i)])) };
    case "call":
    case "op": return { ...v, args: v.args.map(to) };
    case "list": return { ...v, items: v.items.map(to) };
    case "var":
    case "lit": return v;
  }
};

/** What {@link kindOf} can't read off a value: the type of a variable, of what a function returns and of a field. Each is undefined for a name it doesn't know. */
export type Kinds = {
  readonly variable: (name: string) => K | undefined;
  readonly result: (fn: string) => K | undefined;
  readonly field: (of: Value, field: string) => K | undefined;
};

/** The type of `v`; undefined when it reads something `kinds` doesn't know. */
export const kindOf = (v: Value, kinds: Kinds): K | undefined => {
  switch (v.v) {
    case "var": return kinds.variable(v.name);
    case "field": return kinds.field(v.of, v.field);
    case "pick": return kindOf(v.yes, kinds) ?? kindOf(v.no, kinds);
    case "is": return { k: "bool" };
    case "make": return v.type;
    case "call": return kinds.result(v.fn);
    case "op": return OPS[v.op].ret;
    case "list": return { k: "array", item: v.k };
    case "lit": return v.k;
  }
};

/** `v` and every value inside it. */
const within = (v: Value): readonly Value[] => [v, ...partsOf(v).flatMap(within)];

/** The statement lists inside `s`, one per side it can take. */
const sidesOf = (s: Stmt): readonly (readonly Stmt[])[] => {
  switch (s.s) {
    case "branch": return [...s.arms.map((a) => a.body), s.otherwise];
    case "if": return [s.yes, s.no];
    case "each": return [s.body];
    case "return":
    case "let":
    case "set": return [];
  }
};

/** The value `s` itself computes, if any. */
export const ownValue = (s: Stmt): readonly Value[] => {
  switch (s.s) {
    case "return":
    case "let":
    case "set": return [s.value];
    case "if": return [s.cond];
    case "each": return [s.list];
    case "branch": return [];
  }
};

/** `s` with the value it itself computes, if any, replaced by what `to` makes of it. */
export const mapOwnValue = (s: Stmt, to: (value: Value) => Value): Stmt => {
  switch (s.s) {
    case "return":
    case "let":
    case "set": return { ...s, value: to(s.value) };
    case "if": return { ...s, cond: to(s.cond) };
    case "each": return { ...s, list: to(s.list) };
    case "branch": return s;
  }
};

/** Every statement in `stmts`, on any path. */
const statementsIn = (stmts: readonly Stmt[]): readonly Stmt[] => stmts.flatMap((s) => [s, ...sidesOf(s).flatMap(statementsIn)]);

/** The value each statement in `stmts` computes, on any path. */
const valuesOf = (stmts: readonly Stmt[]): readonly Value[] => statementsIn(stmts).flatMap(ownValue);

/** What `v` reads of its variables, in order: all of one, or only its `field`. */
const readsIn = (v: Value): readonly { readonly name: string; readonly field?: string }[] =>
  v.v === "var" ? [{ name: v.name }] : v.v === "field" && v.of.v === "var" ? [{ name: v.of.name, field: v.field }] : partsOf(v).flatMap(readsIn);

/** The ids of the functions `values` call, at any depth. */
export const callsIn = (...values: readonly Value[]): readonly string[] => values.flatMap(within).flatMap((v) => (v.v === "call" ? [v.fn] : []));

/** The ids of the functions `stmts` call, on any path. */
export const callsOf = (stmts: readonly Stmt[]): readonly string[] => callsIn(...valuesOf(stmts));

/** The locals `stmts` give a new value, on any path. */
export const setIn = (stmts: readonly Stmt[]): readonly string[] => statementsIn(stmts).flatMap((s) => (s.s === "set" ? [s.name] : []));

/** The variables `v` reads, each once, in the order it first reads them. */
export const readsOf = (v: Value): readonly string[] => [...new Set(readsIn(v).map((r) => r.name))];

const branchesOn = (name: string, stmts: readonly Stmt[]): boolean => statementsIn(stmts).some((s) => s.s === "branch" && s.on === name);

/** Whether `stmts` read variable `name`: whole, by its tag, or by a field (only `field`, when given). */
export const uses = (name: string, stmts: readonly Stmt[], field?: string): boolean =>
  branchesOn(name, stmts) || valuesOf(stmts).flatMap(readsIn).some((r) => r.name === name && (field === undefined || r.field === undefined || r.field === field));

/** `name` and every local in `stmts` that may hold its value, by being bound or set to it. */
const holdersOf = (name: string, stmts: readonly Stmt[]): ReadonlySet<string> => {
  const holders = new Set([name]);
  const copies = statementsIn(stmts).flatMap((s) => ((s.s === "let" || s.s === "set") && s.value.v === "var" ? [{ to: s.name, from: s.value.name }] : []));
  // One pass per copy reaches the end of the longest chain of copies.
  for (const _ of copies) for (const c of copies) if (holders.has(c.from)) holders.add(c.to);
  return holders;
};

/** Whether `stmts` depend on which case variable `name` is: they branch on it, or read a field of it, by its own name or a local's. `stmts` are {@link direct}. */
export const looksInside = (name: string, stmts: readonly Stmt[]): boolean => {
  const holders = holdersOf(name, stmts);
  return [...holders].some((n) => branchesOn(n, stmts)) || valuesOf(stmts).flatMap(readsIn).some((r) => r.field !== undefined && holders.has(r.name));
};

/** Every place `stmts` bind a name already visible there (one of `visible`, or a `let` before it): by a `let`, or as a loop's item. */
export const reboundIn = (visible: readonly string[], stmts: readonly Stmt[]): readonly { readonly name: string; readonly at: Where }[] => {
  const seen = new Set(visible);
  return stmts.flatMap((s) => {
    if (s.s === "let") {
      if (seen.has(s.name)) return [{ name: s.name, at: s.at }];
      seen.add(s.name);
      return [];
    }
    if (s.s === "each") return [...(seen.has(s.item) ? [{ name: s.item, at: s.at }] : []), ...reboundIn([...seen, s.item], s.body)];
    return sidesOf(s).flatMap((side) => reboundIn([...seen], side));
  });
};

/**
 * `stmts` with every variable named directly: a local bound to a plain variable is that variable,
 * and an `if` on a plain variable is a branch on it. So one variable never goes by two names, and
 * an `if` that is left has a condition to compute. A local keeps its own name when it or the
 * variable is in `sets`, the names the function sets: the two hold different values after that.
 * No name in `stmts` is rebound ({@link reboundIn}).
 */
export const direct = (stmts: readonly Stmt[], sets: ReadonlySet<string> = new Set(setIn(stmts)), names: ReadonlyMap<string, string> = new Map()): readonly Stmt[] => {
  const known = new Map(names);
  const nameOf = (name: string): string => known.get(name) ?? name;
  const value = (v: Value): Value => (v.v === "var" ? { ...v, name: nameOf(v.name) } : mapParts(v, value));
  const side = (body: readonly Stmt[]): readonly Stmt[] => direct(body, sets, known);
  return stmts.flatMap((s): readonly Stmt[] => {
    switch (s.s) {
      case "return":
      case "set": return [{ ...s, value: value(s.value) }];
      case "let": {
        const from = s.value.v === "var" ? nameOf(s.value.name) : undefined;
        if (from === undefined || sets.has(s.name) || sets.has(from)) return [{ ...s, value: value(s.value) }];
        known.set(s.name, from);
        return [];
      }
      case "each": return [{ ...s, list: value(s.list), body: side(s.body) }];
      case "branch": return [{ ...s, on: nameOf(s.on), arms: s.arms.map((a) => ({ ...a, body: side(a.body) })), otherwise: side(s.otherwise) }];
      case "if": {
        const yes = side(s.yes);
        const no = side(s.no);
        return s.cond.v === "var"
          ? [{ s: "branch", on: nameOf(s.cond.name), arms: [{ tags: ["true"], body: yes }], otherwise: no, at: s.at }]
          : [{ s: "if", cond: value(s.cond), yes, no, at: s.at }];
      }
    }
  });
};
