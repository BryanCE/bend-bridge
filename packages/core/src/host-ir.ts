/**
 * The language-neutral form of a host function or law, the one shape every language frontend
 * (TypeScript today; Go, Python and others later) reads its source into. Core lowers it to Bend
 * ({@link lowerFunctions}), so the translation's rules have one owner and each frontend only
 * parses its own syntax and refuses what its own language means differently.
 *
 * Control flow is already structured: a statement list runs in order; a {@link Stmt} `branch`
 * picks an arm by a variable's tag, and an arm that doesn't return falls out to the statements
 * after the branch. Frontends resolve their own fallthrough, and a `break` that ends a switch, into that shape. A `let`
 * is seen by the statements after it in its own list, and never shadows a name it can see. A `set`
 * changes only the name it sets: a local bound to that variable earlier keeps the value it was given.
 *
 * A variable of an optional type is its inner value where a `branch` on it shows it is present: inside
 * the `some` arm, and after the branch when that is the only arm that goes on. Everywhere else, and
 * once it is set again, it is optional. A variable of an `either` type is its plain value, of that case's type, where only one case
 * is left: in an arm for one case, and after the branch when that is the only one that goes on. Elsewhere it is the whole `either`.
 * That holds once for each type inside the one before it: an optional `either` is that `either` where it is present, and its plain value
 * where one case of that is left too. The name a `cases` gives its value follows the same rule. {@link opened} is the one owner of it.
 *
 * @module
 */
import { BOOL, INT, NAT, type K, type PlainType } from "./ir.ts";
import { OPS, type OpName } from "./ops.ts";
import { oncePer } from "./remember.ts";

/** Where in the host source something is, for messages: e.g. `src/payments.ts:12 step`. */
export type Where = string;

/** A host expression. Every name is a host name; core picks the Bend names. */
export type Value =
  /** A parameter or local. */
  | { readonly v: "var"; readonly name: string; readonly at: Where }
  /** A field of a value: `of.field`, by the field's host name. */
  | { readonly v: "field"; readonly of: Value; readonly field: string; readonly at: Where }
  /** The element of the tuple `of` at the fixed position `index`, from 0. */
  | { readonly v: "item"; readonly of: Value; readonly index: number; readonly at: Where }
  /** `yes` when `cond` (a bool) is true, else `no`. Only the chosen side is evaluated. */
  | { readonly v: "pick"; readonly cond: Value; readonly yes: Value; readonly no: Value; readonly at: Where }
  /** Whether `of`, a value of the union, `either`, string-literal or optional type `type`, is one of `tags` (`"none"` and `"some"` for an optional, a case's `is` for an `either`). */
  | { readonly v: "is"; readonly of: Value; readonly type: K; readonly tags: readonly string[]; readonly at: Where }
  /** A constructed value of declared type `type`: a union case by its `tag` (no tag for a record), fields by host name. A tuple is a `tuple`. */
  | { readonly v: "make"; readonly type: K; readonly tag: string | undefined; readonly fields: ReadonlyMap<string, Value>; readonly at: Where }
  /** The plain value `value` as the case `is` of the `either` named `type`. The host holds it bare, so it is written wherever a plain value goes where an `either` is expected. */
  | { readonly v: "wrap"; readonly type: string; readonly is: PlainType; readonly value: Value; readonly at: Where }
  /** A tuple of the declared tuple type `k`, one item for each of its elements, in order. */
  | { readonly v: "tuple"; readonly items: readonly Value[]; readonly k: K; readonly at: Where }
  /** A call of another translated function, by its id. */
  | { readonly v: "call"; readonly fn: string; readonly args: readonly Value[]; readonly at: Where }
  /** An operation from the `OPS` table (ops.ts), on its arguments in order. */
  | { readonly v: "op"; readonly op: OpName; readonly args: readonly Value[]; readonly at: Where }
  /** A list of `k` items, in order. `[]` has no items. */
  | { readonly v: "list"; readonly k: K; readonly items: readonly Value[]; readonly at: Where }
  /** The lists `parts`, in order, as one list of `k`. A frontend writes a single item among them as a one-item `list`. */
  | { readonly v: "join"; readonly k: K; readonly parts: readonly Value[]; readonly at: Where }
  /**
   * A value computed from every item of `list`, in order. `item` names the current item (of type `k`) inside `body`, and never
   * shadows a name `body` can see. `index`, where it is given, names that item's position there, a `Nat` counted from 0, under the same rule.
   * `some`: whether `body` (a bool) holds for an item. `every`: whether it holds for all. `filter`: the items it holds for.
   * `find`: the first item it holds for, as an optional value: absent when it holds for none.
   * `findIndex`: the position of the first item it holds for, from 0, as an `Int`: -1 when it holds for none.
   * `map`: `body` of each item, a list of `to`. `count`: how many items; it has no `item`, `body` or `to`.
   * `fold`: the last value of `acc`, of type `to`. `acc` starts as `init`, which can't see it, and each item makes it `body`. It is named as `item` is.
   */
  | { readonly v: "over"; readonly how: "some" | "every" | "filter" | "find" | "findIndex"; readonly list: Value; readonly item: string; readonly index?: string; readonly k: K; readonly body: Value; readonly at: Where }
  | { readonly v: "over"; readonly how: "map"; readonly list: Value; readonly item: string; readonly index?: string; readonly k: K; readonly to: K; readonly body: Value; readonly at: Where }
  | { readonly v: "over"; readonly how: "fold"; readonly list: Value; readonly item: string; readonly index?: string; readonly k: K; readonly acc: string; readonly init: Value; readonly to: K; readonly body: Value; readonly at: Where }
  | { readonly v: "over"; readonly how: "count"; readonly list: Value; readonly k: K; readonly at: Where }
  /**
   * The items of `list`, each of type `k`, in the order `body` gives, as a list of their own: `list` stays as it is. `body`, a bool, says that
   * `first` goes no later than `second`, two items it names as an `over` names its item. Items it holds for both ways round keep their order.
   */
  | { readonly v: "sort"; readonly list: Value; readonly first: string; readonly second: string; readonly k: K; readonly body: Value; readonly at: Where }
  /** The list of `body`, an item of type `to`, for each whole number from 0 up to but not including `count`, a `Nat`, in order. `index`, where it is given, names that number inside `body`, as an `over` names a position. */
  | { readonly v: "series"; readonly count: Value; readonly index?: string; readonly to: K; readonly body: Value; readonly at: Where }
  /** The items of `list`, last first, as a list of their own: `list` stays as it is. */
  | { readonly v: "reverse"; readonly list: Value; readonly at: Where }
  /** The items of each list in `list`, a list of lists, in order, as one list. */
  | { readonly v: "flat"; readonly list: Value; readonly at: Where }
  /** The item of `list` at position `index` (a `Nat`), from 0, as an optional value: absent where the list has no such position. */
  | { readonly v: "at"; readonly list: Value; readonly index: Value; readonly at: Where }
  /** The items of `list` from position `from` up to but not including `to`, or up to the end with no `to`. Both are `Nat`; a position past the end is the end. */
  | { readonly v: "slice"; readonly list: Value; readonly from: Value; readonly to?: Value; readonly at: Where }
  /** The value `map` has at `key`, a string, as an optional value: absent where the map has no such key of its own. */
  | { readonly v: "lookup"; readonly map: Value; readonly key: Value; readonly at: Where }
  /** A value of the map type `k`: `base` (a map of the same values), or an empty map with no `base`, with each of `entries` set in order. A key set twice has its last value. */
  | { readonly v: "entries"; readonly entries: readonly { readonly key: Value; readonly value: Value }[]; readonly base?: Value; readonly k: K; readonly at: Where }
  /**
   * The keys or the values of `map`, each of type `k`, as a list in no promised order: Bend lists a map in another order than the host does.
   * A frontend writes it only where the answer is the same in any order: how many there are, or whether some or every one passes a test that reads no position.
   */
  | { readonly v: "listing"; readonly of: "keys" | "values"; readonly map: Value; readonly k: K; readonly at: Where }
  /** The absent value of the optional type `k` (`undefined` or `null` in the host). */
  | { readonly v: "none"; readonly k: K; readonly at: Where }
  /** `value`, present, as a value of the optional type `k`. A frontend writes it wherever a plain value goes where an optional one is expected. */
  | { readonly v: "some"; readonly value: Value; readonly k: K; readonly at: Where }
  /**
   * `some` when the optional value `of` is present, else `none`. `name` is the inner value inside `some`, and never shadows a name
   * `some` can see. Only the chosen side is computed, and both have the type of the whole. `a ?? b` has the inner value itself as its
   * `some` ({@link fallsBack}).
   */
  | { readonly v: "when"; readonly of: Value; readonly name: string; readonly some: Value; readonly none: Value; readonly at: Where }
  /**
   * `body`, where `name` holds `value`, of type `k`: a local inside an expression. `value` is computed once, where the whole is, however many
   * times `body` reads it, and can't see `name`. That never shadows a name `body` can see, as a `let` doesn't, and nothing outside `body` sees it.
   */
  | { readonly v: "bind"; readonly name: string; readonly k: K; readonly value: Value; readonly body: Value; readonly at: Where }
  /**
   * The value for the case that `on`, a value of the union or `either` type `type`, is: that of the first of `arms` listing its tag, or `otherwise`
   * for a tag no arm lists. `name` is that value inside each arm, known to be one of the arm's cases, and inside `otherwise`, known to be
   * none of the listed ones, so a field of that case is read from `name`. Where one case of an `either` is left, `name` is the plain value
   * itself, of that case's type. It never shadows a name an arm can see. Only the chosen side is
   * computed, and each has the type of the whole. `left` is as a `branch` has it.
   */
  | { readonly v: "cases"; readonly on: Value; readonly name: string; readonly type: K; readonly arms: readonly { readonly tags: readonly string[]; readonly value: Value }[]; readonly otherwise: Value; readonly left?: readonly string[]; readonly at: Where }
  /** A literal of type `k`. */
  | { readonly v: "lit"; readonly k: K; readonly value: string | number | boolean; readonly at: Where };

