/**
 * The block form: a function where every name is bound once and never changes (SSA). The passes after naming work on it, and docs/COMPILER.md lists them.
 *
 * A {@link Term} is the rest of a path through the function. Where the source sets a variable, the block form has another name for the new value. Where
 * two paths come together, it has a `block`: code written once, with a parameter for each value the paths leave different. A `jump` goes to a block, or to
 * the next round of a loop. Nothing comes back from a jump, so a term always ends in a `return`, a `jump` or a `stop`.
 *
 * It keeps nesting: a name is seen by the terms inside the one that binds it, and a jump goes only to a `block` or `loop` around it. It keeps loops too, each with
 * what it goes through, so that the recursion made of one always has an argument that gets smaller.
 *
 * @module
 */
import type { OpName } from "../ops.ts";
import type { K } from "../ir.ts";
import type { Where } from "../host-ir.ts";

/** A name bound once in its function, law sides included. The source's name comes first, then `.2`, `.3` and so on for its later values: `at`, `at.2`. */
export type Name = string;

/** The source's name for the variable `name` is a value of. */
export const sourceOf = (name: Name): string => name.replace(/\.\d+$/, "");

/** The label of a `block` or a `loop`, one of a kind in its function. */
export type Label = string;

/**
 * A name where it is bound, and its type. `cases` are the cases of its union type it can be, where that is known to be fewer than all: a `match` arm says it
 * of the name it binds, and the data-flow pass of any other. A field is read from a name only where every case it can be has that field.
 */
export type Binder = { readonly name: Name; readonly type: K; readonly cases?: readonly string[] };

/** A value. It changes nothing, and computing it twice gives the same. */
export type Exp =
  | { readonly e: "name"; readonly name: Name; readonly at: Where }
  | { readonly e: "lit"; readonly type: K; readonly value: string | number | boolean; readonly at: Where }
  /** An operation of the `OPS` table. `bool.and` and `bool.or` compute both sides: where the source may not, it is a `do`. */
  | { readonly e: "op"; readonly op: OpName; readonly args: readonly Exp[]; readonly at: Where }
  | { readonly e: "call"; readonly fn: string; readonly args: readonly Exp[]; readonly at: Where }
  /** A value of the declared type `type`: of its case `tag`, or with no tag of a record. A tuple's fields are named by position, `"0"`, `"1"`. A plain value as a case of an `either` has the one field `value`. */
  | { readonly e: "make"; readonly type: K; readonly tag: string | undefined; readonly fields: ReadonlyMap<string, Exp>; readonly at: Where }
  /** Part `field` of a record, a tuple (by position) or a union's case. */
  | { readonly e: "field"; readonly of: Exp; readonly field: string; readonly at: Where }
  | { readonly e: "none"; readonly type: K; readonly at: Where }
  | { readonly e: "some"; readonly type: K; readonly value: Exp; readonly at: Where }
  /** The value `body` returns. Its `return`s give this value, and not the function's. No jump in it goes to a label outside it. Every value the source chooses, or computes only on some paths, is one of these. */
  | { readonly e: "do"; readonly type: K; readonly body: Term; readonly at: Where }
  | ListExp;

/** A value made from a list, a map or a count. Each `body` is computed as a `do`'s is, for the names bound beside it. */
export type ListExp =
  | { readonly e: "list"; readonly item: K; readonly items: readonly Exp[]; readonly at: Where }
  /** The lists `parts`, in order, as one. */
  | { readonly e: "join"; readonly item: K; readonly parts: readonly Exp[]; readonly at: Where }
  /** `how` over the items of `list`, with the meaning host-ir.ts gives each. `index`, where the body reads it, is the item's position. `to` is the type `body` returns: a bool but for a `map`. */
  | { readonly e: "over"; readonly how: "some" | "every" | "filter" | "find" | "findIndex" | "map"; readonly list: Exp; readonly item: Binder; readonly index?: Binder; readonly to: K; readonly body: Term; readonly at: Where }
  | { readonly e: "count"; readonly list: Exp; readonly at: Where }
  | { readonly e: "sort"; readonly list: Exp; readonly first: Binder; readonly second: Binder; readonly body: Term; readonly at: Where }
  | { readonly e: "series"; readonly count: Exp; readonly index?: Binder; readonly to: K; readonly body: Term; readonly at: Where }
  | { readonly e: "reverse"; readonly list: Exp; readonly at: Where }
  | { readonly e: "flat"; readonly list: Exp; readonly at: Where }
  /** The item at position `index`, as an optional value. */
  | { readonly e: "item"; readonly list: Exp; readonly index: Exp; readonly at: Where }
  | { readonly e: "slice"; readonly list: Exp; readonly from: Exp; readonly to?: Exp; readonly at: Where }
  /** The value at `key`, as an optional value. */
  | { readonly e: "lookup"; readonly map: Exp; readonly key: Exp; readonly at: Where }
  /** `base`, or an empty map of type `type`, with each of `entries` set in order. */
  | { readonly e: "entries"; readonly type: K; readonly base?: Exp; readonly entries: readonly { readonly key: Exp; readonly value: Exp }[]; readonly at: Where }
  /** The keys or the values of `map`, each of type `item`, in no promised order. */
  | { readonly e: "listing"; readonly of: "keys" | "values"; readonly map: Exp; readonly item: K; readonly at: Where };

