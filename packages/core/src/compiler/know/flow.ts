/**
 * Which cases each value can be: sparse conditional constant propagation (Wegman and Zadeck), on cases in place of constants.
 *
 * It keeps two things apart. What a **name** can be is one set for the whole function, as a name never changes: all that is ever bound to it, joined. What a **path**
 * shows of a value goes down with that path, as {@link Facts}. A value on a path can be what both allow.
 *
 * It starts from nothing: no term is reached, and no name has a value. A term adds to that only once a path gets to it, with what is known by then, and is looked at again
 * when a name it reads can be more, or when less is known where it starts. Nothing is ever taken back, so it ends, and at the end all holds together: every path that can be taken was
 * followed, with every value that can come along it. So a case that isn't in the result comes on no run, and a term that wasn't reached runs on none.
 *
 * The first term waiting in the order they run is always next. So all that jumps to a block is done before the block, and an inner loop settles before the code after it is looked at. A round of an
 * outer loop looks only at the terms that read what it changed.
 *
 * @module
 */
import { innerOf } from "../../host-ir.ts";
import { BOOL, type K } from "../../ir.ts";
import { type Binder, boundByExp, boundByRounds, eachInside, type Exp, type Label, type Name, type Term } from "../block.ts";
import { eachBodyOf } from "../places.ts";
import type { Code } from "./code.ts";
import { areSame, both, either, type Facts, insideKey, isCase, type Key } from "./facts.ts";
import { toldIn } from "./tests.ts";

/** What a value can be: any value of its type, or one of some cases, each with what it can hold there. Only what is inside an optional or an `either` is followed further. */
export type Can = "any" | ReadonlyMap<string, Can>;

/** What can be told once nothing more is found. */
export type Flow = {
  /** What is known where `t` starts; undefined where no path gets there. */
  readonly factsAt: (t: Term) => Facts | undefined;
  /** What `name` can be, on any path; undefined where no path binds it. */
  readonly held: (name: Name) => Can | undefined;
  /** What `e`, a value of type `type`, can be where `facts` hold; undefined where it has no value there. */
  readonly known: (e: Exp, type: K, facts: Facts) => Can | undefined;
};

/** A term that a path starts at, and what is known there. */
export type Start = { readonly at: Term; readonly facts: Facts };

/** The tags `can` leaves, of those in `all`. */
export const tagsIn = (can: Can, all: readonly { readonly tag: string }[]): readonly string[] => all.map((c) => c.tag).filter((tag) => can === "any" || can.has(tag));

/** What can be where `a` or `b` can: `a` itself where that is all of it. */
const joined = (a: Can | undefined, b: Can): Can => {
  if (a === undefined || a === "any") return a ?? b;
  if (b === "any") return b;
  let all: Map<string, Can> | undefined;
  for (const [tag, inner] of b) {
    const before = a.get(tag);
    const after = joined(before, inner);
    if (after !== before) (all ??= new Map(a)).set(tag, after);
  }
  return all ?? a;
};

const only = (tag: string, inner: Can = "any"): Can => new Map([[tag, inner]]);

/** What `args` of the bool operation `op` leave it: the table of `op`, for each value that they can have. Undefined for any other operation. */
const connected = (op: string, args: readonly Can[]): Can | undefined => {
  const [a, b] = args;
  const can = (x: Can | undefined, tag: string): boolean => x !== undefined && (x === "any" || x.has(tag));
  const boolOf = (isTrue: boolean, isFalse: boolean): Can => new Map([...(isTrue ? [["true", "any"] as const] : []), ...(isFalse ? [["false", "any"] as const] : [])]);
  switch (op) {
    case "bool.not": return boolOf(can(a, "false"), can(a, "true"));
    case "bool.and": return boolOf(can(a, "true") && can(b, "true"), can(a, "false") || can(b, "false"));
    case "bool.or": return boolOf(can(a, "true") || can(b, "true"), can(a, "false") && can(b, "false"));
    default: return undefined;
  }
};