/** A statement. */
export type Stmt =
  | { readonly s: "return"; readonly value: Value; readonly at: Where }
  /** Bind local `name` (of type `k`) to `value` for the statements after it. A name is bound once. */
  | { readonly s: "let"; readonly name: string; readonly k: K; readonly value: Value; readonly at: Where }
  /** Give local `name`, bound by an earlier `let`, a new value for the statements after it. */
  | { readonly s: "set"; readonly name: string; readonly value: Value; readonly at: Where }
  /** Run `body` once for each item of `list`, in order, with the item bound as `item` (of kind `k`), and its position as `index` (a `Nat`, counted from 0) where that is given. The body can't set `index`. A local the body sets keeps its new value for the next item and after the loop. */
  | { readonly s: "each"; readonly item: string; readonly index?: string; readonly k: K; readonly list: Value; readonly body: readonly Stmt[]; readonly at: Where }
  /** Runs `body` with `index` at `from`, then `from + 1`, up to but not including `to`; no rounds when `to <= from`. Both are `Nat`, computed once before the loop. Locals the body sets carry over, as in `each`. The body can't set `index`. */
  | { readonly s: "count"; readonly index: string; readonly from: Value; readonly to: Value; readonly body: readonly Stmt[]; readonly at: Where }
  /** Ends this round of the nearest loop and goes on with the next one. */
  | { readonly s: "continue"; readonly at: Where }
  /** Ends the nearest loop; the statements after the loop run next. */
  | { readonly s: "break"; readonly at: Where }
  /** Run `yes` when `cond` (a bool) is true, else `no`. A side that doesn't return continues after the `if`. */
  | { readonly s: "if"; readonly cond: Value; readonly yes: readonly Stmt[]; readonly no: readonly Stmt[]; readonly at: Where }
  /**
   * Branch on variable `on`'s tag (a union case, an `either`'s `is`, an enum value, a bool's `"true"` or `"false"`, or an optional's `"none"` or
   * `"some"`). The first arm listing the tag runs; a tag no arm lists runs `otherwise`. An arm that doesn't return continues after
   * the branch. In the `some` arm of an optional, `on` is the inner value, with the inner type; in an arm for one case of an `either`,
   * it is the plain value, with that case's type. `left` is the tags it can have here, where that is known to be fewer than its type has: no
   * frontend writes it, `withCasesLeft` finds it.
   */
  | { readonly s: "branch"; readonly on: string; readonly arms: readonly { readonly tags: readonly string[]; readonly body: readonly Stmt[] }[]; readonly otherwise: readonly Stmt[]; readonly left?: readonly string[]; readonly at: Where };

