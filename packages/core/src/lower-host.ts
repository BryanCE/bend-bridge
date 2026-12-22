/**
 * Host IR -> Bend: the translation's rules, owned once for every language frontend.
 *
 * - A branch on a variable's tag becomes a `match` on it, one arm per constructor in declared
 *   order. Code after the branch is written once: in a `_` arm when the constructors that reach it
 *   do nothing first, else in a helper def `f.after_x`. It is copied into each arm only when it is
 *   just a `return`, or when it depends on which case the variable is.
 * - Bend matches variables only in binder order, so a branch on an earlier variable than the last
 *   one matched moves to a helper def `f.on_x`, where that variable comes first.
 * - A local's value is computed where it is bound and passed to a helper def `f.let_x`, which holds
 *   the statements after it: Bend matches only parameters and fields. A local bound to a plain
 *   variable is that variable.
 * - A `bind` is a call of a helper def `f.let_x` too, which takes its value and returns its body, so the value is computed once. One of a plain
 *   variable is that variable.
 * - An `if` passes its condition to a helper def `f.if_a_b`, named after the variables the condition
 *   reads, which matches it.
 * - A `pick` is a call of a helper def `f.pick_a_b`, named the same way, which takes the condition
 *   first, matches it and returns the chosen side. It returns the value's type, where every other
 *   helper returns the function's.
 * - An `is` is a call of a helper def `f.is_a_b`, named after the variables the value it tests reads,
 *   which matches that value and returns a Bool. Tests that would write the same def share one.
 * - An optional value is Base's `Maybe`. A branch on an optional variable matches `None{}` and `Some{x}`, where `x` has the
 *   variable's own Bend name and is its inner value.
 * - An `either` is a type with a constructor per case, each around the plain value, which a `wrap` builds. A branch on a variable of one
 *   binds that value as `Some{x}` does.
 * - A `when` is a call of a helper def `f.when_a_b`, named after the variables the optional value reads, which takes that value
 *   first, matches it and returns the side for it. One that only falls back to a variable or a literal (`a ?? 0`) is Base's
 *   `Maybe.default`, or `Maybe.or` when that fallback may be absent too.
 * - A `cases` is a call of a helper def `f.cases_a_b`, named after the variables the value it chooses by reads, which takes that value first
 *   and branches on it. A variable it branches on is that value too, so its case is known in each arm by either name.
 * - An `over` is a call of a helper def named after its item, which takes the list first, then the
 *   variables its body reads, and recurses on the rest of the list: `f.some_x`, `f.every_x`,
 *   `f.filter_x`, `f.find_x`, `f.findIndex_x`, `f.map_x`. A count has no body, so it is Base's `List.length`, with no helper def.
 *   `some`, `every`, `find` and `findIndex` take the rest as a function (Base's `List.any.if`, `List.all.if` and `List.find.if`, and int.bend's `Int.position.if`), which
 *   runs only when the item doesn't settle the answer, so they end in a `Unit`. The others build on
 *   what the rest gives, so none is tail-recursive: a proof by induction needs that plain shape (with the items so far in a
 *   parameter, its hypothesis says nothing about the goal), and compiled Bend only meets small lists, those the build compares on.
 *   One that names the item's position takes that after the list: 0 at the first call, and one more for the rest of the list.
 *   The item's record is opened in the def itself; a body that needs more than that is a def `f.each_x`.
 *   A `fold` is the exception: it is the loop that sets one local ({@link foldLoop}), and lowers as that loop does, to `f.for_x`.
 * - A `series` is a call of a helper def `f.series_i`, named after its index, which takes how many items are left first and recurses on that, then
 *   the index where that has a name, 0 at the first call, then the variables its body reads. Like a `map`'s it builds on what the rest gives.
 * - A `sort` is an insertion sort in two helper defs named after its first item: `f.sort_x` takes the list, then the variables its body
 *   reads, sorts the rest of the list and puts the first item into that with `f.insert_x`. That takes the item, the sorted list and the
 *   same variables, and puts the item before the first one it goes no later than. The item in front goes in last, so items the body doesn't
 *   tell apart keep their order. Both recurse on the list alone, as an `over`'s def does.
 * - An `at` is Base's `List.get`, and a `slice` is `List.drop`, inside a `List.take` when it has an end. How many items that takes is
 *   counted as the rounds of a counted loop are. A `reverse` is `List.reverse`, and a `flat` is `List.concat`.
 * - A `lookup` is map.bend's `Map.lookup`, however it is written, so both sides of a law read a key by one def. An `entries` is Base's
 *   `Map.set` for each entry, in order, over its base or an empty map.
 * - A `listing` is Base's `Map.keys` or `Map.values`, and the count of one is `Map.size`, which lists nothing.
 * - A `tuple` is its declared type's one constructor, and an `item` is read as a record's field is.
 * - A field or tuple element of a value that isn't a variable is read from a local: the value is bound to one first,
 *   as a `let` binds it. So `a.b.c` binds `a.b`, and reads `c` from that.
 * - A `set` gives the local a new binding on its path. A local copied from a variable takes the
 *   binding the variable has there, so a later `set` of one leaves the other alone.
 * - A loop becomes a helper def `f.for_x` that takes the list first (Bend recurses on it) and then
 *   the variables the loop and the code after it use. The empty list runs the code after the loop.
 *   An item runs the body, which ends by calling `f.for_x` on the rest of the list.
 *   One that names the item's position is `f.forIndex_x`, which takes that after the list, as `f.times_i` takes its index: the
 *   search tells by a def's name which parameters only say what round it is at.
 * - A counted loop becomes a helper def `f.times_i` of the same two shapes. It takes how many rounds are left first (Bend recurses
 *   on it, and `Nat` induction works on it), then the index, then what a loop over a list carries. That count is `Nat.sub(to, from)`,
 *   or `to` itself from 0, since Bend doesn't compute `Nat.sub(n, 0n)` for a variable `n`.
 * - Bend has no mutual recursion, so a loop body that needs a helper def can't call `f.for_x` from
 *   it. That body moves to a def `f.body_x` and takes the rest of the loop as a function, `next`: a
 *   path that goes on calls it, and a path that returns doesn't. Bend compiles both forms to a flat loop.
 * - A function that calls itself inside a loop, on the items of a list its parameter holds, is one recursive def `f.walk_x`, since the
 *   loop's def can't call the function. It takes the parameter, then a step: at 0 it returns what the function does, and at n the
 *   answers for each item of the nth list of that case, so its type is a def of the step, `f.out_x`. A list has to be opened before the
 *   step, as Bend matches in binder order, and what is left of it goes back in the parameter's own constructor (`All{rest}`), which
 *   Bend counts as smaller. The function's own statements are in a def `f.of_<case>`, which takes the answers and calls itself
 *   nowhere ({@link childCalls}). A loop there is over the answers, or takes them first and goes through both lists at once.
 * - A function that calls itself with one less than its number `n` ({@link countedCalls}) is one recursive def that matches `n`: what the
 *   function does at 0, and at `1n+p`, where each call is of the def on `p`. A test of `n` against 0 is settled in each arm, so none is left. That
 *   def is the function itself where Bend can see that it ends: Bend reads a call's arguments in order, and each has to stay as it is up
 *   to the one that shrinks. Else it is a def `f.down_n`, which takes `n` first. An arm that needs a helper def moves to a def `f.step_n`, and takes
 *   the def for `p` as a function, `next`, as a loop's body does: so a call runs only on the paths that make it. Bend uses a function at most once on
 *   a path, so an arm like that calls itself once on each.
 * - A `continue` goes on with the next round from where it stands, as the end of the body does. A
 *   `break` goes on with the code after the loop: copied there when it is just a `return`, else in a
 *   helper def `f.end_x`, which the loop calls too where no round is left.
 * - A `join` puts a one-item list before the rest with a `Con`, so a law's `[x, ...rest]` computes. Any
 *   other two lists are joined by Base's `List.append`, which recurses once for each item of the first
 *   list, so compiled Bend runs out of stack when that list is long (between 5,000 and 10,000 items in Node).
 * - Bend reads a file top down, so a function is written after those it calls.
 * - Inside an arm the variable is known: its fields are the arm's binders, and the variable
 *   itself is rebuilt from them (Bend's `match` consumes what it opens).
 * - A side or condition of a law that holds a `pick`, an `is`, a field, a tuple's element, a `cases` or a `when` with a helper is a call of a def of its own,
 *   `law.<law>.left`, `law.<law>.right` or `law.<law>.given1`: the function of the law's parameters
 *   that returns it, lowered as any other. Every other side is written in the law itself.
 * - A field read of a record variable, or an element read of a tuple variable, opens it with a `match` first, where the read is returned.
 * - Bend picks every name; a name one path uses twice is marked `+` by the printer.
 *
 * Each problem names where, why and the fix; lowering goes on past a problem so all are reported.
 *
 * @module
 */
import { answersHint, childCalls, COUNTED_RULE, countedCalls, isAnswerFor, type Answer, type ChildCalls, type CountedCalls } from "./child-calls.ts";
import { hypothesesOf, stringInBend, usesOf, type Arm, type BendDef, type BendLaw, type Expr, type Tail } from "./bend-term.ts";
import { bendTypeOf, INT_ALIAS } from "./emit-bend.ts";
import { TRANSLATION_ALIASES } from "./emit-translation.ts";
import { armOf, around, beforeItems, callsInLoops, callsOf, direct, fallsBack, foldLoop, hasBody, innerOf, isInside, isPartRead, jumpsIn, kindOf, looksInside, mapOwnValues, mapParts, opened, optionalOf, overKind, ownValues, partName, partsOf, presentOf, readsOf, reboundIn, roundVariables, setIn, sourceName, uses, valueFor, type Cases, type Fold, type HeldCase, type HostFn, type HostLaw, type Kinds, type LoopStmt, type OverItems, type PartRead, type Series, type Sort, type Stmt, type Value, type Where } from "./host-ir.ts";
import { BEND_KEYWORDS, tagName, type Decl, type Field, type K, type NumKind, type Problem } from "./ir.ts";
import { NAT, OPS } from "./ops.ts";

/** The Bend def name of a translated function, from its id; undefined when it isn't translated. */
export type DefName = (id: string) => string | undefined;

/** How the file being written names things: the types (always `T.`), and the translated functions (bare in their module, `P.` in the laws). */
type Names = { readonly types: string; readonly fn: DefName };

/** A translated function's signature, by id, so calls can type their arguments. */
export type Signature = { readonly params: readonly K[]; readonly ret: K };

/** One way a type is built: its constructor, the host tag that picks it (none for a record or tuple) and its fields; one that `holds` a value has that as its only field. `base` marks a constructor of Bend's own Base. */
export type Case = HeldCase & { readonly ctor: string; readonly fields: readonly Field[]; readonly base?: true };

/** What a branch can match: a type's name for messages, and its cases in declared order. */
type Tagged = { readonly name: string; readonly cases: readonly Case[] };

const BOOL: readonly Case[] = [{ ctor: "True", tag: "true", fields: [], base: true }, { ctor: "False", tag: "false", fields: [], base: true }];

/** The constructors of Bend's own List: no items, and an item before the rest. */
const LIST = { empty: "Nil", item: "Con" } as const;

/** The constructors of Bend's own Nat: 0, and one more than another. */
const COUNTING = { zero: "Zero", next: "Succ" } as const;

/** A number that is one more than another, which its one field holds. */
const ONE_MORE: Case = { ctor: COUNTING.next, tag: undefined, fields: [{ ts: "less", bend: "less", type: NAT }], base: true };

/** The constructors of Bend's own Maybe: an absent value, and a present one. */
const MAYBE = { none: "None", some: "Some" } as const;

/** What a host variable is at one point of a path: a Bend variable, or a known case whose fields are bound. */
type Bound =
  | { readonly kind: "plain"; readonly bend: string; readonly k: K }
  | { readonly kind: "case"; readonly k: K; readonly c: Case; readonly binds: readonly string[] };

/**
 * What is in scope at one point of a path: the host variables, the Bend variables a `match` may
 * still open, in binder order, the functions that go on with each loop the path is in, and the nearest
 * of those loops. `made` has the locals lowering binds itself, each with the developer's variables its value reads. `own` is how a
 * function that counts down parameter number `place` calls itself here: by `next`, one of `nexts`, which takes its other parameters.
 */
type Scope = {
  readonly vars: ReadonlyMap<string, Bound>;
  readonly matchable: readonly string[];
  readonly nexts: readonly { readonly name: string; readonly type: string }[];
  readonly loop: Loop | undefined;
  readonly made: ReadonlyMap<string, readonly string[]>;
  readonly own?: { readonly fn: string; readonly place: number; readonly next: string };
};

/**
 * A parameter of a helper def, by what its callers pass: a host variable whole, a field bound on
 * this path, the function that goes on with a loop, or `Unit{}` (a `next` with nothing to carry
 * still takes an argument, so that the rest of the loop runs only when it is called).
 */
type Carried = { readonly name: string; readonly type: string } & (
  | { readonly from: "host"; readonly host: string; readonly k: K }
  | { readonly from: "field"; readonly host: string; readonly field: string }
  | { readonly from: "next" }
  | { readonly from: "unit" }
);

/** A def lifted out of a function, or the function that goes on with a loop: what its callers pass. */
type Helper = { readonly name: string; readonly params: readonly Carried[] };

type Branch = Extract<Stmt, { s: "branch" }>;
type Jump = Extract<Stmt, { s: "continue" | "break" }>;
type Pick = Extract<Value, { v: "pick" }>;
type Is = Extract<Value, { v: "is" }>;
/** An `over` whose def is a form of its own, which {@link FORMS} describes. A `fold` is a loop. */
type OwnForm = Exclude<OverItems, Fold>;
type When = Extract<Value, { v: "when" }>;
type Bind = Extract<Value, { v: "bind" }>;
/** A value read from a list by position. */
type ByPosition = Extract<Value, { v: "at" | "slice" }>;
type Reverse = Extract<Value, { v: "reverse" }>;
type Flat = Extract<Value, { v: "flat" }>;
type Lookup = Extract<Value, { v: "lookup" }>;
type Listing = Extract<Value, { v: "listing" }>;
type Entries = Extract<Value, { v: "entries" }>;