/** The code for one case of a matched value. `as` is that value known to be of the case: what is inside an optional or an `either`, and the value itself for a union. A bool's and an absent value's arms have none. */
export type Arm = { readonly tag: string; readonly as?: Binder; readonly body: Term };

/** What a loop goes through: the items of a list, or the whole numbers from `from` up to but not including `to`. Both are computed once, before the first round. */
export type Rounds =
  | { readonly by: "items"; readonly list: Exp; readonly item: Binder; readonly index?: Binder }
  | { readonly by: "numbers"; readonly from: Exp; readonly to: Exp; readonly index: Binder };

/** Why no path comes to a `stop`: the path would end without a `return`, `claim` says what excludes it, or the data-flow pass showed it. */
export type Stop = { readonly kind: "no return" } | { readonly kind: "excluded"; readonly claim: string } | { readonly kind: "unreached" };

/** What `why` rests on, as text. */
export const claimOf = (why: Stop): string => {
  switch (why.kind) {
    case "no return": return "every path through this function returns";
    case "excluded": return why.claim;
    case "unreached": return "no path comes here";
  }
};

/** The rest of a path through a function. */
export type Term =
  | { readonly t: "return"; readonly value: Exp; readonly at: Where }
  /** `binder` holds `value` in `body`. */
  | { readonly t: "let"; readonly binder: Binder; readonly value: Exp; readonly body: Term; readonly at: Where }
  /**
   * The arm for the case `on` is. `type` is the type it is matched as: a union, an enum, an optional (`none`, `some`), an `either` or a bool (`true`, `false`). There is an arm
   * for each case in declared order, but for those in `dead`, which the data-flow pass showed can't come here.
   */
  | { readonly t: "match"; readonly on: Exp; readonly type: K; readonly arms: readonly Arm[]; readonly dead: readonly string[]; readonly at: Where }
  /** `start`, where a jump to `label` runs `body` with its arguments as `params`. `body` can't see a name bound in `start`, and doesn't jump to `label`. */
  | { readonly t: "block"; readonly label: Label; readonly params: readonly Binder[]; readonly body: Term; readonly start: Term; readonly at: Where }
  /**
   * A loop. `params` are the values that differ from round to round, and `init` what they hold in the first. A jump to `label` in `body` goes on to the next
   * round with its arguments as `params`. `done` runs where no round is left, and sees `params`. To leave the loop, `body` jumps to a block around it.
   */
  | { readonly t: "loop"; readonly label: Label; readonly rounds: Rounds; readonly params: readonly Binder[]; readonly init: readonly Exp[]; readonly body: Term; readonly done: Term; readonly at: Where }
  | { readonly t: "jump"; readonly to: Label; readonly args: readonly Exp[]; readonly at: Where }
  /** No path comes here. */
  | { readonly t: "stop"; readonly why: Stop; readonly at: Where };

/** A function in block form. */
export type BlockFn = { readonly id: string; readonly name: string; readonly doc: readonly string[]; readonly params: readonly Binder[]; readonly ret: K; readonly body: Term; readonly at: Where };

/** A law in block form: `lhs` equals `rhs`, both of type `type`, for every value of `params` that makes each of `given` true. */
export type BlockLaw = { readonly name: string; readonly doc: readonly string[]; readonly params: readonly Binder[]; readonly given: readonly Exp[]; readonly lhs: Exp; readonly rhs: Exp; readonly type: K; readonly at: Where };

/** A step in place for every value and term directly inside one. What it doesn't change it gives back as the same object, so that a pass that changes nothing costs nothing and compares equal. */
export type Rewrite = { readonly exp: (e: Exp) => Exp; readonly term: (t: Term) => Term };

const each = <T>(xs: readonly T[], f: (x: T) => T): readonly T[] => {
  let isSame = true;
  const made = xs.map((x) => {
    const y = f(x);
    isSame &&= y === x;
    return y;
  });
  return isSame ? xs : made;
};

/** `x` with `changes`, or `x` itself where each is what it has. */
const having = <T extends object>(x: T, changes: Partial<T>): T => {
  for (const key in changes) if (changes[key] !== x[key]) return { ...x, ...changes };
  return x;
};