type Branch = Extract<Stmt, { s: "branch" }>;

/** A statement that runs its body in rounds. */
export type LoopStmt = Extract<Stmt, { s: "each" | "count" }>;

/** A read of one part of a value, from the case it is: a field, or a tuple's element. */
export type PartRead = Extract<Value, { v: "field" | "item" }>;

export const isPartRead = (v: Value): v is PartRead => v.v === "field" || v.v === "item";

/** What `read`'s part goes by among the fields of its case: a field's host name, or an element's position. */
export const partName = (read: PartRead): string => (read.v === "item" ? String(read.index) : read.field);

/** A value chosen by the case of a union or an `either`. */
export type Cases = Extract<Value, { v: "cases" }>;

/** A value computed from every item of a list. */
type Over = Extract<Value, { v: "over" }>;

/** An {@link Over} with a body, which it computes for an item at a time. */
export type OverItems = Exclude<Over, { how: "count" }>;

/** A list put in order. */
export type Sort = Extract<Value, { v: "sort" }>;

/** A list made from a count. */
export type Series = Extract<Value, { v: "series" }>;

/** A value with a body, which is computed for the items of a list, or for each number below a count, and sees names of its own ({@link bodyVariables}). */
export type WithBody = OverItems | Sort | Series;

export const hasBody = (v: Value): v is WithBody => v.v === "sort" || v.v === "series" || (v.v === "over" && v.how !== "count");

/** An {@link Over} that builds one value up. */
export type Fold = Extract<Over, { how: "fold" }>;

/** A name a body can read, and its type. */
type Variable = { readonly name: string; readonly k: K };

/** The names a body that is run for each item of a list has for one: for the item, of type `k`, and for its position where that is given. */
export type ItemNames = { readonly item: string; readonly k: K; readonly index?: string };

/** The variables {@link ItemNames} are for: the item, then its position. */
const itemVariables = ({ item, k, index }: ItemNames): readonly [Variable, ...Variable[]] => [{ name: item, k }, ...(index === undefined ? [] : [{ name: index, k: NAT }])];

/** The variables loop `s` binds anew in each round, and their types: the item of a list and its position where that has a name, or the index a counted loop is at. Only the body sees them. */
export const roundVariables = (s: LoopStmt): readonly [Variable, ...Variable[]] => (s.s === "each" ? itemVariables(s) : [{ name: s.index, k: NAT }]);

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

/** `law` as a function of its parameters: it returns a list of the law's two sides, and reaches its end without returning where a condition doesn't hold. Its id is the law's name, which no function has: theirs name a file. */
export const lawAsFn = ({ name, doc, params, given, lhs, rhs, k, at }: HostLaw): HostFn => ({
  id: name, name, doc, params, ret: { k: "array", item: k }, at,
  body: given.reduceRight<readonly Stmt[]>((yes, cond) => [{ s: "if", cond, yes, no: [], at }], [{ s: "return", value: { v: "list", k, items: [lhs, rhs], at }, at }]),
});

/** The variables only the body of `v` sees, and their types. */
export const bodyVariables = (v: WithBody): readonly Variable[] => {
  if (v.v === "sort") return [{ name: v.first, k: v.k }, { name: v.second, k: v.k }];
  if (v.v === "series") return v.index === undefined ? [] : [{ name: v.index, k: NAT }];
  return [...(v.how === "fold" ? [{ name: v.acc, k: v.to }] : []), ...itemVariables(v)];
};

/** The values directly inside `v` that are computed once, before its first item. */
export const beforeItems = (v: Over | Sort | Series): readonly Value[] => (v.v === "series" ? [v.count] : v.v === "over" && v.how === "fold" ? [v.list, v.init] : [v.list]);

/** The loop that computes `v`: a local `acc` that holds `init` before it holds the value of `v` after it. */
export const foldLoop = (v: Fold): LoopStmt => ({ s: "each", item: v.item, ...(v.index !== undefined && { index: v.index }), k: v.k, list: v.list, body: [{ s: "set", name: v.acc, value: v.body, at: v.at }], at: v.at });

/** The values directly inside `v`. */
export const partsOf = (v: Value): readonly Value[] => {
  switch (v.v) {
    case "field":
    case "item":
    case "is": return [v.of];
    case "wrap":
    case "some": return [v.value];
    case "when": return [v.of, v.some, v.none];
    case "bind": return [v.value, v.body];
    case "cases": return [v.on, ...v.arms.map((arm) => arm.value), v.otherwise];
    case "pick": return [v.cond, v.yes, v.no];
    case "make": return [...v.fields.values()];
    case "call":
    case "op": return v.args;
    case "list":
    case "tuple": return v.items;
    case "join": return v.parts;
    case "sort":
    case "series":
    case "over": return hasBody(v) ? [...beforeItems(v), v.body] : beforeItems(v);
    case "reverse":
    case "flat": return [v.list];
    case "at": return [v.list, v.index];
    case "slice": return [v.list, v.from, ...(v.to ? [v.to] : [])];
    case "lookup": return [v.map, v.key];
    case "listing": return [v.map];
    case "entries": return [...(v.base ? [v.base] : []), ...v.entries.flatMap(({ key, value }) => [key, value])];
    case "var":
    case "none":
    case "lit": return [];
  }
};

const mapOver = (v: Over, to: (part: Value, place: number) => Value): Value => {
  switch (v.how) {
    case "count": return { ...v, list: to(v.list, 0) };
    case "fold": return { ...v, list: to(v.list, 0), init: to(v.init, 1), body: to(v.body, 2) };
    case "some":
    case "every":
    case "filter":
    case "find":
    case "findIndex":
    case "map": return { ...v, list: to(v.list, 0), body: to(v.body, 1) };
  }
};