/** Lowers the values that need a helper def to a call of it: a `pick`, a `when`, a `bind` or a `cases` of type `want`, an `is`, an `over`, a `series` and a `sort`. */
type LiftedValues = { readonly pick: (v: Pick, want: K, scope: Scope) => Expr; readonly when: (v: When, want: K, scope: Scope) => Expr; readonly bind: (v: Bind, want: K, scope: Scope) => Expr; readonly cases: (v: Cases, want: K, scope: Scope) => Expr; readonly is: (v: Is, scope: Scope) => Expr; readonly over: (v: OverItems, scope: Scope) => Expr; readonly series: (v: Series, scope: Scope) => Expr; readonly sort: (v: Sort, scope: Scope) => Expr };

/** Why a def is lifted out of a function; it names the def: `f.on_x`, `f.after_x`, `f.let_x`, `f.if_a_b`, `f.pick_a_b`, `f.when_a_b`, `f.cases_a_b`, `f.is_a_b`, `f.for_x`, `f.forIndex_x`, `f.times_x`, `f.body_x`, `f.end_x`, `f.some_x`, `f.every_x`, `f.filter_x`, `f.find_x`, `f.findIndex_x`, `f.map_x`, `f.series_x`, `f.sort_x`, `f.insert_x`, `f.each_x`, `f.of_x`, `f.pass_x`, `f.down_x`, `f.step_x`, `f.zero_x`. */
type Role = "on" | "after" | "let" | "if" | "pick" | "when" | "cases" | "is" | "for" | "forIndex" | "times" | "body" | "end" | OwnForm["how"] | "series" | "sort" | "insert" | "each" | "of" | "pass" | "down" | "step" | "zero";

/** For each role, what a lifted def holds, for its doc line, and the statement that needs it, for messages. */
const ROLES: Readonly<Record<Role, { readonly doc: (on: string) => string; readonly needs: string }>> = {
  on: { doc: (on) => `from its branch on ${on}`, needs: "branch" },
  after: { doc: (on) => `after its branch on ${on}`, needs: "branch" },
  let: { doc: (on) => `after its local ${on}`, needs: "local" },
  if: { doc: (on) => `from its if on ${on}`, needs: "condition" },
  pick: { doc: (on) => `the value it picks by ${on}`, needs: "condition" },
  when: { doc: (on) => `the value it gives by whether ${on} is present`, needs: "optional value" },
  cases: { doc: (on) => `the value it gives by the case of ${on}`, needs: "choice by case" },
  is: { doc: (on) => `its tag test on ${on}`, needs: "tag test" },
  for: { doc: (on) => `its loop over each ${on}`, needs: "loop" },
  forIndex: { doc: (on) => `its loop over each ${on} and its position`, needs: "loop" },
  times: { doc: (on) => `its loop that counts ${on}`, needs: "loop" },
  body: { doc: (on) => `what its loop does with each ${on}`, needs: "loop" },
  end: { doc: (on) => `after its loop over each ${on}`, needs: "loop" },
  some: { doc: (on) => `whether some ${on} passes its test`, needs: "loop" },
  every: { doc: (on) => `whether every ${on} passes its test`, needs: "loop" },
  filter: { doc: (on) => `each ${on} that passes its test`, needs: "loop" },
  find: { doc: (on) => `the first ${on} that passes its test`, needs: "loop" },
  findIndex: { doc: (on) => `the position of the first ${on} that passes its test`, needs: "loop" },
  map: { doc: (on) => `the list it makes from each ${on}`, needs: "loop" },
  series: { doc: (on) => `the list it makes from each ${on} below a count`, needs: "loop" },
  sort: { doc: (on) => `its list with each ${on} in order`, needs: "sort" },
  insert: { doc: (on) => `one ${on} put in its place in a sorted list`, needs: "sort" },
  each: { doc: (on) => `what it computes from each ${on}`, needs: "loop" },
  of: { doc: (on) => `what it returns for ${on}, from its answers for the parts of that`, needs: "loop" },
  pass: { doc: (on) => `the ${on} it calls itself with`, needs: "argument" },
  down: { doc: (on) => `what it returns for each ${on}, down to 0`, needs: "number" },
  step: { doc: (on) => `what it returns for ${on} above 0`, needs: "number" },
  zero: { doc: (on) => `what it returns where ${on} is 0`, needs: "number" },
};

const calling = (fn: string, ...args: readonly Expr[]): Expr => ({ t: "call", fn, args });
const text = (bend: string): Expr => ({ t: "lit", text: bend });
const UNIT = text("Unit{}");
const ABSENT: Expr = { t: "ctor", ctor: MAYBE.none, args: [] };
const NO_ITEMS: Expr = { t: "ctor", ctor: LIST.empty, args: [] };
const itemBefore = (head: Expr, tail: Expr): Expr => ({ t: "ctor", ctor: LIST.item, args: [head, tail] });

/** The largest `Nat` that crosses into Bend; an `Int` goes as far from 0 on either side. */
const NAT_MAX = 2 ** 48 - 1;
const HALF = 2 ** 24;

/** `n`, from 0 to {@link NAT_MAX}, as a `Nat`. Bend reads no `Nat` literal above 2^32-1, so a larger one is computed from its two halves. */
const natural = (n: number): Expr => (n < 2 ** 32 ? text(`${n}n`) : calling("Nat.add", calling("Nat.mul", natural(Math.floor(n / HALF)), natural(HALF)), natural(n % HALF)));

/** `n`, from -{@link NAT_MAX} to {@link NAT_MAX}, by int.bend's two constructors: `IntPos{n}` is n, and `IntNeg{n}` is -(n + 1). */
const integer = (n: number): Expr => ({ t: "ctor", ctor: `${INT_ALIAS}.${n < 0 ? "IntNeg" : "IntPos"}`, args: [natural(n < 0 ? -n - 1 : n)] });

/** For each {@link OwnForm}, what its def returns for no items, and whether an item can settle the answer: such a def runs on the rest of the list only when it is given a `Unit`. */
const FORMS: Readonly<Record<OwnForm["how"], { readonly none: Expr; readonly settles: boolean }>> = {
  some: { none: text("False{}"), settles: true },
  every: { none: text("True{}"), settles: true },
  filter: { none: NO_ITEMS, settles: false },
  find: { none: ABSENT, settles: true },
  findIndex: { none: integer(-1), settles: true },
  map: { none: NO_ITEMS, settles: false },
};

/** What an `over` gives for a list, from its `body` for the first item and what it gives for the `rest`. `type` is the item's Bend type. */
const stepOf = (how: OwnForm["how"], type: string, item: Expr, body: Expr, rest: Expr): Expr => {
  switch (how) {
    case "some": return calling("List.any.if", rest, body);
    case "every": return calling("List.all.if", rest, body);
    case "filter": return calling("List.filter.put", text(type), item, rest, body);
    case "find": return calling("List.find.if", text(type), item, rest, body);
    case "findIndex": return calling(`${INT_ALIAS}.Int.position.if`, rest, body);
    case "map": return itemBefore(body, rest);
  }
};

/**
 * How a loop's def goes through its rounds. Its first parameter, named after `on` and of Bend type `type`, is what it recurses on:
 * constructor `none` when no round is left, `more` when one is. Every other parameter is carried from round to round.
 */
type Rounds = {
  readonly role: "for" | "forIndex" | "times";
  readonly on: string;
  readonly type: string;
  readonly none: string;
  readonly more: string;
  /** The value whose reads must be opened before `start` can be lowered. */
  readonly reads: Value;
  /** The first call's arguments, up to what the loop carries: what it recurses on, then its index where it has one. */
  readonly start: (scope: Scope) => readonly Expr[];
};

/** What the round after the one at index `index` is given for it. */
const nextIndex = (index: string): Expr => ({ t: "ctor", ctor: COUNTING.next, args: [{ t: "var", name: index }] });

/** Where a path goes when its statements run out: on to a helper, or nowhere (the host function doesn't return). */
type Then = { readonly go: "helper"; readonly helper: Helper } | { readonly go: "nowhere"; readonly at: Where };

/** Statements a path has left to run, and where it goes after them. */
type Route = { readonly stmts: readonly Stmt[]; readonly onward: Then };

/** A loop a path is in: the helper a `continue` calls, the route a `break` takes, and the loop around it, which that route is in. */
type Loop = { readonly next: Helper; readonly after: Route; readonly outer: Loop | undefined };

/** Whether `stmts` do nothing but end their path, so that a copy of them costs no more than a call. */
const onlyEnds = ([first]: readonly Stmt[]): boolean => first === undefined || first.s === "return" || first.s === "continue" || first.s === "break";

/** Every route a path on `route` in `loop` can take: that one, and those its `continue`s and `break`s go on to. */
const routesFrom = (route: Route, loop: Loop | undefined): readonly Route[] => {
  const jumps = jumpsIn(route.stmts);
  return [
    route,
    ...(loop && jumps.has("continue") ? [{ stmts: [], onward: { go: "helper", helper: loop.next } } as const] : []),
    ...(loop && jumps.has("break") ? routesFrom(loop.after, loop.outer) : []),
  ];
};

/** The helper a path on `route` in `loop` goes straight to; undefined when it does something first. */
const straightTo = ({ stmts: [first], onward }: Route, loop: Loop | undefined): Helper | undefined => {
  if (!first) return onward.go === "helper" ? onward.helper : undefined;
  if (first.s === "continue") return loop?.next;
  return first.s === "break" && loop ? straightTo(loop.after, loop.outer) : undefined;
};

/** The case `tag`, built by `ctor`, which the host holds as the value of type `k` inside it. */
const holding = (ctor: string, tag: string, k: K): Case => ({ ctor, tag, fields: [{ ts: "value", bend: "value", type: k }], holds: k });

/** The cases a declared type is matched by, in declared order; a record is its one case. */
export const casesOf = (d: Decl): readonly Case[] =>
  d.kind === "union" ? d.cases.map((c) => ({ ctor: c.ctor, tag: tagName(c), fields: c.fields }))
  : d.kind === "enum" ? d.values.map((v) => ({ ctor: v.ctor, tag: v.value, fields: [] }))
  : d.kind === "record" ? [{ ctor: d.ctor, tag: undefined, fields: d.fields }]
  : d.kind === "either" ? d.cases.map((c) => holding(c.ctor, c.is, c.type))
  : [{ ctor: d.ctor, tag: undefined, fields: d.items.map((k, i) => ({ ts: String(i), bend: `v${i}`, type: k })) }];

/** Whether a `match` with no tag to know opens a value of type `d` for `read`: a record for a field, a tuple for an element. */
const opensFor = (read: PartRead, d: Decl | undefined): boolean => d?.kind === (read.v === "item" ? "tuple" : "record");

/** The cases a value of type `k` can be, in declared order; none for one that isn't a bool, an optional or a declared type. */
export const casesOfType = (k: K | undefined, decls: ReadonlyMap<string, Decl>): readonly Case[] => {
  if (k?.k === "bool") return BOOL;
  if (k?.k === "maybe") return [{ ctor: MAYBE.none, tag: "none", fields: [], base: true }, { ...holding(MAYBE.some, "some", k.inner), base: true }];
  const decl = k?.k === "ref" ? decls.get(k.name) : undefined;
  return decl ? casesOf(decl) : [];
};

/** The tags a branch on a value of type `k` can pick an arm by; none for a type that has no tag. */
export const tagsOf = (k: K | undefined, decls: ReadonlyMap<string, Decl>): readonly string[] => casesOfType(k, decls).flatMap((c) => c.tag ?? []);

/** A case's constructor as Bend code names it; `types` qualifies the types file, e.g. `T.`. */
export const ctorOf = (types: string, c: Case): string => (c.base ? c.ctor : `${types}${c.ctor}`);

/** Whether `name` is a plain Bend variable or def name (and no keyword). */
export const isBendName = (name: string): boolean => /^[a-z_][A-Za-z0-9_]*$/.test(name) && !BEND_KEYWORDS.has(name);

/** A host name as a Bend variable name. */
const bendName = (host: string): string => {
  const name = answersHint(sourceName(host));
  return isBendName(name) ? name : `v_${name.replace(/[^A-Za-z0-9_]/g, "_")}`;
};

/** A Bend variable name for `hint` that isn't in `visible`. */
export const freshName = (hint: string, visible: ReadonlySet<string>): string => {
  const base = bendName(hint);
  let n = base;
  for (let i = 2; visible.has(n); i++) n = `${base}${i}`;
  return n;
};

/** For each number type whose literals are translated: its smallest and largest value, what it holds for messages, and a literal of it in Bend. */
const WHOLE: Readonly<Partial<Record<NumKind, { readonly min: number; readonly max: number; readonly holds: string; readonly write: (n: number) => Expr }>>> = {
  Nat: { min: 0, max: NAT_MAX, holds: "a Nat Bend can hold (a whole number from 0 to 2^48-1)", write: natural },
  U32: { min: 0, max: 2 ** 32 - 1, holds: "a U32 Bend can hold (a whole number from 0 to 2^32-1)", write: (n) => text(`${n}`) },
  Int: { min: -NAT_MAX, max: NAT_MAX, holds: "an Int Bend can hold (a whole number from -(2^48-1) to 2^48-1)", write: integer },
};

const STRING: K = { k: "string" };