/** The bodies in `terms` whose returns are asked about, which are those of a `do`, by each `return` in one. */
const returnsIn = (terms: readonly Term[]): ReadonlyMap<Term, { readonly body: Term; readonly type: K }> => {
  const by = new Map<Term, { readonly body: Term; readonly type: K }>();
  for (const t of terms) eachBodyOf(t, (body, of) => {
    if (of.e !== "do") return;
    const to = { body, type: of.type };
    const term = (x: Term): void => {
      if (x.t === "return") by.set(x, to);
      else eachInside(x, { exp: () => undefined, term });
    };
    term(body);
  });
  return by;
};

/** Follow `code` from each of `starts`, which see `params`, of which nothing but the type is known. */
export const flowOf = (code: Code, starts: readonly Start[], params: readonly Name[]): Flow => {
  const { terms, at, keyOf, casesOf } = code;
  const toldBy = toldIn(code);
  const returnsTo = returnsIn(terms);
  const facts = new Map<Term, Facts>();
  /** What each name can be, and what the body of each `do` can return. */
  const held = new Map<Name | Term, Can>(params.map((name) => [name, "any"]));
  const readers = new Map<Name | Term, Set<number>>();
  const targets = new Map<Label, Extract<Term, { t: "block" | "loop" }>>();
  const isWaiting: boolean[] = [];
  /** Where in `terms` it is: no term before `next` is waiting. */
  let next = 0;
  let here = 0;

  const wait = (place: number): void => {
    isWaiting[place] = true;
    next = Math.min(next, place);
  };

  /** A path gets to `t` where `known` holds. */
  const enter = (t: Term, known: Facts): void => {
    const before = facts.get(t);
    if (before && areSame(before, known)) return;
    facts.set(t, known);
    wait(at.get(t) ?? 0);
  };

  const grow = (of: Name | Term, can: Can): void => {
    const before = held.get(of);
    const after = joined(before, can);
    if (after === before) return;
    held.set(of, after);
    for (const place of readers.get(of) ?? []) wait(place);
  };

  const read = (of: Name | Term): Can | undefined => {
    const by = readers.get(of) ?? new Set();
    readers.set(of, by.add(here));
    return held.get(of);
  };

  /** What `can`, for the value of `key`, leaves on a path where `on` holds: a run on that path has a value that both allow. */
  const narrowed = (can: Can, key: Key, type: K, on: Facts): Can | undefined => {
    const cases = casesOf(type);
    if (cases.length === 0) return can;
    const shown = on.cases.get(key);
    let isAll = can === "any";
    const left = new Map<string, Can>();
    for (const { tag, holds } of cases) {
      const inside = can === "any" ? can : can.get(tag);
      const inner = inside && (!shown || shown.includes(tag)) ? (holds ? narrowed(inside, insideKey(key, tag), holds, on) : inside) : undefined;
      if (inner) left.set(tag, inner);
      isAll &&= inner === "any";
    }
    return isAll ? "any" : left.size > 0 ? left : undefined;
  };

  /** What each of `values` can be; undefined where one has no value yet. */
  const all = (values: readonly Exp[], of: (value: Exp) => Can | undefined): readonly Can[] | undefined => {
    // Each is looked at, also after one with no value, so that the bodies in all of them are entered.
    const cans = values.map(of).filter((can) => can !== undefined);
    return cans.length === values.length ? cans : undefined;
  };

  /** What `e` can be by how it is computed; undefined while it has no value yet. Every body in it is entered on the way. */
  const computed = (e: Exp, on: Facts): Can | undefined => {
    if (e.e === "name") return read(e.name);
    if (e.e === "lit") return typeof e.value === "boolean" ? only(String(e.value)) : "any";
    if (e.e === "none") return only("none");
    if (e.e === "some") {
      const inner = known(e.value, innerOf(e.type), on);
      return inner && only("some", inner);
    }
    if (e.e === "do") {
      enter(e.body, on);
      return read(e.body);
    }
    if (e.e === "op" && e.op.startsWith("bool.")) {
      const args = all(e.args, (arg) => known(arg, BOOL, on));
      return args && (connected(e.op, args) ?? "any");
    }
    if (e.e === "make" && e.tag !== undefined) {
      const holds = casesOf(e.type).find((c) => c.tag === e.tag)?.holds;
      const fields = all([...e.fields.values()], (value) => (holds ? known(value, holds, on) : computed(value, on)));
      return fields && only(e.tag, holds ? fields[0] : "any");
    }
    // Nothing is followed into a list, a map, a call or a field, so what comes out of one can be anything of its type.
    for (const { name } of boundByExp(e)) grow(name, "any");
    let isKnown = true;
    eachInside(e, { exp: (part) => { isKnown = computed(part, on) !== undefined && isKnown; }, term: (body) => enter(body, on) });
    return isKnown ? "any" : undefined;
  };

  const known: Flow["known"] = (e, type, on) => {
    const can = computed(e, on);
    return can && narrowed(can, keyOf(e), type, on);
  };

  /** The arms of `t` that the value matched can go to, each with what its tag shows. */
  const matched = (t: Extract<Term, { t: "match" }>, on: Facts): void => {
    const can = known(t.on, t.type, on);
    if (!can) return;
    const told = t.type.k === "bool" ? toldBy(t.on) : undefined;
    const cases = casesOf(t.type);
    for (const { tag, as, body } of t.arms) {
      // An arm of a case the value can't be is never taken.
      const inner = can === "any" ? can : can.get(tag);
      const shown = told && (tag === "true" || tag === "false") ? told[tag] : isCase(keyOf(t.on), tag);
      // Nor is one that would need two facts to hold that no value meets.
      const inArm = inner && shown && both(on, shown);
      if (!inArm) continue;
      if (as) grow(as.name, cases.some((c) => c.tag === tag && c.holds) ? inner : only(tag));
      enter(body, inArm);
    }
  };

  /** Bind each of `binders` to its one of `values`. Whether each has a value: where one has none, no path goes on from here. */
  const given = (binders: readonly Binder[], values: readonly Exp[], on: Facts): boolean => {
    const cans = binders.map(({ type }, i) => {
      const value = values[i];
      return value && known(value, type, on);
    });
    if (cans.includes(undefined)) return false;
    for (const [i, { name }] of binders.entries()) grow(name, cans[i] ?? "any");
    return true;
  };

  const jumped = (t: Extract<Term, { t: "jump" }>, on: Facts): void => {
    const target = targets.get(t.to);
    if (!target || !given(target.params, t.args, on) || target.t === "loop") return;
    // The names a block sees are the same on every path to it, so what every jump to it knows of them holds in it. A loop's round starts with what was known before the loop.
    const before = facts.get(target.body);
    enter(target.body, before ? (either(before, on) ?? on) : on);
  };

  const looped = (t: Extract<Term, { t: "loop" }>, on: Facts): void => {
    targets.set(t.label, t);
    const goesThrough = t.rounds.by === "items" ? [computed(t.rounds.list, on)] : [computed(t.rounds.from, on), computed(t.rounds.to, on)];
    if (!given(t.params, t.init, on) || goesThrough.includes(undefined)) return;
    for (const { name } of boundByRounds(t.rounds)) grow(name, "any");
    // Both are taken from the start: nothing says how many rounds there are. What a round changes is in `params`, and all else that is known stays as it was.
    enter(t.body, on);
    enter(t.done, on);
  };

  const visit = (t: Term, on: Facts): void => {
    switch (t.t) {
      case "return": {
        const to = returnsTo.get(t);
        const can = to ? known(t.value, to.type, on) : computed(t.value, on);
        if (to && can) grow(to.body, can);
        return;
      }
      case "let": {
        const can = known(t.value, t.binder.type, on);
        if (!can) return;
        grow(t.binder.name, can);
        enter(t.body, on);
        return;
      }
      case "match": matched(t, on); return;
      case "block":
        targets.set(t.label, t);
        enter(t.start, on);
        return;
      case "loop": looped(t, on); return;
      case "jump": jumped(t, on); return;
      case "stop": return;
    }
  };

  for (const { at: t, facts: on } of starts) enter(t, on);
  while (next < terms.length) {
    here = next++;
    const t = terms[here];
    const on = t && facts.get(t);
    if (!isWaiting[here] || !on) continue;
    isWaiting[here] = false;
    visit(t, on);
  }
  return { factsAt: (t) => facts.get(t), held: (name) => held.get(name), known };
};