/** `v` with each value directly inside it replaced by what `to` makes of it; `to` gets its place in {@link partsOf}. */
export const mapParts = (v: Value, to: (part: Value, place: number) => Value): Value => {
  switch (v.v) {
    case "field":
    case "item":
    case "is": return { ...v, of: to(v.of, 0) };
    case "wrap":
    case "some": return { ...v, value: to(v.value, 0) };
    case "when": return { ...v, of: to(v.of, 0), some: to(v.some, 1), none: to(v.none, 2) };
    case "bind": return { ...v, value: to(v.value, 0), body: to(v.body, 1) };
    case "cases": return { ...v, on: to(v.on, 0), arms: v.arms.map((arm, i) => ({ ...arm, value: to(arm.value, i + 1) })), otherwise: to(v.otherwise, v.arms.length + 1) };
    case "pick": return { ...v, cond: to(v.cond, 0), yes: to(v.yes, 1), no: to(v.no, 2) };
    case "make": return { ...v, fields: new Map([...v.fields].map(([name, x], i) => [name, to(x, i)])) };
    case "call":
    case "op": return { ...v, args: v.args.map(to) };
    case "list":
    case "tuple": return { ...v, items: v.items.map(to) };
    case "join": return { ...v, parts: v.parts.map(to) };
    case "over": return mapOver(v, to);
    case "sort": return { ...v, list: to(v.list, 0), body: to(v.body, 1) };
    case "series": return { ...v, count: to(v.count, 0), body: to(v.body, 1) };
    case "reverse":
    case "flat": return { ...v, list: to(v.list, 0) };
    case "at": return { ...v, list: to(v.list, 0), index: to(v.index, 1) };
    case "slice": return { ...v, list: to(v.list, 0), from: to(v.from, 1), ...(v.to && { to: to(v.to, 2) }) };
    case "lookup": return { ...v, map: to(v.map, 0), key: to(v.key, 1) };
    case "listing": return { ...v, map: to(v.map, 0) };
    case "entries": {
      const first = v.base ? 1 : 0;
      return { ...v, ...(v.base && { base: to(v.base, 0) }), entries: v.entries.map(({ key, value }, i) => ({ key: to(key, first + 2 * i), value: to(value, first + 2 * i + 1) })) };
    }
    case "var":
    case "none":
    case "lit": return v;
  }
};

/** The type of an `over`'s value. */
export const overKind = (v: Over): K => {
  switch (v.how) {
    case "some":
    case "every": return BOOL;
    case "filter": return { k: "array", item: v.k };
    case "find": return optionalOf(v.k);
    case "findIndex": return INT;
    case "map": return { k: "array", item: v.to };
    case "fold": return v.to;
    case "count": return NAT;
  }
};

/** The type a present value of type `k` has: the inner type of an optional one, else `k`. */
export const innerOf = (k: K): K => (k.k === "maybe" ? k.inner : k);

/** The type of an optional `inner` core makes itself: absent is `undefined`, as the host gives for a list position with no item, a key a map lacks, and where it finds none. */
export const optionalOf = (inner: K): K => ({ k: "maybe", inner, style: "undefined" });

/** The type of a value that is one of type `a` or one of type `b`, which differ at most in how they spell absent. Where only one is known, it is that one. */
export const eitherKind = (a: K | undefined, b: K | undefined): K | undefined => (a?.k === "maybe" && b?.k === "maybe" && a.style !== b.style ? { ...a, style: "nullish" } : (a ?? b));

/**
 * What {@link kindOf} can't read off a value: the type of a variable, of what a function returns and of a field, or a tuple's element by its {@link partName}.
 * Each is undefined for a name it doesn't know. `inCase` is what is known where the name `v` gives its value is the case `tag`, or with no `tag` one that no arm lists,
 * and `naming` where variable `name` has type `k`.
 */
export type Kinds = {
  readonly variable: (name: string) => K | undefined;
  readonly result: (fn: string) => K | undefined;
  readonly field: (of: Value, field: string) => K | undefined;
  readonly inCase: (v: Cases, tag: string | undefined) => Kinds;
  readonly naming: (name: string, k: K) => Kinds;
};

/** The type of `v`; undefined when it reads something `kinds` doesn't know. */
export const kindOf = (v: Value, kinds: Kinds): K | undefined => {
  switch (v.v) {
    case "var": return kinds.variable(v.name);
    case "field":
    case "item": return kinds.field(v.of, partName(v));
    case "pick": return eitherKind(kindOf(v.yes, kinds), kindOf(v.no, kinds));
    case "is": return BOOL;
    case "make": return v.type;
    case "wrap": return { k: "ref", name: v.type };
    case "call": return kinds.result(v.fn);
    case "op": return OPS[v.op].ret;
    case "list":
    case "join":
    case "sort":
    case "listing": return { k: "array", item: v.k };
    case "over": return overKind(v);
    case "series": return { k: "array", item: v.to };
    case "at": {
      const list = kindOf(v.list, kinds);
      return list?.k === "array" ? optionalOf(list.item) : undefined;
    }
    case "reverse":
    case "slice": return kindOf(v.list, kinds);
    case "flat": {
      const lists = kindOf(v.list, kinds);
      return lists?.k === "array" && lists.item.k === "array" ? lists.item : undefined;
    }
    case "lookup": {
      const map = kindOf(v.map, kinds);
      return map?.k === "map" ? optionalOf(map.value) : undefined;
    }
    case "tuple":
    case "entries":
    case "none":
    case "some":
    case "lit": return v.k;
    // `kinds` may not know the inner value, which only `some` reads.
    case "when": return eitherKind(kindOf(v.none, kinds), kindOf(v.some, kinds));
    case "bind": return kindOf(v.body, kinds.naming(v.name, v.k));
    case "cases": return v.arms.reduce((k, arm) => eitherKind(k, kindOf(arm.value, kinds.inCase(v, arm.tags[0]))), kindOf(v.otherwise, kinds.inCase(v, undefined)));
  }
};

/** Whether `v` is `of ?? none`: where `of` is present, `v` is its inner value. */
export const fallsBack = ({ name, some }: Extract<Value, { v: "when" }>): boolean => {
  const present = some.v === "some" ? some.value : some;
  return present.v === "var" && present.name === name;
};

/** `v` and every value inside it. */
export const within = (v: Value): readonly Value[] => {
  const all: Value[] = [];
  const add = (x: Value): void => {
    all.push(x);
    partsOf(x).forEach(add);
  };
  add(v);
  return all;
};