/** The lowering of values, shared by functions and laws: names, scopes and problems. `lifted` is undefined for what is written in a law itself, which {@link needsDef} keeps free of them. */
function valueLowerer(decls: ReadonlyMap<string, Decl>, names: Names, sigs: ReadonlyMap<string, Signature>, taken: ReadonlySet<string>, lifted: LiftedValues | undefined) {
  const problems: Problem[] = [];
  const HOLE: Expr = { t: "lit", text: "?" };
  const problem = (where: Where, p: string, fix: string): Expr => {
    problems.push({ where, problem: p, fix });
    return HOLE;
  };
  /** A value that needs a def, where none can be written. */
  const undefinable = (where: Where): Expr => problem(where, "Bend needs a function of its own for this value", "return it from a function, and call that here");
  /** A read of a tuple's element that isn't there. */
  const noElement = (read: Extract<Value, { v: "item" }>): Expr => problem(read.at, `element ${read.index} is read from a value that has none there`, "read an element of a tuple, at a position its type has");
  /** A Bend name for `hint` that no def and no variable visible in `scope` has (arms are separate paths, so they may share names). */
  const fresh = (hint: string, scope: Scope, also: readonly string[] = []): string => {
    return freshName(hint, new Set([...taken, ...also, ...scope.nexts.map((n) => n.name), ...[...scope.vars.values()].flatMap((b) => (b.kind === "plain" ? [b.bend] : b.binds))]));
  };
  const declOf = (k: K | undefined): Decl | undefined => (k?.k === "ref" ? decls.get(k.name) : undefined);
  const ctor = (c: Case) => ctorOf(names.types, c);
  /** What a branch on a value of type `k` can match; undefined when the type has no tag. */
  const tagged = (k: K): Tagged | undefined => {
    if (!tagsOf(k, decls).length) return undefined;
    return { name: k.k === "bool" ? "boolean" : k.k === "ref" ? k.name : "an optional value", cases: casesOfType(k, decls) };
  };

  /** The value of host variable `host`, bound as `b`. A match on what a known case holds leaves only the parts of that, so the case is built from those. */
  const whole = (host: string, b: Bound, scope: Scope): Expr => {
    if (b.kind === "plain") return { t: "var", name: b.bend };
    const inside = b.c.holds && scope.vars.get(presentOf(host));
    return { t: "ctor", ctor: ctor(b.c), args: inside ? [whole(presentOf(host), inside, scope)] : b.binds.map((name) => ({ t: "var", name })) };
  };

  /** What host variable `host` holds with nothing around it as case `c`, whose first field is Bend variable `bend`, by the name it has there; none for any other case. */
  const heldBy = (host: string, c: Case, bend = ""): readonly (readonly [string, Bound])[] => (c.holds ? [[presentOf(host), { kind: "plain", bend, k: c.holds }]] : []);

  /** The variables a match on `bend` leaves matchable: those bound after it. */
  const after = (scope: Scope, bend: string): readonly string[] => scope.matchable.slice(scope.matchable.indexOf(bend) + 1);

  /** Open a known case of Bend variable `b` in `scope`: every host variable bound to it is that case, and what the case holds with nothing around it has a name of its own there. */
  const open = (scope: Scope, b: Extract<Bound, { kind: "plain" }>, c: Case): { binds: string[]; scope: Scope } => {
    const binds: string[] = [];
    // A value held with nothing around it takes the variable's own name, which nothing can read once it is matched.
    for (const f of c.fields) binds.push(c.holds ? b.bend : fresh(`${b.bend}_${f.bend}`, scope, binds));
    const isOpened = (x: Bound): boolean => x.kind === "plain" && x.bend === b.bend;
    const vars = [...scope.vars].map(([host, x]): [string, Bound] => [host, isOpened(x) ? { kind: "case", k: b.k, c, binds } : x]);
    // What is held comes before the variable itself, which holds the same Bend variable, so a helper takes it by the name its statements read.
    const held = [...scope.vars].flatMap(([host, x]) => (isOpened(x) ? heldBy(host, c, binds[0]) : []));
    return { binds, scope: { ...scope, vars: new Map([...held, ...vars]), matchable: [...binds, ...after(scope, b.bend)] } };
  };

  /** A call of Base's `fn`, a function over any type, for type `k`. */
  const baseCall = (fn: string, k: K, ...args: readonly Expr[]): Expr => calling(fn, text("&2"), text(bendTypeOf(k, decls, names.types)), ...args);

  /** `from`, and how many whole numbers there are from it up to but not including `to`. From 0 that is `to` itself, since Bend doesn't compute `Nat.sub(n, 0n)` for a variable `n`. */
  const span = (from: Value, to: Value, scope: Scope): { readonly from: Expr; readonly count: Expr } => {
    const end = value(to, NAT, scope);
    const start = value(from, NAT, scope);
    return { from: start, count: from.v === "lit" && from.value === 0 ? end : calling(OPS["nat.sub"].bend, end, start) };
  };

  const byPosition = (v: ByPosition, want: K, scope: Scope): Expr => {
    const k = typed(v.list, scope);
    // A value with no type has a problem, which lowering it reports.
    if (!k) return value(v.list, want, scope);
    if (k.k !== "array") return problem(v.at, "the value read by position here isn't a list", "read a position of an array");
    const list = value(v.list, k, scope);
    if (v.v === "at") {
      if (k.item.k === "maybe") return problem(v.at, "an item that may be absent is read by position, so an absent item and a position past the end look the same", "put the optional value in a record, and make a list of those");
      return baseCall("List.get", k.item, list, value(v.index, NAT, scope));
    }
    if (!v.to) return baseCall("List.drop", k.item, list, value(v.from, NAT, scope));
    const { from, count } = span(v.from, v.to, scope);
    return baseCall("List.take", k.item, baseCall("List.drop", k.item, list, from), count);
  };

  const reversed = (v: Reverse, want: K, scope: Scope): Expr => {
    const k = typed(v.list, scope);
    // A value with no type has a problem, which lowering it reports.
    if (!k) return value(v.list, want, scope);
    return k.k === "array" ? baseCall("List.reverse", k.item, value(v.list, k, scope)) : problem(v.at, "the value reversed here isn't a list", "reverse an array");
  };

  const flattened = (v: Flat, want: K, scope: Scope): Expr => {
    const k = typed(v.list, scope);
    // A value with no type has a problem, which lowering it reports.
    if (!k) return value(v.list, want, scope);
    return k.k === "array" && k.item.k === "array" ? baseCall("List.concat", k.item.item, value(v.list, k, scope)) : problem(v.at, "the value flattened here isn't a list of lists", "flatten an array of arrays");
  };

  const lookup = (v: Lookup, want: K, scope: Scope): Expr => {
    const k = typed(v.map, scope);
    // A value with no type has a problem, which lowering it reports.
    if (!k) return value(v.map, want, scope);
    if (k.k !== "map") return problem(v.at, "the value read by key here isn't a map", "read a key of a map from strings");
    if (k.value.k === "maybe") return problem(v.at, "a value that may be absent is read by key, so an absent value and a key the map lacks look the same", "put the optional value in a record, and make a map of those");
    return calling(`${TRANSLATION_ALIASES.maps}.Map.lookup`, text(bendTypeOf(k.value, decls, names.types)), value(v.map, k, scope), value(v.key, STRING, scope));
  };

  /** What Base's `def`, which takes a map and nothing else, gives of the map that `v` lists. */
  const listed = (def: "Map.keys" | "Map.values" | "Map.size", v: Listing, scope: Scope): Expr => {
    const k = typed(v.map, scope);
    // A value with no type has a problem, which lowering it reports.
    if (!k) return value(v.map, v.k, scope);
    return k.k === "map" ? baseCall(def, k.value, value(v.map, k, scope)) : problem(v.at, `the value whose ${v.of} are listed here isn't a map`, `list the ${v.of} of a map from strings`);
  };

  const entries = (v: Entries, scope: Scope): Expr => {
    const { k } = v;
    if (k.k !== "map") return problem(v.at, "the map built here is given a type that isn't a map", "give it the type of a map from strings");
    const start = v.base ? value(v.base, k, scope) : baseCall("Map.new", k.value);
    return v.entries.reduce((map, entry) => baseCall("Map.set", k.value, map, value(entry.key, STRING, scope), value(entry.value, k.value, scope)), start);
  };

  const value = (v: Value, want: K, scope: Scope): Expr => {
    switch (v.v) {
      case "var": {
        const b = scope.vars.get(v.name);
        if (!b) return problem(v.at, `\`${sourceName(v.name)}\` isn't a parameter or local of this function`, "use only the function's parameters and locals, and the values built from them");
        return whole(v.name, b, scope);
      }
      case "field":
      case "item": {
        // A function binds the value to a local before it gets here.
        if (v.of.v !== "var") return undefinable(v.at);
        const of = sourceName(v.of.name);
        const b = scope.vars.get(v.of.name);
        if (!b) return problem(v.at, `\`${of}\` isn't a parameter or local of this function`, "use only the function's parameters and locals, and the values built from them");
        const i = b.kind === "case" ? b.c.fields.findIndex((f) => f.ts === partName(v)) : -1;
        if (v.v === "item" && i < 0) return noElement(v);
        if (b.kind === "plain") return problem(v.at, `\`${of}.${partName(v)}\` is read where ${of}'s case isn't known`, `branch on ${of}'s tag first, and read the field inside the branch`);
        if (i < 0) return problem(v.at, `\`${of}.${partName(v)}\` reads the tag (or a field the case doesn't have) as a value`, "return a value built from the case's own fields");
        return { t: "var", name: b.binds[i]! };
      }
      case "pick":
        return lifted ? lifted.pick(v, want, scope) : undefinable(v.at);
      case "is":
        return lifted ? lifted.is(v, scope) : undefinable(v.at);
      case "over":
        if (v.how === "count" && v.list.v === "listing") return listed("Map.size", v.list, scope);
        if (v.how === "count") return baseCall("List.length", v.k, value(v.list, { k: "array", item: v.k }, scope));
        return lifted ? lifted.over(v, scope) : undefinable(v.at);
      case "sort":
        return lifted ? lifted.sort(v, scope) : undefinable(v.at);
      case "series":
        return lifted ? lifted.series(v, scope) : undefinable(v.at);
      case "at":
      case "slice":
        return byPosition(v, want, scope);
      case "reverse":
        return reversed(v, want, scope);
      case "flat":
        return flattened(v, want, scope);
      case "lookup":
        return lookup(v, want, scope);
      case "listing":
        return listed(v.of === "keys" ? "Map.keys" : "Map.values", v, scope);
      case "entries":
        return entries(v, scope);
      case "make": {
        const decl = declOf(v.type);
        if (!decl || decl.kind === "tuple" || decl.kind === "either") return problem(v.at, "this value's type isn't one of your declared types with named fields or tags", "give the value a declared record or union type");
        const c = casesOf(decl).find((x) => x.tag === v.tag);
        if (!c) return problem(v.at, `${decl.name} has no case ${JSON.stringify(v.tag)}`, `use one of ${casesOf(decl).map((x) => JSON.stringify(x.tag)).join(", ")}`);
        for (const name of v.fields.keys()) if (!c.fields.some((f) => f.ts === name)) problem(v.at, `${decl.name} ${c.tag === undefined ? "" : `case ${JSON.stringify(c.tag)} `}has no field ${name}`, "remove the field: only declared fields cross into Bend");
        const args = c.fields.map((f) => {
          const given = v.fields.get(f.ts);
          return given ? value(given, f.type, scope) : problem(v.at, `field ${f.ts} isn't given`, `write ${f.ts} in the object`);
        });
        return { t: "ctor", ctor: ctor(c), args };
      }
      case "wrap": {
        const decl = decls.get(v.type);
        const c = decl?.kind === "either" ? decl.cases.find((x) => x.is === v.is) : undefined;
        if (!c) return problem(v.at, `${v.type} isn't a type with a ${v.is} among its plain values`, `add ${v.is} to the type, or give a value of one of its own`);
        return { t: "ctor", ctor: `${names.types}${c.ctor}`, args: [value(v.value, c.type, scope)] };
      }
      case "tuple": {
        const decl = declOf(v.k);
        if (decl?.kind !== "tuple") return problem(v.at, "this value's type isn't one of your declared tuple types", "give the value a declared tuple type");
        if (decl.items.length !== v.items.length) return problem(v.at, `${decl.name} has ${decl.items.length} element(s), given ${v.items.length}`, "write each element of the tuple");
        return { t: "ctor", ctor: `${names.types}${decl.ctor}`, args: decl.items.map((k, i) => value(v.items[i]!, k, scope)) };
      }
      case "call": {
        const name = names.fn(v.fn);
        const sig = sigs.get(v.fn);
        if (!name || !sig) return problem(v.at, `\`${v.fn}\` isn't a function bend-ts translates`, "mark it for translation too, or compute the value without it");
        if (sig.params.length !== v.args.length) return problem(v.at, `\`${v.fn}\` takes ${sig.params.length} argument(s), given ${v.args.length}`, "pass every argument (defaults and optional arguments aren't translated)");
        const args = v.args.map((a, i) => value(a, sig.params[i]!, scope));
        if (scope.own?.fn !== v.fn) return { t: "call", fn: name, args };
        const { place, next } = scope.own;
        const others = args.filter((_, i) => i !== place);
        return { t: "call", fn: next, args: others.length ? others : [UNIT] };
      }
      case "op": {
        const op = OPS[v.op];
        if (op.args.length !== v.args.length) return problem(v.at, `${v.op} takes ${op.args.length} argument(s), given ${v.args.length}`, "pass the operation each of its arguments");
        return { t: "call", fn: op.bend, args: v.args.map((a, i) => value(a, op.args[i]!, scope)) };
      }
      case "list":
        return v.items.map((x) => value(x, v.k, scope)).reduceRight<Expr>((tail, head) => itemBefore(head, tail), NO_ITEMS);
      case "join": {
        const list: K = { k: "array", item: v.k };
        return v.parts.reduceRight<Expr | undefined>((rest, part) => {
          if (!rest) return value(part, list, scope);
          const [only, ...others] = part.v === "list" ? part.items : [];
          return only && !others.length ? itemBefore(value(only, v.k, scope), rest) : baseCall("List.append", v.k, value(part, list, scope), rest);
        }, undefined) ?? NO_ITEMS;
      }
      case "none":
        return ABSENT;
      case "some":
        return { t: "ctor", ctor: MAYBE.some, args: [value(v.value, innerOf(v.k), scope)] };
      case "when": {
        if (!isInBase(v)) return lifted ? lifted.when(v, want, scope) : undefinable(v.at);
        const inner = innerOf(want);
        return baseCall(want.k === "maybe" ? "Maybe.or" : "Maybe.default", inner, value(v.of, optionalOf(inner), scope), value(v.none, want, scope));
      }
      case "bind":
        return lifted ? lifted.bind(v, want, scope) : undefinable(v.at);
      case "cases":
        return lifted ? lifted.cases(v, want, scope) : undefinable(v.at);
      case "lit":
        return literal(v, want);
    }
  };

  const literal = (v: Extract<Value, { v: "lit" }>, want: K): Expr => {
    const k = want.k === v.k.k ? want : v.k;
    if (k.k === "bool" && typeof v.value === "boolean") return { t: "lit", text: v.value ? "True{}" : "False{}" };
    const whole = k.k === "num" ? WHOLE[k.bend] : undefined;
    if (k.k === "num" && whole && typeof v.value === "number") {
      if (!Number.isSafeInteger(v.value) || v.value < whole.min || v.value > whole.max) return problem(v.at, `${v.value} isn't ${whole.holds}`, "use a whole number in that range");
      return whole.write(v.value);
    }
    if (k.k === "string" && typeof v.value === "string") {
      const written = stringInBend(v.value);
      return "literal" in written ? text(written.literal) : problem(v.at, `this string literal has ${JSON.stringify(written.lone).slice(1, -1)}, half of a surrogate pair, and a Bend string holds whole characters`, "write the whole character, e.g. \"\\u{1F600}\"");
    }
    return problem(v.at, `a ${k.k === "num" ? k.bend : k.k} literal isn't translated yet`, "pass the value in as a parameter");
  };

  /** `scope` where variable `name` has type `k`, for {@link kindsAt}, which reads only types: the name needs no Bend variable. */
  const typedAs = (scope: Scope, name: string, k: K): Scope => ({ ...scope, vars: new Map(scope.vars).set(name, { kind: "plain", bend: "", k }) });

  /** What `scope` says of the types in a value. */
  const kindsAt = (scope: Scope): Kinds => ({
    variable: (name) => scope.vars.get(name)?.k,
    result: (fn) => sigs.get(fn)?.ret,
    field: (of, field) => {
      const b = of.v === "var" ? scope.vars.get(of.name) : undefined;
      const decl = b?.kind === "case" ? undefined : declOf(typed(of, scope));
      const fields = b?.kind === "case" ? b.c.fields : decl?.kind === "record" || decl?.kind === "tuple" ? casesOf(decl).flatMap((c) => c.fields) : [];
      return fields.find((f) => f.ts === field)?.type;
    },
    inCase: (v, tag) => {
      const taken = casesOfType(v.type, decls).filter((x) => (tag === undefined ? !v.arms.some((arm) => x.tag !== undefined && arm.tags.includes(x.tag)) : x.tag === tag));
      const held = v.on.v === "var" ? scope.vars.get(v.on.name) : undefined;
      const c = taken.find((x) => held?.kind === "case" && x.tag === held.c.tag) ?? taken[0];
      // Only types are read here, so the fields need no Bend variables.
      return kindsAt(c ? { ...scope, vars: new Map([...scope.vars, [v.name, { kind: "case", k: v.type, c, binds: [] }], ...heldBy(v.name, c)]) } : scope);
    },
    naming: (name, k) => kindsAt(typedAs(scope, name, k)),
  });

  /** The type of `v` in `scope`; undefined when it reads something that isn't there. */
  const typed = (v: Value, scope: Scope): K | undefined => kindOf(v, kindsAt(scope));

  /** The scope a function or law starts in: each parameter as a Bend variable of its own name. */
  const bindParams = (params: readonly { readonly name: string; readonly k: K }[]): { scope: Scope; params: { name: string; k: K }[] } => {
    const vars = new Map<string, Bound>();
    const made: Scope["made"] = new Map();
    const bound: { name: string; k: K }[] = [];
    for (const p of params) {
      const bend = fresh(p.name, { vars, matchable: [], nexts: [], loop: undefined, made });
      vars.set(p.name, { kind: "plain", bend, k: p.k });
      bound.push({ name: bend, k: p.k });
    }
    return { scope: { vars, matchable: bound.map((p) => p.name), nexts: [], loop: undefined, made }, params: bound };
  };

  return { problems, problem, noElement, casesOf: (k: K) => casesOfType(k, decls), value, span, typed, open, after, ctor, declOf, tagged, fresh, bindParams };
}