/** `e` with each value and term directly inside it rewritten. The one owner of what is inside a value, with {@link insideTerm}. */
export const insideExp = (e: Exp, { exp, term }: Rewrite): Exp => {
  switch (e.e) {
    case "name":
    case "lit":
    case "none": return e;
    case "op":
    case "call": return having(e, { args: each(e.args, exp) });
    case "make": {
      const values = [...e.fields.values()];
      const made = each(values, exp);
      return made === values ? e : { ...e, fields: new Map([...e.fields.keys()].map((name, i) => [name, made[i]!])) };
    }
    case "field": return having(e, { of: exp(e.of) });
    case "some": return having(e, { value: exp(e.value) });
    case "do": return having(e, { body: term(e.body) });
    case "list": return having(e, { items: each(e.items, exp) });
    case "join": return having(e, { parts: each(e.parts, exp) });
    case "over":
    case "sort": return having(e, { list: exp(e.list), body: term(e.body) });
    case "series": return having(e, { count: exp(e.count), body: term(e.body) });
    case "count":
    case "reverse":
    case "flat": return having(e, { list: exp(e.list) });
    case "item": return having(e, { list: exp(e.list), index: exp(e.index) });
    case "slice": return having(e, { list: exp(e.list), from: exp(e.from), ...(e.to && { to: exp(e.to) }) });
    case "lookup": return having(e, { map: exp(e.map), key: exp(e.key) });
    case "entries": return having(e, { ...(e.base && { base: exp(e.base) }), entries: each(e.entries, (x) => having(x, { key: exp(x.key), value: exp(x.value) })) });
    case "listing": return having(e, { map: exp(e.map) });
  }
};

/** What a loop goes through, with each value in it rewritten. */
const insideRounds = (r: Rounds, exp: Rewrite["exp"]): Rounds => (r.by === "items" ? having(r, { list: exp(r.list) }) : having(r, { from: exp(r.from), to: exp(r.to) }));

/** `t` with each value and term directly inside it rewritten, in the order they run: a `block`'s `start` comes before its `body`. */
export const insideTerm = (t: Term, { exp, term }: Rewrite): Term => {
  switch (t.t) {
    case "return": return having(t, { value: exp(t.value) });
    case "let": return having(t, { value: exp(t.value), body: term(t.body) });
    case "match": return having(t, { on: exp(t.on), arms: each(t.arms, (arm) => having(arm, { body: term(arm.body) })) });
    case "block": return having(t, { start: term(t.start), body: term(t.body) });
    case "loop": return having(t, { rounds: insideRounds(t.rounds, exp), init: each(t.init, exp), body: term(t.body), done: term(t.done) });
    case "jump": return having(t, { args: each(t.args, exp) });
    case "stop": return t;
  }
};

/** Calls `see` for each value and term directly inside `x`. */
export const eachInside = (x: Exp | Term, see: { readonly exp: (e: Exp) => void; readonly term: (t: Term) => void }): void => {
  const rewrite: Rewrite = { exp: (e) => { see.exp(e); return e; }, term: (t) => { see.term(t); return t; } };
  if ("e" in x) insideExp(x, rewrite);
  else insideTerm(x, rewrite);
};

/** The binders a value binds for its own body. */
export const boundByExp = (e: Exp): readonly Binder[] =>
  e.e === "over" ? [e.item, ...(e.index ? [e.index] : [])] : e.e === "sort" ? [e.first, e.second] : e.e === "series" && e.index ? [e.index] : [];

/** The binders of each round of a loop: its item and position, or its number. */
export const boundByRounds = (r: Rounds): readonly Binder[] => (r.by === "items" ? [r.item, ...(r.index ? [r.index] : [])] : [r.index]);

/** The names `x` reads that are bound outside it, each once, in the order they are first read. */
export const freeIn = (x: Exp | Term): ReadonlySet<Name> => {
  // A name is bound once in its function, so one bound anywhere inside `x` is never a name from outside.
  const read = new Set<Name>();
  const bound = new Set<Name>();
  const bind = (binders: readonly Binder[]): void => { for (const { name } of binders) bound.add(name); };
  const exp = (e: Exp): void => {
    if (e.e === "name") read.add(e.name);
    bind(boundByExp(e));
    eachInside(e, { exp, term });
  };
  const term = (t: Term): void => {
    if (t.t === "let") bind([t.binder]);
    if (t.t === "match") bind(t.arms.flatMap((arm) => (arm.as ? [arm.as] : [])));
    if (t.t === "block" || t.t === "loop") bind(t.params);
    if (t.t === "loop") bind(boundByRounds(t.rounds));
    eachInside(t, { exp, term });
  };
  if ("e" in x) exp(x);
  else term(x);
  return new Set([...read].filter((name) => !bound.has(name)));
};