/** An arm of a branch, or of a `cases`: the tags it is for. */
type Tags = { readonly tags: readonly string[] };

/** The arm for a case's tag: the first that lists it. */
const armFor = <Arm extends Tags>(arms: readonly Arm[], tag: string | undefined): Arm | undefined => arms.find((a) => tag !== undefined && a.tags.includes(tag));

/** What a branch runs for a case's tag. */
export const armOf = (s: Branch, tag: string | undefined): readonly Stmt[] => armFor(s.arms, tag)?.body ?? s.otherwise;

/** The value a `cases` has for a case's tag. */
export const valueFor = (v: Cases, tag: string | undefined): Value => armFor(v.arms, tag)?.value ?? v.otherwise;

/** Which of `tags` each of `arms` is run for, in order, and last those no arm lists. */
export const tagsByArm = (arms: readonly Tags[], tags: readonly string[]): readonly (readonly string[])[] => [...arms, undefined].map((arm) => tags.filter((tag) => armFor(arms, tag) === arm));

/** The statement lists inside `s`, one per side it can take. */
export const sidesOf = (s: Stmt): readonly (readonly Stmt[])[] => {
  switch (s.s) {
    case "branch": return [...s.arms.map((a) => a.body), s.otherwise];
    case "if": return [s.yes, s.no];
    case "each":
    case "count": return [s.body];
    case "return":
    case "let":
    case "set":
    case "continue":
    case "break": return [];
  }
};

/** `s` with each of the statement lists inside it replaced by what `to` makes of it. */
export const withSides = (s: Stmt, to: (side: readonly Stmt[]) => readonly Stmt[]): Stmt => {
  switch (s.s) {
    case "branch": return { ...s, arms: s.arms.map((a) => ({ ...a, body: to(a.body) })), otherwise: to(s.otherwise) };
    case "if": return { ...s, yes: to(s.yes), no: to(s.no) };
    case "each":
    case "count": return { ...s, body: to(s.body) };
    case "return":
    case "let":
    case "set":
    case "continue":
    case "break": return s;
  }
};

/** The values `s` itself computes, in order. */
export const ownValues = (s: Stmt): readonly Value[] => {
  switch (s.s) {
    case "return":
    case "let":
    case "set": return [s.value];
    case "if": return [s.cond];
    case "each": return [s.list];
    case "count": return [s.from, s.to];
    case "continue":
    case "break":
    case "branch": return [];
  }
};

/** `s` with each value it itself computes replaced by what `to` makes of it; `to` gets its place in {@link ownValues}. */
export const mapOwnValues = (s: Stmt, to: (value: Value, place: number) => Value): Stmt => {
  switch (s.s) {
    case "return":
    case "let":
    case "set": return { ...s, value: to(s.value, 0) };
    case "if": return { ...s, cond: to(s.cond, 0) };
    case "each": return { ...s, list: to(s.list, 0) };
    case "count": return { ...s, from: to(s.from, 0), to: to(s.to, 1) };
    case "continue":
    case "break":
    case "branch": return s;
  }
};

/** What a statement does, on any path through it. Statements never change, so each is gone through once, whoever asks: a list is what its statements are. */
type Summary = {
  /** The statement, then every one inside it. */
  readonly all: readonly Stmt[];
  /** The value each of those computes. */
  readonly values: readonly Value[];
  /** The fields they read of each variable, by {@link partName}; `undefined` is one read whole. */
  readonly reads: ReadonlyMap<string, ReadonlySet<string | undefined>>;
  /** The variables they branch on. */
  readonly branches: ReadonlySet<string>;
  /** The locals they give a new value, in order. */
  readonly sets: readonly string[];
  /** The ids of the functions they call, in order. */
  readonly calls: readonly string[];
};

const summaryOf = oncePer((s: Stmt): Summary => {
  const inside = sidesOf(s).flat().map(summaryOf);
  const own = ownValues(s);
  const reads = new Map<string, Set<string | undefined>>();
  const read = (name: string, field: string | undefined): void => void reads.set(name, (reads.get(name) ?? new Set<string | undefined>()).add(field));
  for (const v of own) for (const r of readsIn(v)) read(r.name, r.field);
  for (const x of inside) for (const [name, fields] of x.reads) for (const field of fields) read(name, field);
  return {
    all: [s, ...inside.flatMap((x) => x.all)],
    values: [...own, ...inside.flatMap((x) => x.values)],
    reads,
    branches: new Set([...(s.s === "branch" ? [s.on] : []), ...inside.flatMap((x) => [...x.branches])]),
    sets: [...(s.s === "set" ? [s.name] : []), ...inside.flatMap((x) => x.sets)],
    calls: [...callsIn(...own), ...inside.flatMap((x) => x.calls)],
  };
});

/** Every statement in `stmts`, on any path. */
const statementsIn = (stmts: readonly Stmt[]): readonly Stmt[] => stmts.flatMap((s) => summaryOf(s).all);

/** Every `return` in `stmts`, on any path. */
export const returnsIn = (stmts: readonly Stmt[]): readonly Extract<Stmt, { s: "return" }>[] => statementsIn(stmts).flatMap((s) => (s.s === "return" ? [s] : []));

/** The ways `stmts` leave a round of the loop they are in, on any path. A `continue` or `break` of a loop inside them is that loop's own. */
export const jumpsIn = (stmts: readonly Stmt[]): ReadonlySet<"continue" | "break"> =>
  new Set(stmts.flatMap((s) => (s.s === "continue" || s.s === "break" ? [s.s] : s.s === "each" || s.s === "count" ? [] : sidesOf(s).flatMap((side) => [...jumpsIn(side)]))));

/** The value each statement in `stmts` computes, on any path. */
const valuesOf = (stmts: readonly Stmt[]): readonly Value[] => stmts.flatMap((s) => summaryOf(s).values);