/** Whether computing `v` costs nothing, so it can be computed where it might not be needed: a variable or a literal (an enum's is a `make`). */
const isCheap = (v: Value): boolean => v.v === "var" || v.v === "lit" || v.v === "none" || (v.v === "make" && v.fields.size === 0);

/** Whether Base has a def for `v`: it only falls back to a value that costs nothing. */
const isInBase = (v: When): boolean => fallsBack(v) && isCheap(v.none);

/** The values inside `v` that are computed where `v` is: the sides of a `pick`, a `when` and a `cases` and the body of a `bind`, an `over`, a `series` or a `sort` are computed in its helper. */
const computedWith = (v: Value): readonly Value[] => (v.v === "pick" ? [v.cond] : v.v === "over" || v.v === "sort" || v.v === "series" ? beforeItems(v) : v.v === "when" ? [v.of] : v.v === "bind" ? [v.value] : v.v === "cases" ? [v.on] : partsOf(v));

/** The first read of a field or element of something other than a variable, that `v` needs before it can be lowered; the value it reads from needs none. */
const unnamed = (v: Value): PartRead | undefined => {
  for (const x of computedWith(v)) {
    const found = unnamed(x);
    if (found) return found;
  }
  return isPartRead(v) && v.of.v !== "var" ? v : undefined;
};

/** Whether `v` holds a value that only a def can compute: Bend matches to pick, to test a tag, to read a field or element, to open an optional and to go through a list, and only a def's body holds a `match`; and only a def's parameter holds a value it reads more than once. */
const needsDef = (v: Value): boolean => v.v === "pick" || v.v === "bind" || v.v === "is" || v.v === "cases" || isPartRead(v) || hasBody(v) || (v.v === "when" && !isInBase(v)) || partsOf(v).some(needsDef);

/** The developer's variables `v` reads, as one name for a def. */
const readNames = (v: Value, scope: Scope): string => [...new Set(readsOf(v).flatMap((name) => scope.made.get(name) ?? [name]).map(bendName))].join("_") || "literal";

/** The first record or tuple variable `v` reads a part of before it is opened. */
const unopened = (v: Value, scope: Scope, declOf: (k: K) => Decl | undefined): string | undefined => {
  if (isPartRead(v) && v.of.v === "var") {
    const b = scope.vars.get(v.of.name);
    return b?.kind === "plain" && opensFor(v, declOf(b.k)) ? v.of.name : undefined;
  }
  for (const x of computedWith(v)) {
    const found = unopened(x, scope, declOf);
    if (found) return found;
  }
  return undefined;
};

/** The first read of a part of variable `name` that is computed where `v` is. */
const partReadOf = (name: string, v: Value): PartRead | undefined => {
  if (isPartRead(v) && v.of.v === "var") return v.of.name === name ? v : undefined;
  for (const x of computedWith(v)) {
    const found = partReadOf(name, x);
    if (found) return found;
  }
  return undefined;
};

/** `x` with each result replaced by what `to` makes of it. */
const mapResults = (x: Tail, to: (result: Expr) => Expr): Tail =>
  x.t === "match" ? { ...x, arms: x.arms.map((a) => ({ ...a, body: mapResults(a.body, to) })), ...(x.rest && { rest: mapResults(x.rest, to) }) } : to(x);

/** `x` with `to` in place of variable `name`. */
const putFor = (x: Expr, name: string, to: Expr): Expr =>
  x.t === "var" ? (x.name === name ? to : x) : x.t === "lit" ? x : { ...x, args: x.args.map((a) => putFor(a, name, to)) };

/** `x` with each call of `fn` in a result, at any depth, replaced by what `to` makes of the arguments. */
const replaceCalls = (x: Tail, fn: string, to: (args: readonly Expr[]) => Expr): Tail => {
  const replaced = (e: Expr): Expr => {
    if (e.t === "var" || e.t === "lit") return e;
    const args = e.args.map(replaced);
    return e.t === "call" && e.fn === fn ? to(args) : { ...e, args };
  };
  return mapResults(x, replaced);
};

/** How many times `x` calls `fn`. */
const callsTo = (x: Expr, fn: string): number => (x.t === "var" || x.t === "lit" ? 0 : (x.t === "call" && x.fn === fn ? 1 : 0) + x.args.reduce((n, a) => n + callsTo(a, fn), 0));

/** How many times one path through `x` needs the function `name`: it calls it, or passes it on. */
const timesNeeded = (x: Tail, name: string): number => (x.t === "match" ? Math.max(0, ...x.arms.map((a) => timesNeeded(a.body, name)), x.rest ? timesNeeded(x.rest, name) : 0) : usesOf(x, name) + callsTo(x, name));

/** Whether `x` needs `name` as a parameter: it reads it, or calls it as a function. */
const takes = (x: Tail, name: string): boolean => usesOf(x, name) > 0 || timesNeeded(x, name) > 0;

/** The Bend type of a function from `params`, in order, to `ret`. */
const functionType = (params: readonly Carried[], ret: string): string => [...params.map((p) => (p.from === "next" ? `(${p.type})` : p.type)), ret].join(" -> ");

/** Whether a loop must carry `p` for a path on this route: its statements read it, or what the path goes on to takes it. */
const needed = (p: Carried, { stmts, onward }: Route): boolean => {
  const helper = onward.go === "helper" ? onward.helper : undefined;
  const params = helper?.params ?? [];
  const passed = params.some((q) => q.name === p.name && q.from === p.from);
  // A variable read whole is built from what it holds.
  if ((p.from === "host" || p.from === "field") && around(p.host).some((host) => uses(host, stmts))) return true;
  switch (p.from) {
    case "host": return uses(p.host, stmts) || params.some((q) => q.from === "host" && q.host === p.host);
    case "field": return uses(p.host, stmts, p.field) || passed || params.some((q) => q.from === "host" && q.host === p.host);
    case "next": return passed || helper?.name === p.name;
    case "unit": return false;
  }
};

/** `params` with each Bend variable once: two host variables can be one Bend variable. */
const unique = (params: readonly Carried[]): readonly Carried[] => [...new Map(params.toReversed().map((p) => [p.name, p])).values()].toReversed();

type ValueLowerer = ReturnType<typeof valueLowerer>;

/** Lowers what a def returns: a statement list, or one `pick`, `when`, `bind`, `cases`, `is`, `over`, `series` or `sort` as a call of its helper; `once`, one value in a def of its own, and the call of that; `walk`, a function read as {@link ChildCalls}; and `countDown`, one read as {@link CountedCalls}. */
type Paths = {
  readonly block: (stmts: readonly Stmt[], scope: Scope, then: Then) => Tail;
  readonly once: (role: Role, on: string, v: Value, scope: Scope) => Expr;
  readonly pick: (v: Pick, scope: Scope) => Expr;
  readonly when: (v: When, scope: Scope) => Expr;
  readonly bind: (v: Bind, scope: Scope) => Expr;
  readonly cases: (v: Cases, scope: Scope) => Expr;
  readonly is: (v: Is, scope: Scope) => Expr;
  readonly over: (v: OverItems, scope: Scope) => Expr;
  readonly series: (v: Series, scope: Scope) => Expr;
  readonly sort: (v: Sort, scope: Scope) => Expr;
  readonly walk: (calls: Extract<ChildCalls<Case>, { ok: true }>, scope: Scope) => Tail;
  readonly countDown: (calls: Extract<CountedCalls, { ok: true }>, scope: Scope) => Tail;
};

