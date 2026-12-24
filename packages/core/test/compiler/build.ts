// Block-form programs for tests, written short: a builder for each value and term, and a few declared types to use. Everything is at one place in the source.
import type { Arm, Binder, BlockFn, BlockLaw, Exp, ListExp, Rounds, Term } from "../../src/compiler/block.ts";
import type { BlockProgram, Types } from "../../src/compiler/pass.ts";
import { BOOL, type Decl, type Field, INT, type K, NAT, STRING } from "../../src/ir.ts";
import type { OpName } from "../../src/ops.ts";

export const at = "app.ts:1";

export const listOf = (item: K): K => ({ k: "array", item });
export const optional = (inner: K, style: "null" | "undefined" | "nullish" = "undefined"): K => ({ k: "maybe", inner, style });
export const mapOf = (value: K, style: "record" | "map" = "record"): K => ({ k: "map", value, style, helper: "map_of" });
const ref = (name: string): K => ({ k: "ref", name });

/** A circle, a square or a dot: each has a `name`, and the first two a size of their own. */
export const SHAPE = ref("Shape");
/** `small` or `large`. */
export const SIZE = ref("Size");
/** A record of `x` and `y`. */
export const POINT = ref("Point");
/** A string, then a `Nat`. */
export const PAIR = ref("Pair");
/** A string or a `Nat`, held bare. */
export const LABEL = ref("Label");

const has = (ts: string, type: K): Field => ({ ts, bend: ts, type });
const named = (name: string) => ({ name, bendName: name, tsExpr: `App.${name}` });
const decls: readonly Decl[] = [
  {
    kind: "union", ...named("Shape"), tagKey: "kind",
    cases: [
      { tag: "circle", ctor: "Circle", fields: [has("name", STRING), has("r", NAT)] },
      { tag: "square", ctor: "Square", fields: [has("name", STRING), has("side", NAT)] },
      { tag: "dot", ctor: "Dot", fields: [has("name", STRING)] },
    ],
  },
  { kind: "enum", ...named("Size"), values: [{ value: "small", ctor: "Small" }, { value: "large", ctor: "Large" }] },
  { kind: "record", ...named("Point"), ctor: "Point", fields: [has("x", NAT), has("y", NAT)] },
  { kind: "tuple", ...named("Pair"), ctor: "Pair", items: [STRING, NAT] },
  { kind: "either", ...named("Label"), cases: [{ is: "string", ctor: "LabelString", type: STRING }, { is: "number", ctor: "LabelNumber", type: NAT }] },
];

export const b = (name: string, type: K, cases?: readonly string[]): Binder => ({ name, type, ...(cases && { cases }) });

export const v = (name: string): Exp => ({ e: "name", name, at });
export const lit = (type: K, value: string | number | boolean): Exp => ({ e: "lit", type, value, at });
export const nat = (value: number): Exp => lit(NAT, value);
export const int = (value: number): Exp => lit(INT, value);
export const text = (value: string): Exp => lit(STRING, value);
export const bool = (value: boolean): Exp => lit(BOOL, value);
export const op = (name: OpName, ...args: readonly Exp[]): Exp => ({ e: "op", op: name, args, at });
export const call = (fn: string, ...args: readonly Exp[]): Exp => ({ e: "call", fn, args, at });
export const make = (type: K, tag: string | undefined, fields: Readonly<Record<string, Exp>> = {}): Exp => ({ e: "make", type, tag, fields: new Map(Object.entries(fields)), at });
export const field = (of: Exp, name: string): Exp => ({ e: "field", of, field: name, at });
export const none = (type: K): Exp => ({ e: "none", type, at });
export const some = (type: K, value: Exp): Exp => ({ e: "some", type, value, at });
export const doing = (type: K, body: Term): Exp => ({ e: "do", type, body, at });