/** The values directly inside `v`, as {@link partsOf} gives them, each with the names `v` binds for it alone: the {@link bodyVariables} of an `over` or a `sort`, the inner value of a `when`, the value of a `bind` and the known value of a `cases`. */
const partsNaming = (v: Value): readonly { readonly part: Value; readonly own: readonly string[] }[] => {
  const naming = (part: Value, ...own: readonly string[]) => ({ part, own });
  if (hasBody(v)) return [...beforeItems(v).map((part) => naming(part)), naming(v.body, ...bodyVariables(v).map((x) => x.name))];
  if (v.v === "when") return [naming(v.of), naming(v.some, v.name), naming(v.none)];
  if (v.v === "bind") return [naming(v.value), naming(v.body, v.name)];
  if (v.v === "cases") return [naming(v.on), ...v.arms.map((arm) => naming(arm.value, v.name)), naming(v.otherwise, v.name)];
  return partsOf(v).map((part) => naming(part));
};

/** What `v` reads of its variables, in order: all of one, or only its `field`, by {@link partName}. The names a value inside it binds are its own, so they are left out. */
const readsIn = oncePer((v: Value): readonly { readonly name: string; readonly field?: string }[] => {
  if (v.v === "var") return [{ name: v.name }];
  if (isPartRead(v) && v.of.v === "var") return [{ name: v.of.name, field: partName(v) }];
  return partsNaming(v).flatMap(({ part, own }) => (own.length ? readsIn(part).filter((r) => !own.includes(sourceName(r.name))) : readsIn(part)));
});

/** The fields `v` reads of variable `name`, by {@link partName}. */
export const fieldsRead = (name: string, v: Value): readonly string[] => [...new Set(readsIn(v).flatMap((r) => (r.name === name && r.field !== undefined ? [r.field] : [])))];

/** The ids of the functions `values` call, at any depth. */
export const callsIn = (...values: readonly Value[]): readonly string[] => values.flatMap(within).flatMap((v) => (v.v === "call" ? [v.fn] : []));

/** The ids of the functions `stmts` call, on any path. */
export const callsOf = (stmts: readonly Stmt[]): readonly string[] => stmts.flatMap((s) => summaryOf(s).calls);

/** The ids of the functions `stmts` call for an item or a round: in the body of a loop, or of a value computed from the items of a list. */
export const callsInLoops = (stmts: readonly Stmt[]): readonly string[] => [
  ...statementsIn(stmts).flatMap((s) => (s.s === "each" || s.s === "count" ? callsOf(s.body) : [])),
  ...valuesOf(stmts).flatMap(within).flatMap((v) => (hasBody(v) ? callsIn(v.body) : [])),
];

/** The locals `stmts` give a new value, on any path. */
export const setIn = (stmts: readonly Stmt[]): readonly string[] => stmts.flatMap((s) => summaryOf(s).sets);

/** The variables `v` reads, each once, in the order it first reads them. */
export const readsOf = (v: Value): readonly string[] => [...new Set(readsIn(v).map((r) => r.name))];

const branchesOn = (name: string, stmts: readonly Stmt[]): boolean => stmts.some((s) => summaryOf(s).branches.has(name));

/** Whether `stmts` read variable `name`: whole, by its tag, or by a field (only `field`, when given). */
export const uses = (name: string, stmts: readonly Stmt[], field?: string): boolean =>
  stmts.some((s) => {
    const { branches, reads } = summaryOf(s);
    const fields = reads.get(name);
    return branches.has(name) || (fields !== undefined && (field === undefined || fields.has(undefined) || fields.has(field)));
  });

/** `name` and every local in `stmts` that may hold its value, by being bound or set to it. */
const holdersOf = (name: string, stmts: readonly Stmt[]): ReadonlySet<string> => {
  const copiesOf = new Map<string, string[]>();
  for (const s of statementsIn(stmts)) if ((s.s === "let" || s.s === "set") && s.value.v === "var") copiesOf.set(s.value.name, [...(copiesOf.get(s.value.name) ?? []), s.name]);
  const holders = new Set([name]);
  // A set grows while it is walked, so each holder found is followed in turn. A copy of what holds one inside it holds that inside it too.
  for (const holder of holders) for (const from of [holder, ...around(holder)]) for (const copy of copiesOf.get(from) ?? []) holders.add(movedTo(holder, from, copy) ?? copy);
  return holders;
};

/** Whether `v` reads what only some cases of variable `name` have: a field, the plain value of an `either`, or either of those by the name a `cases` on it gives. */
const readsByCase = (name: string, v: Value): boolean =>
  readsIn(v).some((r) => isInside(name, r.name) || (r.name === name && r.field !== undefined)) ||
  within(v).some((c) => c.v === "cases" && c.on.v === "var" && c.on.name === name && partsOf(c).slice(1).some((side) => readsByCase(c.name, side)));

/** Whether `stmts` depend on which case variable `name` is: they branch on it or read it by its case ({@link readsByCase}), by its own name or a local's. `stmts` are {@link direct}. */
export const looksInside = (name: string, stmts: readonly Stmt[]): boolean => {
  const values = valuesOf(stmts);
  return [...holdersOf(name, stmts)].some((n) => branchesOn(n, stmts) || values.some((v) => readsByCase(n, v)));
};

/** A name bound where it is already visible, and where. */
type Rebound = { readonly name: string; readonly at: Where };

/** Every value in `v` that binds a name ({@link partsNaming}) already visible there: one of `visible`, or what it or a value around it names. */
const reboundInValue = (visible: ReadonlySet<string>, v: Value): readonly Rebound[] =>
  partsNaming(v).flatMap(({ part, own }, place, parts) => {
    // One name bound for several parts is one mistake.
    const isFirst = (name: string): boolean => parts.findIndex((p) => p.own.includes(name)) === place;
    const again = own.filter((name, i) => (visible.has(name) && isFirst(name)) || own.indexOf(name) < i);
    return [...again.map((name) => ({ name, at: v.at })), ...reboundInValue(own.length ? new Set([...visible, ...own]) : visible, part)];
  });