/** The lowering of paths of `fn`, whose statements are {@link direct}, that return a `returns`; the defs they need are added to `helpers`. */
function pathsTo(returns: K, fn: HostFn, name: string, l: ValueLowerer, typeOf: (k: K) => string, helpers: BendDef[]): Paths {
  const ret = typeOf(returns);

  /** Every variable a def lifted out at `scope` could need, by each host variable that holds it. */
  const carriable = (scope: Scope): readonly Carried[] => [
    ...[...scope.vars].flatMap(([host, b]): readonly Carried[] =>
      // What a case holds with nothing around it is a variable of its own.
      b.kind === "plain" ? [{ from: "host", host, name: b.bend, k: b.k, type: typeOf(b.k) }] : b.c.holds ? [] : b.binds.map((name, i) => ({ from: "field", host, field: b.c.fields[i]!.ts, name, type: typeOf(b.c.fields[i]!.type) }))),
    ...scope.nexts.map((n): Carried => ({ from: "next", ...n })),
  ];

  const selfCallRefused = (role: Role, why: string | undefined): void =>
    void l.problem(fn.at, `${fn.name} calls itself after a ${ROLES[role].needs} that Bend needs in a function of its own`, why === undefined ? "branch on the parameters in the order they are declared, and make the recursive call inside the last branch" : `${COUNTED_RULE}: ${why}`);

  /** Refuse a call of the function itself in `stmts`, which move to a def written before it. */
  const refuseSelfCall = (role: Role, stmts: readonly Stmt[]): void => {
    if (!callsOf(stmts).includes(fn.id)) return;
    const counted = countedCalls(fn, l.casesOf);
    selfCallRefused(role, counted.ok ? "here it calls itself inside a loop, so make the call before the loop or after it" : counted.why);
  };

  /** Refuse a def for `role` that returns `body`, where one path calls the function itself by `scope`'s `next` more than once. */
  const refuseTwice = (role: Role, body: Tail, scope: Scope): void => {
    if (scope.own && timesNeeded(body, scope.own.next) > 1) selfCallRefused(role, "here one path calls it more than once, so keep what it returns in a local");
  };

  const docOf = (role: Role, on: string): string => `${fn.name}, ${ROLES[role].doc(on)}.`;

  /** Write the def for `role`, with a name no other def of this function has; `bodyOf` gets that name. */
  const define = (role: Role, on: string, params: readonly { readonly name: string; readonly type: string }[], bodyOf: (own: string) => Tail): string => {
    const base = `${name}.${role}_${on}`;
    let own = base;
    for (let i = 2; helpers.some((h) => h.name === own); i++) own = `${base}${i}`;
    helpers.push({ doc: [docOf(role, on)], name: own, params: params.map((p) => ({ name: p.name, type: p.type })), ret, body: bodyOf(own) });
    return own;
  };

  /** Write the def for `role` that returns `body`, taking those of `params` it needs. */
  const helper = (role: Role, on: string, params: readonly Carried[], body: Tail): Helper => {
    const used = params.filter((p) => takes(body, p.name));
    return { name: define(role, on, used, () => body), params: used };
  };

  /** Make `stmts` a def of their own, taking the variables they use (`first` first, so all can be matched). */
  const lift = (role: Role, on: string, stmts: readonly Stmt[], scope: Scope, then: Then, first?: string): Helper => {
    if (!scope.own) refuseSelfCall(role, stmts);
    const all = unique(carriable(scope));
    const params = [...all.filter((p) => p.name === first), ...all.filter((p) => p.name !== first)];
    const body = block(stmts, { ...scope, matchable: params.map((p) => p.name) }, then);
    refuseTwice(role, body, scope);
    return helper(role, on, params, body);
  };

  /** A call of `h` at `scope`; `local`, when given, is a host variable bound here and its value. */
  const call = (h: Helper, scope: Scope, local?: { readonly host: string; readonly value: Expr }): Extract<Expr, { t: "call" }> => ({
    t: "call",
    fn: h.name,
    args: h.params.map((p): Expr => {
      switch (p.from) {
        case "host": return p.host === local?.host ? local.value : l.value({ v: "var", name: p.host, at: fn.at }, p.k, scope);
        case "field":
        case "next": return { t: "var", name: p.name };
        case "unit": return UNIT;
      }
    }),
  });

  /** Open each record or tuple `v` reads a part of by a `match`, and go on with `use`; or with `closed`, at the first one (Bend variable `bend`) no `match` here can open. */
  const opening = (v: Value, scope: Scope, closed: (bend: string, scope: Scope) => Tail, use: (scope: Scope) => Tail): Tail => {
    const on = unopened(v, scope, l.declOf);
    const b = on === undefined ? undefined : scope.vars.get(on);
    const decl = b?.kind === "plain" ? l.declOf(b.k) : undefined;
    if (on === undefined || b?.kind !== "plain" || !decl) return use(scope);
    if (!scope.matchable.includes(b.bend)) return closed(b.bend, scope);
    const [c] = casesOf(decl);
    const opened = l.open(scope, b, c!);
    return { t: "match", on: b.bend, arms: [{ ctor: l.ctor(c!), binds: opened.binds, body: opening(v, opened.scope, closed, use) }] };
  };

  /** Go on with `use` where `v`, which the first of `stmts` computes, can be lowered: a record or tuple it reads a part of is opened by a `match` first. */
  const readable = (v: Value, stmts: readonly Stmt[], scope: Scope, then: Then, use: (scope: Scope) => Tail): Tail =>
    opening(v, scope, (bend, at) => call(lift("on", bend, stmts, at, then, bend), at), use);

  /**
   * Compute `v`, the value the first of `stmts` needs, where it is {@link readable}, and go on with `use`. `use` lowers `v` by calling `x`, after the statements that follow it, so a `pick` added above another
   * takes the later name.
   */
  const computed = (v: Value, k: K, stmts: readonly Stmt[], scope: Scope, then: Then, use: (x: () => Expr, scope: Scope) => Tail): Tail =>
    readable(v, stmts, scope, then, (at) => use(() => l.value(v, k, at), at));

  /** The variables of `scope` but what `name` holds inside it, which goes when `name` is bound anew. */
  const withoutInside = (scope: Scope, name: string): readonly (readonly [string, Bound])[] => [...scope.vars].filter(([host]) => !isInside(name, host));

  /** `scope` with host variable `name` bound to Bend variable `bend`. */
  const withLocal = (scope: Scope, name: string, bend: string, k: K): Scope => ({ ...scope, vars: new Map(withoutInside(scope, name)).set(name, { kind: "plain", bend, k }) });

  /** `scope` with host variable `name` bound anew, to a Bend variable of its own. */
  const rebind = (scope: Scope, name: string, k: K): { readonly bend: string; readonly scope: Scope } => {
    const vars = new Map(withoutInside(scope, name));
    vars.delete(name);
    const bend = l.fresh(name, { ...scope, vars });
    return { bend, scope: withLocal({ ...scope, vars }, name, bend, k) };
  };

  /** `scope` where paths that set some of `names` meet: each is a Bend variable of its own, whichever value a path gave it. */
  const joined = (scope: Scope, names: readonly string[]): Scope =>
    names.reduce((at, name) => {
      const b = at.vars.get(name);
      return b ? rebind(at, name, b.k).scope : at;
    }, scope);

  /** `scope` with host variable `name` bound to what variable `from` is, and to each value that is known to hold with nothing around it; undefined where `from` isn't bound. */
  const copied = (scope: Scope, name: string, from: string): Scope | undefined => {
    const inside = [...scope.vars].flatMap(([host, b]) => (isInside(from, host) ? [[`${name}${host.slice(from.length)}`, b] as const] : []));
    const held = scope.vars.get(from);
    return held && { ...scope, vars: new Map([...withoutInside(scope, name), [name, held], ...inside]) };
  };

  /** Give a local its value and run `rest`: in a helper that takes it first, unless the value is a variable or nothing here reads it. */
  const assigned = (s: Extract<Stmt, { s: "let" | "set" }>, rest: readonly Stmt[], scope: Scope, then: Then): Tail => {
    const k = s.s === "let" ? s.k : scope.vars.get(s.name)?.k;
    if (!k) return l.problem(s.at, `\`${s.name}\` is given a new value where it isn't a local of this function`, "declare it as a local first");
    const copy = s.value.v === "var" ? copied(scope, s.name, s.value.name) : undefined;
    if (copy) return block(rest, copy, then);
    return computed(s.value, k, [s, ...rest], scope, then, (x, at) => {
      const next = straightTo({ stmts: rest, onward: then }, at.loop);
      if (next) return call(next, at, { host: s.name, value: x() });
      const inner = rebind(at, s.name, k);
      return call(lift("let", inner.bend, rest, inner.scope, then, inner.bend), at, { host: s.name, value: x() });
    });
  };

  /** Bind the value `read` reads its part from to a local, and run `stmts`, whose first statement needs `read`, with the part read from that local. */
  const named = (read: PartRead, stmts: readonly [Stmt, ...Stmt[]], scope: Scope, then: Then): Tail => {
    const { of } = read;
    const k = l.typed(of, scope);
    // A value with no type has a problem, which lowering it reports.
    if (!k) return computed(of, returns, stmts, scope, then, (x) => x());
    if (!opensFor(read, l.declOf(k))) return read.v === "item" ? l.noElement(read) : l.problem(read.at, `\`${read.field}\` is read from a value whose case isn't known`, "give the value a name, branch on its tag, and read the field inside the branch");
    return computed(of, k, stmts, scope, then, (x, at) => {
      // No host variable has a space in its name, so this local's can't clash with one.
      const host = `of ${at.made.size}`;
      const bend = l.fresh(of.v === "field" ? of.field : of.v === "item" ? `item${of.index}` : `of_${partName(read)}`, at);
      const inLocal = (v: Value): Value => (v === read ? { ...read, of: { v: "var", name: host, at: of.at } } : mapParts(v, inLocal));
      const [first, ...rest] = stmts;
      const inner: Scope = { ...withLocal(at, host, bend, k), made: new Map(at.made).set(host, readsOf(of).flatMap((n) => at.made.get(n) ?? [n])) };
      return call(lift("let", bend, [mapOwnValues(first, inLocal), ...rest], inner, then, bend), at, { host, value: x() });
    });
  };

  /** The lists of answers in `scope` for the items of the loop that names one `item`, of those its body `reads`. */
  const answersIn = (scope: Scope, item: string, reads: (name: string) => boolean): readonly string[] => [...scope.vars.keys()].filter((name) => isAnswerFor(item, name) && reads(name));

  /** `scope` without the lists of answers a loop goes through itself. */
  const withoutAnswers = (scope: Scope, answers: readonly string[]): Scope => ({ ...scope, vars: new Map([...scope.vars].filter(([host]) => !answers.includes(host))) });

  /** How a loop's def goes through the lists `answers` beside its own: the parameters it takes first, one per list, and what stands for each list and its first answer. No name is one of `also`. */
  const besideItems = (answers: readonly string[], scope: Scope, also: readonly string[]) => {
    const names: string[] = [];
    const free = (hint: string): string => {
      const name = l.fresh(hint, scope, [...also, ...names]);
      names.push(name);
      return name;
    };
    const lists = answers.map((host) => ({ host, list: free(host), answer: free("answer"), rest: free("rest") }));
    return {
      names,
      params: lists.map((x) => ({ name: x.list, type: typeOf({ k: "array", item: fn.ret }) })),
      /** Each list at the loop's first call. */
      lists: (at: Scope): readonly Expr[] => lists.map((x) => l.value({ v: "var", name: x.host, at: fn.at }, { k: "array", item: fn.ret }, at)),
      rest: lists.map((x): Expr => ({ t: "var", name: x.rest })),
      /** The answers for the current item, as a def the body moves to takes them. */
      own: lists.map((x): Carried => ({ from: "host", host: x.host, name: x.answer, k: fn.ret, type: typeOf(fn.ret) })),
      /** `scope` in the loop's body, where each name is the answer for the current item. */
      bound: (at: Scope): Scope => lists.reduce((inner, x) => withLocal(inner, x.host, x.answer, fn.ret), at),
      /** `body` with the first answer of each list open. The lists are as long as the loop's own, so `none`, what the loop returns where no item is left, is never reached by one of them alone. */
      opened: (none: Tail, body: Tail): Tail =>
        lists.reduceRight((inner, x): Tail => ({ t: "match", on: x.list, arms: [{ ctor: LIST.empty, binds: [], body: none }, { ctor: LIST.item, binds: [x.answer, x.rest], body: inner }] }), body),
    };
  };

  /** The {@link Rounds} of loop `s`. */
  const roundsOf = (s: LoopStmt): Rounds => {
    if (s.s === "each") {
      const list: K = { k: "array", item: s.k };
      return {
        role: s.index === undefined ? "for" : "forIndex", on: s.list.v === "var" ? s.list.name : "items", type: typeOf(list), none: LIST.empty, more: LIST.item,
        reads: s.list, start: (at) => [l.value(s.list, list, at), ...(s.index === undefined ? [] : [natural(0)])],
      };
    }
    return {
      role: "times", on: "left", type: typeOf(NAT), none: COUNTING.zero, more: COUNTING.next,
      reads: { v: "op", op: "nat.sub", args: [s.to, s.from], at: s.at },
      start: (at) => {
        const { from, count } = l.span(s.from, s.to, at);
        return [count, from];
      },
    };
  };

  const loop = (s: LoopStmt, rest: readonly Stmt[], scope: Scope, then: Then): Tail => {
    if (s.index !== undefined && setIn(s.body).includes(s.index)) return l.problem(s.at, `\`${s.index}\` is given a new value in the loop that counts it`, "use a local of its own for the new value, or leave the loop with a `break`");
    const rounds = roundsOf(s);
    return readable(rounds.reads, [s, ...rest], scope, then, (at) => running(s, rounds, rest, at, then));
  };

  /**
   * Run loop `s`, which goes through `rounds`, in a helper that takes what is left of it first, and `rest` where no round is left or a
   * `break` leaves it; and the call of it. `local`, when given, is a host variable bound in `at` and what the loop starts with for it.
   */
  const running = (s: LoopStmt, rounds: Rounds, rest: readonly Stmt[], at: Scope, then: Then, local?: { readonly host: string; readonly value: () => Expr }): Expr => {
    const stmts = [...s.body, ...rest];
    refuseSelfCall("for", at.own ? s.body : stmts);
    const callsAfter = callsOf(rest).includes(fn.id);
    const start = joined(at, setIn(s.body));
    const answers = s.s === "each" ? answersIn(start, s.item, (name) => uses(name, s.body)) : [];
    // The body's own `continue` and `break` stay in this loop; those in `rest` are of the loop around it.
    const routes = [{ stmts: s.body, onward: then }, ...routesFrom({ stmts: rest, onward: then }, at.loop)];
    const taken = carriable(withoutAnswers(start, answers)).filter((p) => routes.some((route) => needed(p, route)) || (callsAfter && p.name === at.own?.next));
    const carried = unique(taken);
    const kept = new Set([...setIn(stmts), ...taken.flatMap((p) => (p.from === "host" ? [p.host] : []))]);
    const inner: Scope = { ...start, vars: new Map([...start.vars].filter(([host, b]) => b.kind === "case" || kept.has(host))), matchable: carried.map((p) => p.name) };
    const left = l.fresh(rounds.on, inner);
    const [first, ...position] = roundVariables(s);
    const item = l.fresh(first.name, inner, [left]);
    const own = [{ ...first, bend: item }, ...position.map((x) => ({ ...x, bend: l.fresh(x.name, inner, [left, item]) }))].map(({ name: host, k, bend }) => ({ from: "host", host, name: bend, k, type: typeOf(k) }) as const);
    const beside = besideItems(answers, inner, [left, ...own.map((p) => p.name)]);
    const names = [...own.map((p) => p.name), ...beside.names];
    // The loop's index is a parameter of its def; `more` binds the item of a list.
    const [index, items] = [own.filter((p) => p.host === s.index), own.filter((p) => p.host !== s.index).map((p) => p.name)];
    // The code after the loop is lowered first, so a loop added above another takes the later name.
    const after = block(rest, inner, then);
    const leaves: Helper | undefined = (jumpsIn(s.body).has("break") || answers.length > 0) && !onlyEnds(rest) ? helper("end", item, carried, after) : undefined;
    const end = leaves ? call(leaves, inner) : after;

    const params: readonly Carried[] = carried.length ? carried : [{ from: "unit", name: l.fresh("unit", inner, [left, ...names]), type: "Unit" }];
    const next: Carried = { from: "next", name: l.fresh("next", inner, [left, ...names]), type: functionType(params, ret) };
    const goOn: Helper = { name: next.name, params };
    const here: Loop = { next: goOn, after: leaves ? { stmts: [], onward: { go: "helper", helper: leaves } } : { stmts: rest, onward: then }, outer: at.loop };
    const inBody: Scope = { ...own.reduce((scope, p) => withLocal(scope, p.host, p.name, p.k), beside.bound(inner)), matchable: [...own.map((p) => p.name), ...inner.matchable], nexts: [...inner.nexts, next], loop: here };
    const body = block(s.body, inBody, { go: "helper", helper: goOn });

    const others = l.fresh("rest", inBody, [left, ...beside.names]);
    // The loop's def, which takes `carry` last, returns `ends` where no round is left and `forRound` for a round; and its first call.
    const written = (carry: readonly Carried[], ends: Tail, forRound: (own: string) => Tail): Expr => {
      const def = define(rounds.role, item, [...beside.params, { name: left, type: rounds.type }, ...index, ...carry], (self) => beside.opened(ends, {
        t: "match", on: left, arms: [{ ctor: rounds.none, binds: [], body: ends }, { ctor: rounds.more, binds: [...items, others], body: forRound(self) }],
      }));
      return calling(def, ...beside.lists(at), ...rounds.start(at), ...call({ name: def, params: carry }, at, local && { host: local.host, value: local.value() }).args);
    };
    const onward: readonly Expr[] = [...beside.rest, { t: "var", name: others }, ...index.map((p) => nextIndex(p.name))];
    // No helper takes `next`, so the body stays in the loop's def and calls it by name.
    if (usesOf(body, next.name) === 0) return written(carried, end, (self) => replaceCalls(body, next.name, (args) => calling(self, ...onward, ...(carried.length ? args : []))));
    // The loop's def is passed as a value, and its type is `next`'s only if it uses each parameter at most once.
    const ends = carried.some((p) => usesOf(end, p.name) > 1) ? call(helper("end", item, carried, end), inner) : end;
    const each = helper("body", item, [...own, ...beside.own, ...carried, next], body);
    return written(params, ends, (self) => ({ t: "call", fn: each.name, args: each.params.map((p): Expr => (p.name === next.name ? calling(self, ...onward) : { t: "var", name: p.name })) }));
  };

  /** Compute an `if`'s condition and branch on it in a helper that takes it first. */
  const chosen = (s: Extract<Stmt, { s: "if" }>, rest: readonly Stmt[], scope: Scope, then: Then): Tail =>
    computed(s.cond, { k: "bool" }, [s, ...rest], scope, then, (x, at) => {
      const reads = readNames(s.cond, at);
      const bend = l.fresh(`if_${reads}`, at);
      // No host variable has a space in its name, so the condition's can't clash with one.
      const cond = `if ${bend}`;
      const on: Branch = { s: "branch", on: cond, arms: [{ tags: ["true"], body: s.yes }], otherwise: s.no, at: s.at };
      return call(lift("if", reads, [on, ...rest], withLocal(at, cond, bend, { k: "bool" }), then, bend), at, { host: cond, value: x() });
    });

  /** Return what the branch `sidesOn` makes on the value `of`, of type `k`, returns, from a helper that takes that value first; and the call of it. `sidesOn` gets the variable that holds the value there. */
  const choice = (role: "pick" | "when" | "cases", of: Value, k: K, at: Where, scope: Scope, sidesOn: (tested: string) => Omit<Branch, "s" | "on" | "at">): Expr => {
    const reads = readNames(of, scope);
    const bend = l.fresh(`${role}_${reads}`, scope);
    // No host variable has a space in its name, so this value's can't clash with one.
    const tested = `${role} ${bend}`;
    const on: Branch = { s: "branch", on: tested, ...sidesOn(tested), at };
    const chooses = lift(role, reads, [on], withLocal(scope, tested, bend, k), { go: "nowhere", at }, bend);
    return call(chooses, scope, { host: tested, value: l.value(of, k, scope) });
  };

  /** Return the side of `v` its condition chooses. */
  const pick = (v: Pick, scope: Scope): Expr => {
    const side = (value: Value): readonly Stmt[] => [{ s: "return", value, at: v.at }];
    return choice("pick", v.cond, { k: "bool" }, v.at, scope, () => ({ arms: [{ tags: ["true"], body: side(v.yes) }], otherwise: side(v.no) }));
  };

  /** Return the side of `v` for whether its optional value is present. */
  const when = (v: When, scope: Scope): Expr => {
    const k = l.typed(v.of, scope);
    // A value with no type has a problem, which lowering it reports.
    if (!k) return l.value(v.of, optionalOf(returns), scope);
    const side = (value: Value): Stmt => ({ s: "return", value, at: v.at });
    return choice("when", v.of, k, v.at, scope, (tested) => ({
      arms: [{ tags: ["some"], body: [{ s: "let", name: v.name, k: innerOf(k), value: { v: "var", name: presentOf(tested), at: v.at }, at: v.at }, side(v.some)] }],
      otherwise: [side(v.none)],
    }));
  };

  /** Return the body of `v` from a helper that takes the value it names first; and the call of it. */
  const bind = (v: Bind, scope: Scope): Expr => {
    const inner = rebind(scope, v.name, v.k);
    const gives = lift("let", inner.bend, [{ s: "return", value: v.body, at: v.at }], inner.scope, { go: "nowhere", at: v.at }, inner.bend);
    return call(gives, scope, { host: v.name, value: l.value(v.value, v.k, scope) });
  };

  /** Return `v` from a def of its own; and the call of it. */
  const once = (role: Role, on: string, v: Value, scope: Scope): Expr => call(lift(role, on, [{ s: "return", value: v, at: v.at }], scope, { go: "nowhere", at: v.at }), scope);

  /** Return the value `v` has for the case its union value is. */
  const cases = (v: Cases, scope: Scope): Expr => {
    const held = v.on.v === "var" ? scope.vars.get(v.on.name) : undefined;
    const at = held?.kind === "case" && v.on.v === "var" ? copied(scope, v.name, v.on.name) : undefined;
    if (at && held?.kind === "case") {
      // A case already known on this path has its value with no match.
      const side = valueFor(v, held.c.tag);
      return unnamed(side) || unopened(side, at, l.declOf) !== undefined ? once("cases", readNames(v.on, scope), side, at) : l.value(side, returns, at);
    }
    const known = [v.name, ...(v.on.v === "var" ? [v.on.name] : [])];
    return choice("cases", v.on, v.type, v.at, scope, (tested) => {
      const side = (value: Value): readonly Stmt[] => [...known.map((name): Stmt => ({ s: "let", name, k: v.type, value: { v: "var", name: tested, at: v.at }, at: v.at })), { s: "return", value, at: v.at }];
      return { arms: v.arms.map((arm) => ({ tags: arm.tags, body: side(arm.value) })), otherwise: side(v.otherwise) };
    });
  };

  /** Match the value `v` tests over every case of its type, in a helper that returns whether it is one of the tags; and the call of it. */
  const is = (v: Is, scope: Scope): Expr => {
    if (!l.tagged(v.type)) return l.problem(v.at, "the value tested here isn't a union, a set of string literals or a boolean, so it has no tag to test", "test a tagged union's tag");
    const reads = readNames(v.of, scope);
    const tested = `is_${reads}`;
    const answer = (value: boolean): readonly Stmt[] => [{ s: "return", value: { v: "lit", k: { k: "bool" }, value, at: v.at }, at: v.at }];
    const on: Branch = { s: "branch", on: tested, arms: [{ tags: v.tags, body: answer(true) }], otherwise: answer(false), at: v.at };
    const { scope: own, params } = l.bindParams([{ name: tested, k: v.type }]);
    const body = block([on], own, { go: "nowhere", at: v.at });
    const type = typeOf(v.type);
    const written = helpers.find((h) => h.doc[0] === docOf("is", reads) && h.params[0]?.type === type && JSON.stringify(h.body) === JSON.stringify(body));
    const test = written?.name ?? define("is", reads, params.map((p) => ({ name: p.name, type })), () => body);
    return { t: "call", fn: test, args: [l.value(v.of, v.type, scope)] };
  };

  /** Run the loop that computes `v`, and return the local it builds up. */
  const fold = (v: Fold, scope: Scope): Expr => {
    const outside: Scope = { ...scope, nexts: [], loop: undefined };
    const s = foldLoop(v);
    const last: Stmt = { s: "return", value: { v: "var", name: v.acc, at: v.at }, at: v.at };
    return running(s, roundsOf(s), [last], withLocal(outside, v.acc, l.fresh(v.acc, outside), v.to), { go: "nowhere", at: v.at }, { host: v.acc, value: () => l.value(v.init, v.to, scope) });
  };

  /** What `step` makes of `body`, of type `k`, for the item or number `on` at `scope`: `body` is computed there once what it reads is open, and in a def of its own where a `match` there can't open that. */
  const eachStep = (body: Value, k: K, on: string, scope: Scope, step: (body: Expr, at: Scope) => Expr): Tail => {
    const inDef = (at: Scope): Tail => step(pathsTo(k, fn, name, l, typeOf, helpers).once("each", on, body, at), at);
    return unnamed(body) ? inDef(scope) : opening(body, scope, (_, at) => inDef(at), (at) => step(l.value(body, k, at), at));
  };

  /** Make the list of `v` in a helper that takes how many items are left first, then the index, then the variables the body reads; and the call of it. */
  const series = (v: Series, scope: Scope): Expr => {
    refuseSelfCall("series", [{ s: "return", value: v.body, at: v.at }]);
    const reads = new Set(readsOf(v.body));
    const inner: Scope = { ...scope, vars: new Map([...scope.vars].filter(([host]) => reads.has(host))), nexts: [] };
    const left = l.fresh("left", inner);
    const on = l.fresh(v.index ?? "item", inner, [left]);
    const rest = l.fresh("rest", inner, [left, on]);
    const index = v.index === undefined ? [] : [{ host: v.index, name: on, type: typeOf(NAT) }];
    const params = unique(carriable(inner));
    const inBody: Scope = { ...index.reduce((at, p) => withLocal(at, p.host, p.name, NAT), inner), matchable: [...index.map((p) => p.name), ...params.map((p) => p.name)] };
    // The body is lowered before the def is named, so `rest` stands there for what the def gives for the numbers left.
    const steps = eachStep(v.body, v.to, on, inBody, (body) => itemBefore(body, { t: "var", name: rest }));
    const carried = params.filter((p) => takes(steps, p.name));
    const own = define("series", on, [{ name: left, type: typeOf(NAT) }, ...index, ...carried], (self) => ({
      t: "match", on: left, arms: [
        { ctor: COUNTING.zero, binds: [], body: NO_ITEMS },
        { ctor: COUNTING.next, binds: [rest], body: mapResults(steps, (step) => putFor(step, rest, calling(self, { t: "var", name: rest }, ...index.map((p) => nextIndex(p.name)), ...carried.map((p): Expr => ({ t: "var", name: p.name }))))) },
      ],
    }));
    return calling(own, l.value(v.count, NAT, scope), ...index.map(() => natural(0)), ...call({ name: own, params: carried }, scope).args);
  };

  /** Go through the list of `v` in a helper that takes the list first, then the variables the body reads; and the call of it. */
  const over = (v: OverItems, scope: Scope): Expr => {
    if (v.how === "fold") return fold(v, scope);
    if (v.how === "find" && v.k.k === "maybe") return l.problem(v.at, "an item that may be absent is looked for, so finding an absent item and finding none look the same", "put the optional value in a record, and make a list of those");
    const reads = new Set(readsOf(v.body));
    const inner: Scope = { ...scope, vars: new Map([...scope.vars].filter(([host]) => reads.has(host))), nexts: [] };
    const list = l.fresh(v.list.v === "var" ? v.list.name : "items", inner);
    const item = l.fresh(v.item, inner, [list]);
    const left = l.fresh("rest", inner, [list, item]);
    const index = v.index === undefined ? [] : [{ host: v.index, name: l.fresh(v.index, inner, [list, item, left]), type: typeOf(NAT) }];
    const answers = answersIn(inner, v.item, (name) => reads.has(name));
    const beside = besideItems(answers, withoutAnswers(inner, answers), [list, item, left, ...index.map((p) => p.name)]);
    const type = typeOf(v.k);
    const { none, settles } = FORMS[v.how];
    // A step is lowered before its def has a name, so `rest` stands there for what the def gives for the rest of the list.
    const rest: Expr = { t: "var", name: left };

    const params = unique(carriable(withoutAnswers(inner, answers)));
    refuseSelfCall(v.how, [{ s: "return", value: v.body, at: v.at }]);
    const bodyKind: K = v.how === "map" ? v.to : { k: "bool" };
    const step = (body: Expr, at: Scope): Expr => stepOf(v.how, type, l.value({ v: "var", name: v.item, at: v.at }, v.k, at), body, rest);
    const inBody: Scope = { ...index.reduce((at, p) => withLocal(at, p.host, p.name, NAT), withLocal(beside.bound(inner), v.item, item, v.k)), matchable: [item, ...index.map((p) => p.name), ...params.map((p) => p.name)] };
    // The body is lowered before the def is named, so an `over` inside it takes the earlier name.
    const steps = eachStep(v.body, bodyKind, item, inBody, step);
    const carried = params.filter((p) => takes(steps, p.name));
    const passed = carried.map((p): Expr => ({ t: "var", name: p.name }));
    const listType = typeOf({ k: "array", item: v.k });
    const own = define(v.how, item, [...beside.params, { name: list, type: listType }, ...index, ...carried, ...(settles ? [{ name: l.fresh("unit", inner, [list, item, left, ...index.map((p) => p.name), ...beside.names]), type: "Unit" }] : [])], (self) => beside.opened(none, {
      t: "match", on: list, arms: [
        { ctor: LIST.empty, binds: [], body: none },
        { ctor: LIST.item, binds: [item, left], body: mapResults(steps, (step) => putFor(step, left, calling(self, ...beside.rest, rest, ...index.map((p) => nextIndex(p.name)), ...passed))) },
      ],
    }));
    return calling(own, ...beside.lists(scope), l.value(v.list, { k: "array", item: v.k }, scope), ...index.map(() => natural(0)), ...call({ name: own, params: carried }, scope).args, ...(settles ? [UNIT] : []));
  };

  /** Put the list of `v` in order in a helper that takes the list first, then the variables the body reads, with another that puts one item in its place; and the call of it. */
  const sort = (v: Sort, scope: Scope): Expr => {
    refuseSelfCall("sort", [{ s: "return", value: v.body, at: v.at }]);
    const reads = new Set(readsOf(v.body));
    const outside: Scope = { ...scope, vars: new Map([...scope.vars].filter(([host]) => reads.has(host))), nexts: [] };
    const params = unique(carriable(outside));
    const item = l.fresh(v.first, outside);
    const sorted = l.fresh("sorted", outside, [item]);
    const other = l.fresh(v.second, outside, [item, sorted]);
    const left = l.fresh("rest", outside, [item, sorted, other]);
    const list = l.fresh(v.list.v === "var" ? v.list.name : "items", outside, [item, left]);
    const listType = typeOf(returns);
    const valueOf = (host: string, at: Scope): Expr => l.value({ v: "var", name: host, at: v.at }, v.k, at);
    // The body is lowered before the def that inserts has a name, so this one stands there for it. No def has a space in its name.
    const again = "insert again";

    /** Put the item, `x`, before the other one where `goesFirst` holds, else after it and further on. */
    const placed = (x: Expr, goesFirst: Expr, at: Scope): Expr => {
      const y = valueOf(v.second, at);
      const rest: Expr = { t: "var", name: left };
      return calling("Bool.pick", text(listType), goesFirst, itemBefore(x, itemBefore(y, rest)), itemBefore(y, calling(again, x, rest)));
    };
    const inDef = (x: Expr, at: Scope): Tail => placed(x, pathsTo({ k: "bool" }, fn, name, l, typeOf, helpers).once("each", item, v.body, at), at);
    const nested = unnamed(v.body) !== undefined;
    /** Open variable `host`, one of the two items, where the body reads a part of it here. */
    const openedItem = (host: string, at: Scope, use: (at: Scope) => Tail): Tail => {
      const read = nested ? undefined : partReadOf(host, v.body);
      return read ? opening(read, at, (_, closed) => use(closed), use) : use(at);
    };
    // Bend matches in binder order: the item, the sorted list, the item in front of that, then what the body reads from outside.
    const atItem: Scope = { ...withLocal(outside, v.first, item, v.k), matchable: [item, sorted, ...params.map((p) => p.name)] };
    const steps = openedItem(v.first, atItem, (at) => {
      const x = valueOf(v.first, at);
      const atOther: Scope = { ...withLocal(at, v.second, other, v.k), matchable: [other, ...l.after(at, sorted)] };
      const inserted = openedItem(v.second, atOther, (both) =>
        nested ? inDef(x, both) : opening(v.body, both, (_, closed) => inDef(x, closed), (ready) => placed(x, l.value(v.body, { k: "bool" }, ready), ready)));
      return { t: "match", on: sorted, arms: [{ ctor: LIST.empty, binds: [], body: itemBefore(x, NO_ITEMS) }, { ctor: LIST.item, binds: [other, left], body: inserted }] };
    });
    const carried = params.filter((p) => takes(steps, p.name));
    const passed = carried.map((p): Expr => ({ t: "var", name: p.name }));
    const insert = define("insert", item, [{ name: item, type: typeOf(v.k) }, { name: sorted, type: listType }, ...carried], (self) => replaceCalls(steps, again, (args) => calling(self, ...args, ...passed)));
    const own = define("sort", item, [{ name: list, type: listType }, ...carried], (self) => ({
      t: "match", on: list, arms: [
        { ctor: LIST.empty, binds: [], body: NO_ITEMS },
        { ctor: LIST.item, binds: [item, left], body: calling(insert, { t: "var", name: item }, calling(self, { t: "var", name: left }, ...passed), ...passed) },
      ],
    }));
    return calling(own, l.value(v.list, returns, scope), ...call({ name: own, params: carried }, scope).args);
  };

  /** Whether some path through `stmts` runs past their end. */
  const falls = (stmts: readonly Stmt[], scope: Scope): boolean => {
    const [s, ...rest] = stmts;
    if (!s) return true;
    switch (s.s) {
      case "return":
      case "continue":
      case "break": return false;
      case "let": return falls(rest, withLocal(scope, s.name, s.name, s.k));
      case "set": return falls(rest, joined(scope, [s.name]));
      case "each":
      case "count": return falls(rest, joined(scope, setIn(s.body)));
      case "if": return (falls(s.yes, scope) || falls(s.no, scope)) && falls(rest, scope);
      case "branch": {
        const b = scope.vars.get(s.on);
        const cases = b?.kind === "case" ? [b.c] : ((b && l.tagged(b.k)?.cases) ?? []);
        return cases.some((c) => falls(armOf(s, c.tag), b?.kind === "plain" ? l.open(scope, b, c).scope : scope)) && falls(rest, scope);
      }
    }
  };

  /** What a branch matches on: its variable and that variable's cases, or the hole left by a problem. */
  const scrutinee = (s: Branch, scope: Scope): { readonly ok: true; readonly b: Bound; readonly cases: readonly Case[] } | { readonly ok: false; readonly hole: Expr } => {
    const b = scope.vars.get(s.on);
    if (!b) return { ok: false, hole: l.problem(s.at, `\`${sourceName(s.on)}\` isn't a parameter or local of this function`, "branch on a parameter's or local's tag") };
    const type = l.tagged(b.k);
    if (!type) return { ok: false, hole: l.problem(s.at, `\`${sourceName(s.on)}\` isn't a union, a set of string literals or a boolean, so it has no tag to branch on`, "branch on a tagged union's tag") };
    const { cases } = type;
    for (const tag of s.arms.flatMap((a) => a.tags)) if (!cases.some((c) => c.tag === tag)) l.problem(s.at, `${type.name} has no case ${JSON.stringify(tag)}`, `use one of ${cases.map((c) => JSON.stringify(c.tag)).join(", ")}`);
    return { ok: true, b, cases };
  };

  const branch = (stmts: readonly Stmt[], first: Branch, rest: readonly Stmt[], scope: Scope, then: Then): Tail => {
    const on = scrutinee(first, scope);
    if (!on.ok) return on.hole;
    const { b, cases } = on;
    // A case already known on this path takes its arm with no match.
    if (b.kind === "case") return block([...armOf(first, b.c.tag), ...rest], scope, then);
    if (!scope.matchable.includes(b.bend)) return call(lift("on", b.bend, stmts, scope, then, b.bend), scope);

    const arm = (c: Case, body: readonly Stmt[], next: Then): Arm => {
      const opened = l.open(scope, b, c);
      return { ctor: l.ctor(c), binds: opened.binds, body: block(body, opened.scope, next) };
    };
    const falling = cases.filter((c) => falls(armOf(first, c.tag), l.open(scope, b, c).scope));
    const sets = setIn(falling.flatMap((c) => armOf(first, c.tag)));
    if (falling.length < 2 || onlyEnds(rest) || (looksInside(first.on, rest) && !sets.includes(first.on)))
      return { t: "match", on: b.bend, arms: cases.map((c) => arm(c, [...armOf(first, c.tag), ...rest], then)) };

    const body = armOf(first, falling[0]!.tag);
    if (looksInside(first.on, body) || falling.some((c) => armOf(first, c.tag) !== body)) {
      const next: Then = { go: "helper", helper: lift("after", b.bend, rest, joined(scope, sets), then) };
      return { t: "match", on: b.bend, arms: cases.map((c) => arm(c, armOf(first, c.tag), next)) };
    }
    const arms = cases.filter((c) => !falling.includes(c)).map((c) => arm(c, armOf(first, c.tag), then));
    const common = block([...body, ...rest], { ...scope, matchable: l.after(scope, b.bend) }, then);
    return arms.length ? { t: "match", on: b.bend, arms, rest: common } : common;
  };

  /** Leave a round of the nearest loop: by the function that goes on with it, or with what follows it. */
  const jump = (s: Jump, scope: Scope): Tail => {
    const { loop: around } = scope;
    if (!around) return l.problem(s.at, `a \`${s.s}\` is outside a loop`, "write it inside the loop it is for");
    return s.s === "continue" ? call(around.next, scope) : block(around.after.stmts, { ...scope, loop: around.outer }, around.after.onward);
  };

  const block = (stmts: readonly Stmt[], scope: Scope, then: Then): Tail => {
    const [first, ...rest] = stmts;
    if (!first) return then.go === "helper" ? call(then.helper, scope) : l.problem(then.at, "a path through this function reaches its end without returning", "return a value on every path");
    const [read] = ownValues(first).flatMap((v) => unnamed(v) ?? []);
    if (read) return named(read, [first, ...rest], scope, then);
    switch (first.s) {
      case "return": return computed(first.value, returns, [first], scope, then, (x) => x());
      case "let":
      case "set": return assigned(first, rest, scope, then);
      case "each":
      case "count": return loop(first, rest, scope, then);
      case "continue":
      case "break": return jump(first, scope);
      case "if": return chosen(first, rest, scope, then);
      case "branch": return branch(stmts, first, rest, scope, then);
    }
  };

  /** The one recursive def of a function read as `calls`, and the call of it for the function itself. */
  const walk = ({ place, cases: known }: Extract<ChildCalls<Case>, { ok: true }>, scope: Scope): Tail => {
    const param = fn.params[place];
    const b = param && scope.vars.get(param.name);
    if (!param || b?.kind !== "plain") return l.problem(fn.at, `${fn.name} has no parameter ${place + 1}`, "call it on a part of one of its parameters");
    const others = fn.params.flatMap((p, i) => {
      const bound = scope.vars.get(p.name);
      return i !== place && bound?.kind === "plain" ? [{ i, k: p.k, name: bound.bend, type: typeOf(p.k) }] : [];
    });
    const same = others.map((p): Expr => ({ t: "var", name: p.name }));
    const answersType = typeOf({ k: "array", item: returns });
    const step = l.fresh("step", scope);
    const [own, out] = [`${name}.walk_${b.bend}`, `${name}.out_${b.bend}`];

    const caseArm = ({ c, stmts, answers }: (typeof known)[number]): Arm => {
      const inCase = l.open(scope, b, c);
      const at: Scope = { ...inCase.scope, matchable: others.map((p) => p.name) };
      const bindOf = (field: string): string => inCase.binds[c.fields.findIndex((f) => f.ts === field)]!;
      const left = l.fresh("left", at, [step]);
      const onStep = (zero: Tail, more: Tail): Tail => ({ t: "match", on: step, arms: [{ ctor: COUNTING.zero, binds: [], body: zero }, { ctor: COUNTING.next, binds: [left], body: more }] });
      if (!answers.length) return { ctor: l.ctor(c), binds: inCase.binds, body: onStep(block(stmts, at, { go: "nowhere", at: fn.at }), NO_ITEMS) };

      // Two answers that ask the same are one list, at one step.
      const asked = [...new Map(answers.filter((a) => a.each).map((a) => [a.key, a])).values()];
      const passed = new Map(answers.map((a) => [a.key, others.map((p) => {
        const v = a.args[p.i]!;
        return unnamed(v) || unopened(v, at, l.declOf) !== undefined ? pathsTo(p.k, fn, name, l, typeOf, helpers).once("pass", p.name, v, at) : l.value(v, p.k, at);
      })]));
      const inOwn = answers.reduce((s, a) => withLocal(s, a.name, l.fresh(a.each ? a.name : `${a.field}_answer`, s), a.each ? { k: "array", item: returns } : returns), at);
      const does = call(lift("of", c.ctor, stmts, inOwn, { go: "nowhere", at: fn.at }), inOwn);

      /** The arms for each step, where the lists in `open` are matched: the names of a list's first item and the rest, or none for an empty list. */
      const steps = (open: ReadonlyMap<string, readonly [string, string] | undefined>): Tail => {
        const listAt = (field: string): Expr => {
          const first = open.get(field);
          return first ? itemBefore({ t: "var", name: first[0] }, { t: "var", name: first[1] }) : NO_ITEMS;
        };
        const partAt = (field: string): Expr => (open.has(field) ? listAt(field) : { t: "var", name: bindOf(field) });
        const answerOf = (a: Answer): Expr => {
          const args = passed.get(a.key)!;
          if (!a.each) return calling(own, partAt(a.field), natural(0), ...args);
          const first = open.get(a.field);
          if (!first) return NO_ITEMS;
          const rest: Expr = { t: "ctor", ctor: l.ctor(c), args: c.fields.map((f): Expr => (f.ts === a.field ? { t: "var", name: first[1] } : partAt(f.ts))) };
          return itemBefore(calling(own, { t: "var", name: first[0] }, natural(0), ...args), calling(own, rest, natural(asked.findIndex((x) => x.key === a.key) + 1), ...same));
        };
        const inPlace = [...open.keys()].map((field) => [bindOf(field), listAt(field)] as const);
        const inAnswers = answers.map((a) => {
          const held = inOwn.vars.get(a.name);
          return [held?.kind === "plain" ? held.bend : a.name, answerOf(a)] as const;
        });
        const lists = asked.map(answerOf);
        const last = lists.at(-1) ?? NO_ITEMS;
        const forLists = lists.slice(0, -1).reduceRight<Tail>((more, list) => ({ t: "match", on: left, arms: [{ ctor: COUNTING.zero, binds: [], body: list }, { ctor: COUNTING.next, binds: [left], body: more }] }), last);
        return onStep({ ...does, args: does.args.map((arg) => [...inPlace, ...inAnswers].reduce<Expr>((x, [bend, to]) => (arg.t === "var" && arg.name === bend ? to : x), arg)) }, forLists);
      };
      // The first item of each list, and the rest of it.
      const items = new Map<string, readonly [string, string]>();
      for (const { field } of asked) {
        const used = [step, left, ...[...items.values()].flat()];
        if (!items.has(field)) items.set(field, [l.fresh("item", at, used), l.fresh("rest", at, used)]);
      }
      const opened = [...items].reduceRight<(open: ReadonlyMap<string, readonly [string, string] | undefined>) => Tail>((inner, [field, names]) => (open) => {
        return { t: "match", on: bindOf(field), arms: [{ ctor: LIST.empty, binds: [], body: inner(new Map(open).set(field, undefined)) }, { ctor: LIST.item, binds: names, body: inner(new Map(open).set(field, names)) }] };
      }, steps);
      return { ctor: l.ctor(c), binds: inCase.binds, body: opened(new Map()) };
    };

    const arms = known.map(caseArm);
    helpers.push(
      { doc: [`${fn.name}, the type of what ${own} returns at each step.`], name: out, params: [{ name: step, type: typeOf(NAT) }], ret: "Type", body: { t: "match", on: step, arms: [{ ctor: COUNTING.zero, binds: [], body: text(ret) }, { ctor: COUNTING.next, binds: ["left"], body: text(answersType) }] } },
      { doc: [`${fn.name}, at step 0 what it returns, and at each step after that its answers for the items of one list in ${b.bend}.`], name: own, params: [{ name: b.bend, type: typeOf(b.k) }, { name: step, type: typeOf(NAT) }, ...others.map((p) => ({ name: p.name, type: p.type }))], ret: `${out}(${step})`, body: { t: "match", on: b.bend, arms } },
    );
    return calling(own, { t: "var", name: b.bend }, natural(0), ...same);
  };

  /** The one recursive def of a function read as `calls`: the function itself, or a def that takes its number first, and the call of that. */
  const countDown = ({ place, less, atZero, above, keepsBefore }: Extract<CountedCalls, { ok: true }>, scope: Scope): Tail => {
    const param = fn.params[place];
    const b = param && scope.vars.get(param.name);
    if (!param || b?.kind !== "plain") return l.problem(fn.at, `${fn.name} has no parameter ${place + 1}`, "call it with one less than one of its parameters");
    const others = fn.params.flatMap((p, i): readonly Carried[] => {
      const bound = scope.vars.get(p.name);
      return i !== place && bound?.kind === "plain" ? [{ from: "host", host: p.name, name: bound.bend, k: p.k, type: typeOf(p.k) }] : [];
    });
    const matchable = keepsBefore ? l.after(scope, b.bend) : others.map((p) => p.name);
    const opened = l.open(scope, b, ONE_MORE);
    const below = opened.binds[0]!;
    const params: readonly Carried[] = others.length ? others : [{ from: "unit", name: l.fresh("unit", opened.scope), type: "Unit" }];
    const next: Carried = { from: "next", name: l.fresh("next", opened.scope, params.map((p) => p.name)), type: functionType(params, ret) };
    const inAbove: Scope = {
      ...withLocal(opened.scope, less, below, NAT), matchable: [below, ...matchable], nexts: [next],
      made: new Map(scope.made).set(less, [param.name]), own: { fn: fn.id, place, next: next.name },
    };
    const zero = block(atZero, { ...scope, matchable }, { go: "nowhere", at: fn.at });
    const body = block(above, inAbove, { go: "nowhere", at: fn.at });
    const arms = (ends: Tail, more: Tail): Tail => ({ t: "match", on: b.bend, arms: [{ ctor: COUNTING.zero, binds: [], body: ends }, { ctor: COUNTING.next, binds: [below], body: more }] });
    const [number, lower]: readonly [Expr, Expr] = [{ t: "var", name: b.bend }, { t: "var", name: below }];
    /** The def that takes the number first, whose body `bodyOf` gives, and the call of it. */
    const down = (bodyOf: (own: string) => Tail): Tail =>
      calling(define("down", b.bend, [{ name: b.bend, type: typeOf(param.k) }, ...params], bodyOf), number, ...call({ name: "", params }, scope).args);

    // No helper takes `next`, so the arm stays in the recursive def, which calls itself by name.
    if (usesOf(body, next.name) === 0) {
      if (keepsBefore) return arms(zero, replaceCalls(body, next.name, (args) => calling(name, ...(others.length ? args : []).toSpliced(place, 0, lower))));
      return down((own) => arms(zero, replaceCalls(body, next.name, (args) => calling(own, lower, ...args))));
    }
    refuseTwice("step", body, inAbove);
    const step = helper("step", b.bend, [{ from: "host", host: less, name: below, k: NAT, type: typeOf(NAT) }, ...others, next], body);
    // The def is passed as a value, and its type is `next`'s only if it uses each parameter at most once.
    const ends = params.some((p) => usesOf(zero, p.name) > 1) ? call(helper("zero", b.bend, others, zero), scope) : zero;
    const stepped = (own: string): Tail => arms(ends, { t: "call", fn: step.name, args: step.params.map((p): Expr => (p.name === next.name ? calling(own, lower) : { t: "var", name: p.name })) });
    return place === 0 && others.length ? stepped(name) : down(stepped);
  };

  return { block, once, pick, when, bind, cases, is, over, series, sort, walk, countDown };
}