export const list = (item: K, ...items: readonly Exp[]): Exp => ({ e: "list", item, items, at });
export const join = (item: K, ...parts: readonly Exp[]): Exp => ({ e: "join", item, parts, at });
export const over = (how: Extract<ListExp, { e: "over" }>["how"], of: Exp, item: Binder, to: K, body: Term, index?: Binder): Exp => ({ e: "over", how, list: of, item, to, body, ...(index && { index }), at });
export const count = (of: Exp): Exp => ({ e: "count", list: of, at });
export const sort = (of: Exp, first: Binder, second: Binder, body: Term): Exp => ({ e: "sort", list: of, first, second, body, at });
export const series = (times: Exp, to: K, body: Term, index?: Binder): Exp => ({ e: "series", count: times, to, body, ...(index && { index }), at });
export const reverse = (of: Exp): Exp => ({ e: "reverse", list: of, at });
export const flat = (of: Exp): Exp => ({ e: "flat", list: of, at });
export const item = (of: Exp, index: Exp): Exp => ({ e: "item", list: of, index, at });
export const slice = (of: Exp, from: Exp, to?: Exp): Exp => ({ e: "slice", list: of, from, ...(to && { to }), at });
export const lookup = (map: Exp, key: Exp): Exp => ({ e: "lookup", map, key, at });
export const entries = (type: K, added: readonly (readonly [key: Exp, value: Exp])[], base?: Exp): Exp => ({ e: "entries", type, entries: added.map(([key, value]) => ({ key, value })), ...(base && { base }), at });
export const listing = (of: "keys" | "values", map: Exp, type: K): Exp => ({ e: "listing", of, map, item: type, at });

export const ret = (value: Exp): Term => ({ t: "return", value, at });
export const bind = (binder: Binder, value: Exp, body: Term): Term => ({ t: "let", binder, value, body, at });
export const arm = (tag: string, body: Term, as?: Binder): Arm => ({ tag, body, ...(as && { as }) });
export const match = (on: Exp, type: K, arms: readonly Arm[], ...dead: readonly string[]): Term => ({ t: "match", on, type, arms, dead, at });
/** `yes` where `cond` is true, else `no`. */
export const when = (cond: Exp, yes: Term, no: Term): Term => match(cond, BOOL, [arm("true", yes), arm("false", no)]);
export const block = (label: string, params: readonly Binder[], start: Term, body: Term): Term => ({ t: "block", label, params, start, body, at });
export const jump = (to: string, ...args: readonly Exp[]): Term => ({ t: "jump", to, args, at });
/** A path that `claim` excludes. */
export const stop = (claim: string): Term => ({ t: "stop", why: { kind: "excluded", claim }, at });
/** The end of a path that has no `return`. */
export const NO_RETURN: Term = { t: "stop", why: { kind: "no return" }, at };
/** The items of `of`. */
export const each = (of: Exp, by: Binder, index?: Binder): Rounds => ({ by: "items", list: of, item: by, ...(index && { index }) });
export const numbers = (from: Exp, to: Exp, index: Binder): Rounds => ({ by: "numbers", from, to, index });
/** A loop whose `params` each start as the value beside them. */
export const loop = (label: string, rounds: Rounds, params: readonly (readonly [Binder, Exp])[], body: Term, done: Term): Term =>
  ({ t: "loop", label, rounds, params: params.map(([binder]) => binder), init: params.map(([, first]) => first), body, done, at });

/** A function, whose id is its name. */
export const fn = (name: string, params: readonly Binder[], result: K, body: Term): BlockFn => ({ id: name, name, doc: [], params, ret: result, body, at });
export const law = (name: string, params: readonly Binder[], type: K, lhs: Exp, rhs: Exp, ...given: readonly Exp[]): BlockLaw => ({ name, doc: [], params, given, lhs, rhs, type, at });

/** A program of `fns` and `laws`, and its types: the declared ones above, and what each of its functions says of itself. */
export const programOf = (fns: readonly BlockFn[], laws: readonly BlockLaw[] = []): { readonly program: BlockProgram; readonly types: Types } => ({
  program: { fns, laws },
  types: { decls: new Map(decls.map((d) => [d.name, d])), fns: new Map(fns.map((f) => [f.id, { params: f.params.map((p) => p.type), ret: f.ret }])) },
});