/** Every place `stmts` bind a name already visible there (one of `visible`, or a `let` before it): by a `let`, as a variable of a loop, or for a part of a value ({@link partsNaming}). */
export const reboundIn = (visible: readonly string[], stmts: readonly Stmt[]): readonly Rebound[] => {
  const seen = new Set(visible);
  return stmts.flatMap((s) => {
    const inValue = ownValues(s).flatMap((v) => reboundInValue(seen, v));
    if (s.s === "let") {
      if (seen.has(s.name)) return [...inValue, { name: s.name, at: s.at }];
      seen.add(s.name);
      return inValue;
    }
    if (s.s === "each" || s.s === "count") {
      const own = roundVariables(s).map((x) => x.name);
      const again = own.filter((name, i) => seen.has(name) || own.indexOf(name) < i);
      return [...inValue, ...again.map((name) => ({ name, at: s.at })), ...reboundIn([...seen, ...own], s.body)];
    }
    return [...inValue, ...sidesOf(s).flatMap((side) => reboundIn([...seen], side))];
  });
};

const PRESENT = " present";

/** The name {@link opened} gives the value variable `name` holds where its case is known: the inner value of an optional that is present, or the plain value of an `either`. That value can hold one in turn, so `name` can be such a name too. No host variable has a space in its name, so it can't clash with one. */
export const presentOf = (name: string): string => `${name}${PRESENT}`;

/** Each variable that holds `name` inside it ({@link presentOf}), from the nearest out. */
export const around = (name: string): readonly string[] => {
  if (!name.endsWith(PRESENT)) return [];
  const holder = name.slice(0, -PRESENT.length);
  return [holder, ...around(holder)];
};

/** Variable `name` as the developer wrote it: the outermost that holds it. */
export const sourceName = (name: string): string => around(name).at(-1) ?? name;

/** Whether `name` is what variable `of` holds inside it, at any depth ({@link presentOf}). */
export const isInside = (of: string, name: string): boolean => around(name).includes(of);

/** What `name` goes by where the value of `from` goes by `to`: `from` itself, and each value it holds inside it, which goes with it. Undefined for any other name. */
export const movedTo = (name: string, from: string, to: string): string | undefined => (name === from || isInside(from, name) ? `${to}${name.slice(from.length)}` : undefined);

/** Whether setting the variables `sets` can change what `name` holds: it is one of them, or what one holds inside it, by a name that has when a branch has shown it is there. */
export const isSetBy = (sets: { readonly has: (name: string) => boolean }, name: string): boolean => [name, ...around(name)].some((x) => sets.has(x));

/** A case of a type, by its tag. `holds` is the type of the value inside it, for a case the host holds as that value with nothing around it: a present optional, and each case of an `either`. */
export type HeldCase = { readonly tag: string | undefined; readonly holds?: K };

/** The variables visible at one point: their types, those that go by {@link presentOf} there, and the tags a variable can still have where a branch has ruled some out. */
type Visible = { readonly kinds: ReadonlyMap<string, K>; readonly present: ReadonlySet<string>; readonly left: ReadonlyMap<string, readonly string[]> };

/** Statements in the form {@link opened} gives, and whether some path runs past their end. */
type OpenedList = { readonly stmts: readonly Stmt[]; readonly goesOn: boolean };

/** Branch `s` on an optional with an arm for `none` and one for `some`, in source order. An arm for neither tag stays, for lowering to refuse. */
const byPresence = (s: Branch): Branch => {
  const placeOf = (tag: string): number => {
    const i = s.arms.findIndex((a) => a.tags.includes(tag));
    return i < 0 ? s.arms.length : i;
  };
  const sides = ["none", "some"].map((tag) => ({ tags: [tag], body: armOf(s, tag) }));
  const others = s.arms.filter((a) => !a.tags.includes("none") && !a.tags.includes("some"));
  return { ...s, arms: [...(placeOf("some") < placeOf("none") ? sides.toReversed() : sides), ...others], otherwise: [] };
};

/**
 * `fn` where one name has one type: the inner value of an optional variable goes by {@link presentOf} wherever it is present, as the
 * plain value of an `either` does where one case is left, and the variable's own name is always the whole. Each narrowing of a variable is of the value the ones before it left. The statements after a
 * branch that only one such case goes on to move into its arm, so that value is read only inside it. `casesOf` gives the cases of a
 * type, none for a type a branch can't match. A function in this form stays as it is.
 */