/** Lower one function to its def, after the helper defs it needs. `lowererWith` makes the value lowerer its paths share. */
function lowerFunction(fn: HostFn, name: string, decls: ReadonlyMap<string, Decl>, lowererWith: (lifted: LiftedValues) => ValueLowerer, typeOf: (k: K) => string): LoweredDefs {
  const helpers: BendDef[] = [];
  const read: HostFn = { ...fn, body: direct(opened(fn, (k) => casesOfType(k, decls)).body) };
  const pathsOf = (returns: K): Paths => pathsTo(returns, read, name, l, typeOf, helpers);
  const l: ValueLowerer = lowererWith({
    pick: (v, want, scope) => pathsOf(want).pick(v, scope),
    when: (v, want, scope) => pathsOf(want).when(v, scope),
    bind: (v, want, scope) => pathsOf(want).bind(v, scope),
    cases: (v, want, scope) => pathsOf(want).cases(v, scope),
    is: (v, scope) => pathsOf({ k: "bool" }).is(v, scope),
    over: (v, scope) => pathsOf(overKind(v)).over(v, scope),
    series: (v, scope) => pathsOf({ k: "array", item: v.to }).series(v, scope),
    sort: (v, scope) => pathsOf({ k: "array", item: v.k }).sort(v, scope),
  });

  const { scope, params } = l.bindParams(fn.params);
  for (const s of reboundIn(fn.params.map((p) => p.name), fn.body)) l.problem(s.at, `\`${s.name}\` is bound again where it already has a value`, "give each local a name of its own");
  const calls = callsInLoops(read.body).includes(fn.id) ? childCalls(read, (k) => casesOfType(k, decls)) : undefined;
  const counted = !calls?.ok && callsOf(read.body).includes(fn.id) ? countedCalls(read, (k) => casesOfType(k, decls)) : undefined;
  if (calls && !calls.ok && !counted?.ok) return { defs: [], problems: [...l.problems, ...calls.problems] };
  const paths = pathsOf(fn.ret);
  const body = calls?.ok ? paths.walk(calls, scope) : counted?.ok ? paths.countDown(counted, scope) : paths.block(read.body, scope, { go: "nowhere", at: fn.at });
  if (counted && !counted.ok && counted.why !== undefined && !l.problems.length) l.problem(fn.at, `${fn.name} calls itself where Bend can't see that it ends`, `${COUNTED_RULE}: ${counted.why}`);
  return { defs: [...helpers, { doc: fn.doc, name, params: params.map((p) => ({ name: p.name, type: typeOf(p.k) })), ret: typeOf(fn.ret), body }], problems: l.problems };
}