export const opened = (fn: HostFn, casesOf: (k: K) => readonly HeldCase[]): HostFn => {
  const tagsIn = (k: K): readonly string[] => casesOf(k).flatMap((c) => c.tag ?? []);
  const without = (visible: Visible, names: readonly string[]): Visible => ({
    ...visible,
    present: new Set([...visible.present].filter((name) => !names.includes(sourceName(name)))),
    left: new Map([...visible.left].filter(([name]) => !names.includes(sourceName(name)))),
  });
  const typed = (visible: Visible, name: string, k: K): Visible => ({ ...visible, kinds: new Map(visible.kinds).set(name, k) });
  /** What `name`, of type `k`, holds with nothing around it where `tags` are all it can be; undefined where that isn't one such case. */
  const heldAs = (k: K, tags: readonly string[]): K | undefined => (tags.length === 1 ? casesOf(k).find((c) => c.tag === tags[0])?.holds : undefined);
  /** `visible` where variable `name`, of type `k`, is one of `tags`. */
  const narrowed = (visible: Visible, name: string, k: K, tags: readonly string[]): Visible => {
    const at = { ...visible, left: new Map(visible.left).set(name, tags) };
    const holds = heldAs(k, tags);
    return holds ? { ...typed(at, presentOf(name), holds), present: new Set(at.present).add(name) } : at;
  };
  /** The name of the innermost value `name` is known to hold. */
  const nameAt = (visible: Visible, name: string): string => (visible.present.has(name) ? nameAt(visible, presentOf(name)) : name);

  /** `v` with each name as `visible` has it. */
  const value = (v: Value, visible: Visible): Value => {
    if (v.v === "var") return { ...v, name: nameAt(visible, v.name) };
    if (v.v === "bind") return { ...v, value: value(v.value, visible), body: value(v.body, typed(without(visible, [v.name]), v.name, v.k)) };
    if (v.v !== "cases") return mapParts(v, (part) => value(part, visible));
    const on = value(v.on, visible);
    const sides = tagsByArm(v.arms, (on.v === "var" ? visible.left.get(on.name) : undefined) ?? tagsIn(v.type)).map((tags) => {
      const inside = narrowed(visible, v.name, v.type, tags);
      return on.v === "var" ? { ...inside, left: new Map(inside.left).set(on.name, tags) } : inside;
    });
    return mapParts(v, (part, place) => (place === 0 ? on : value(part, sides[place - 1] ?? visible)));
  };

  const list = (stmts: readonly Stmt[], visible: Visible): OpenedList => {
    const [first, ...rest] = stmts;
    if (!first) return { stmts: [], goesOn: true };
    const own = (v: Value): Value => value(v, visible);
    /** `s`, then the statements after it, which see `next`. */
    const then = (s: Stmt, next: Visible, goesOn = true): OpenedList => {
      const after = list(rest, next);
      return { stmts: [s, ...after.stmts], goesOn: goesOn && after.goesOn };
    };
    const later = without(visible, setIn([first]));
    /** The body of loop `s`, whose rounds see its variables and what any round before set. */
    const rounds = (s: LoopStmt): readonly Stmt[] => {
      const variables = roundVariables(s);
      return list(s.body, variables.reduce((at, { name, k }) => typed(at, name, k), without(later, variables.map((x) => x.name)))).stmts;
    };
    switch (first.s) {
      case "return": return then({ ...first, value: own(first.value) }, visible, false);
      case "continue":
      case "break": return then(first, visible, false);
      case "let": return then({ ...first, value: own(first.value) }, typed(without(visible, [first.name]), first.name, first.k));
      case "set": return then({ ...first, value: own(first.value) }, later);
      case "each": return then({ ...first, list: own(first.list), body: rounds(first) }, later);
      case "count": return then({ ...first, from: own(first.from), to: own(first.to), body: rounds(first) }, later);
      case "if": {
        const yes = list(first.yes, visible);
        const no = list(first.no, visible);
        return then({ ...first, cond: own(first.cond), yes: yes.stmts, no: no.stmts }, later, yes.goesOn || no.goesOn);
      }
      case "branch": return branch({ ...first, on: nameAt(visible, first.on) }, rest, visible, then);
    }
  };

  /** Branch `s`, then `rest`, which `then` puts after it. */
  const branch = (s: Branch, rest: readonly Stmt[], visible: Visible, then: (s: Stmt, next: Visible, goesOn: boolean) => OpenedList): OpenedList => {
    const k = visible.kinds.get(s.on);
    const { arms, otherwise, ...head } = k?.k === "maybe" ? byPresence(s) : s;
    const bodies = [...arms.map((a) => a.body), otherwise];
    const sets = setIn([s]);
    const later = without(visible, sets);
    const put = (sides: readonly OpenedList[]): Stmt => ({ ...head, arms: arms.map((a, i) => ({ ...a, body: sides[i]?.stmts ?? a.body })), otherwise: sides.at(-1)?.stmts ?? otherwise });
    if (!k || !casesOf(k).length) {
      const sides = bodies.map((body) => list(body, visible));
      return then(put(sides), later, sides.some((side) => side.goesOn));
    }
    const tags = tagsByArm(arms, visible.left.get(s.on) ?? tagsIn(k));
    const insides = tags.map((taken) => narrowed(visible, s.on, k, taken));
    const sides = bodies.map((body, i) => list(body, insides[i] ?? visible));
    const onward = tags.flatMap((taken, i) => (sides[i]?.goesOn ? taken : []));
    const only = heldAs(k, onward) ? tags.findIndex((taken) => taken.includes(onward[0] ?? "")) : -1;
    const [body, inside] = [bodies[only], insides[only]];
    if (!body || !inside) return then(put(sides), sets.includes(sourceName(s.on)) ? later : { ...later, left: new Map(later.left).set(s.on, onward) }, onward.length > 0);
    const moved = list([...body, ...rest], inside);
    return { stmts: [put(sides.with(only, moved))], goesOn: moved.goesOn };
  };

  return { ...fn, body: list(fn.body, { kinds: new Map(fn.params.map((p) => [p.name, p.k])), present: new Set(), left: new Map() }).stmts };
};

/**
 * `stmts` with every variable named directly: a local bound to a plain variable is that variable,
 * and an `if` on a plain variable is a branch on it. So one variable never goes by two names, and
 * an `if` that is left has a condition to compute. A local keeps its own name when setting `sets`,
 * the names the function sets, can change it or the variable ({@link isSetBy}): the two hold different values after that.
 * Nothing is set inside a value, so what a `bind` names there is always the variable it is bound to.
 * No name in `stmts` is rebound ({@link reboundIn}).
 */
export const direct = (stmts: readonly Stmt[], sets: ReadonlySet<string> = new Set(setIn(stmts)), names: ReadonlyMap<string, string> = new Map()): readonly Stmt[] => {
  const known = new Map(names);
  /** What a variable holds inside it goes with the variable. */
  const nameOf = (name: string, bound: ReadonlyMap<string, string> = known): string => {
    const held = sourceName(name);
    return `${bound.get(held) ?? held}${name.slice(held.length)}`;
  };
  const value = (v: Value, bound: ReadonlyMap<string, string> = known): Value => {
    if (v.v === "var") return { ...v, name: nameOf(v.name, bound) };
    if (v.v !== "bind") return mapParts(v, (part) => value(part, bound));
    const given = value(v.value, bound);
    if (given.v === "var") return value(v.body, new Map(bound).set(v.name, given.name));
    return { ...v, value: given, body: value(v.body, new Map([...bound].filter(([name]) => name !== v.name))) };
  };
  const side = (body: readonly Stmt[]): readonly Stmt[] => direct(body, sets, known);
  return stmts.flatMap((s): readonly Stmt[] => {
    switch (s.s) {
      case "return":
      case "set": return [{ ...s, value: value(s.value) }];
      case "continue":
      case "break": return [s];
      case "let": {
        const from = s.value.v === "var" ? nameOf(s.value.name) : undefined;
        if (from === undefined || isSetBy(sets, s.name) || isSetBy(sets, from)) {
          // Two lists that were apart can bind one name each, and be one list once they are `opened`.
          const bound = { ...s, value: value(s.value) };
          known.delete(s.name);
          return [bound];
        }
        known.set(s.name, from);
        return [];
      }
      case "each": return [{ ...s, list: value(s.list), body: side(s.body) }];
      case "count": return [{ ...s, from: value(s.from), to: value(s.to), body: side(s.body) }];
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