/** `fns` with each after those it calls, else in source order; functions that call each other in a ring are a problem. */
function inCallOrder(fns: readonly HostFn[]): { readonly ordered: readonly HostFn[]; readonly problems: readonly Problem[] } {
  const byId = new Map(fns.map((f) => [f.id, f]));
  const ordered = new Set<HostFn>();
  const problems: Problem[] = [];
  const visit = (fn: HostFn, path: readonly HostFn[]): void => {
    if (ordered.has(fn)) return;
    const at = path.indexOf(fn);
    if (at >= 0) {
      const ring = [...path.slice(at), fn].map((f) => f.name).join(" -> ");
      problems.push({ where: fn.at, problem: `these functions call each other: ${ring}`, fix: "merge them into one function (Bend has no mutual recursion)" });
      return;
    }
    for (const id of callsOf(fn.body)) {
      const callee = byId.get(id);
      if (callee && callee !== fn) visit(callee, [...path, fn]);
    }
    ordered.add(fn);
  };
  for (const fn of fns) visit(fn, []);
  return { ordered: [...ordered], problems };
}

/** Defs, and what was refused on the way to them. */
type LoweredDefs = { readonly defs: readonly BendDef[]; readonly problems: readonly Problem[] };

/** Lowers a function to defs of the translated module under a def name. The module's functions have `sigs`, and are named there without an alias. */
const moduleLowerer = (sigs: ReadonlyMap<string, Signature>, decls: ReadonlyMap<string, Decl>, defName: DefName): ((fn: HostFn, name: string) => LoweredDefs) => {
  const names: Names = { types: `${TRANSLATION_ALIASES.types}.`, fn: defName };
  const taken = new Set([...sigs.keys()].flatMap((id) => defName(id) ?? []));
  return (fn, name) => lowerFunction(fn, name, decls, (lifted) => valueLowerer(decls, names, sigs, taken, lifted), (k) => bendTypeOf(k, decls, names.types));
};

/**
 * Lower host functions to Bend defs over the types in `decls`, each after the defs it calls. A
 * function with a problem is left out and its problems are returned; the others still lower.
 */
export function lowerFunctions(fns: readonly HostFn[], decls: ReadonlyMap<string, Decl>, defName: DefName): LoweredDefs {
  const lower = moduleLowerer(new Map(fns.map((f) => [f.id, { params: f.params.map((p) => p.k), ret: f.ret }])), decls, defName);
  const { ordered, problems: rings } = inCallOrder(fns);
  const defs: BendDef[] = [];
  const problems: Problem[] = [...rings];
  for (const fn of ordered) {
    const name = defName(fn.id);
    // A keyword is no name either, so no function is named `law`, which starts the names of the laws' defs.
    if (!name || !isBendName(name)) {
      problems.push({ where: fn.at, problem: `${fn.name} has no Bend name`, fix: "rename the function to a plain name (letters, digits and _) that isn't a Bend keyword" });
      continue;
    }
    const lowered = lower(fn, name);
    if (lowered.problems.length) problems.push(...lowered.problems);
    else defs.push(...lowered.defs);
  }
  return { defs, problems };
}

/**
 * Lower host laws to Bend laws, over the functions with `sigs`. `defs` are those the laws call, to
 * write in the translated module after its functions. A law with a problem is left out, with its
 * defs, and its problems are returned.
 */
export function lowerLaws(laws: readonly HostLaw[], sigs: ReadonlyMap<string, Signature>, decls: ReadonlyMap<string, Decl>, defName: DefName): LoweredDefs & { readonly laws: readonly BendLaw[] } {
  const inModule = (name: string): string => `${TRANSLATION_ALIASES.module}.${name}`;
  const names: Names = { types: `${TRANSLATION_ALIASES.types}.`, fn: (id) => { const n = defName(id); return n && inModule(n); } };
  const lower = moduleLowerer(sigs, decls, defName);
  const out: BendLaw[] = [];
  const defs: BendDef[] = [];
  const problems: Problem[] = [];
  for (const law of laws) {
    const l = valueLowerer(decls, names, sigs, new Set([law.name, ...hypothesesOf(law.given)]), undefined);
    const { scope, params } = l.bindParams(law.params);
    const own: BendDef[] = [];
    /** `v`, a side or condition of the law: a call of its own def `law.<law>.<place>` when it needs one. */
    const side = (v: Value, k: K, place: string, what: string): Expr => {
      if (!needsDef(v)) return l.value(v, k, scope);
      const name = `law.${law.name}.${place}`;
      const lowered = lower({ id: name, name, doc: [`${what} of the law ${law.name}.`], params: law.params, ret: k, body: [{ s: "return", value: v, at: law.at }], at: law.at }, name);
      own.push(...lowered.defs);
      l.problems.push(...lowered.problems);
      return { t: "call", fn: inModule(name), args: params.map((p) => ({ t: "var", name: p.name })) };
    };
    const given = law.given.map((when, i) => side(when, { k: "bool" }, `given${i + 1}`, `Condition ${i + 1}`));
    const lhs = side(law.lhs, law.k, "left", "The left side");
    const rhs = side(law.rhs, law.k, "right", "The right side");
    if (!isBendName(law.name)) l.problems.push({ where: law.at, problem: `law name ${law.name} isn't a plain Bend name`, fix: "name the law with lowercase letters, digits and _" });
    if (l.problems.length) {
      problems.push(...l.problems);
      continue;
    }
    defs.push(...own);
    out.push({ doc: law.doc, name: law.name, params: params.map((p) => ({ name: p.name, type: bendTypeOf(p.k, decls, names.types) })), given, lhs, rhs, type: bendTypeOf(law.k, decls, names.types) });
  }
  return { laws: out, defs, problems };
}
