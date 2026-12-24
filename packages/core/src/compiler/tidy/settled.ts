/**
 * What in some code is settled before it runs: the names that only stand for another value, the parameters that always hold one, the one arm a `match` goes to, and the jumps that are left.
 *
 * Each term is looked at once, and again when something that it reads is settled. Something is settled once and stays so, which bounds the work.
 *
 * @module
 */
import { type Arm, type Binder, boundByExp, boundByRounds, eachInside, type Exp, freeIn, type Label, type Name, type Term } from "../block.ts";
import { eachBodyOf, eachValueOf, partOf, type Placed } from "../places.ts";

type TermOf<T extends Term["t"]> = Extract<Term, { t: T }>;

export type Settled = {
  /** `e` itself, or for a name that only stands for another name or for a literal, that. A `do` that only returns a value is that value. */
  readonly standsFor: (e: Exp) => Exp;
  /** Whether `name` only stands for another name or a literal, so that nothing reads it. */
  readonly isOther: (name: Name) => boolean;
  /** The one value of a parameter, or of the name an arm binds, where it always has the same. It can be computed wherever the name is bound. */
  readonly fixed: ReadonlyMap<Name, Exp>;
  /** The one arm that a `match` goes to. */
  readonly chosen: ReadonlyMap<Term, Arm>;
  /** The `block` or `loop` that a jump goes to. */
  readonly target: (jump: TermOf<"jump">) => TermOf<"block" | "loop"> | undefined;
  /** How many jumps go to `label`, but for those in code that never runs. */
  readonly jumpsTo: (label: Label) => number;
};

/** A name bound in an arm: the value matched, which is of case `tag`. The name is that value itself, or with `isInside` what is in it. */
type Opened = { readonly on: Exp; readonly tag: string; readonly isInside: boolean };

/** Whether `as`, which an arm of `t` binds, is what is inside the value matched, and not that value. */
const isInside = (t: TermOf<"match">, as: Binder): boolean => !(t.type.k === "ref" && as.type.k === "ref" && t.type.name === as.type.name);

/** What is settled in `placed`, which sees `params`. */
export const settledIn = ({ terms, at }: Placed, params: readonly Binder[]): Settled => {
  const binders = new Map<Name, Binder>(params.map((p) => [p.name, p]));
  /** The place each name is bound at. The parameters come before all of it. */
  const boundAt = new Map<Name, number>(params.map((p) => [p.name, -1]));
  const values = new Map<Name, Exp>();
  const opened = new Map<Name, Opened>();
  const targets = new Map<Label, TermOf<"block" | "loop">>();
  const jumps = new Map<Label, Set<TermOf<"jump">>>();
  const readers = new Map<Name, Set<Term>>();
  /** The term that computes the value each term is in the body of. */
  const holders = new Map<Term, Term>();

  const stands = new Map<Name, Exp>();
  const fixed = new Map<Name, Exp>();
  const chosen = new Map<Term, Arm>();
  const gone = new Set<Term>();
  const waiting = new Set<Term>();

  const bind = (place: number, bound: readonly Binder[]): void => {
    for (const binder of bound) {
      binders.set(binder.name, binder);
      boundAt.set(binder.name, place);
    }
  };

  const held = (body: Term, holder: Term): void => {
    holders.set(body, holder);
    eachInside(body, { exp: () => undefined, term: (t) => held(t, holder) });
  };

  const index = (t: Term, place: number): void => {
    eachValueOf(t, (e) => {
      bind(place, boundByExp(e));
      if (e.e === "name") readers.set(e.name, (readers.get(e.name) ?? new Set<Term>()).add(t));
    });
    eachBodyOf(t, (body) => held(body, t));
    if (t.t === "let") {
      bind(place, [t.binder]);
      values.set(t.binder.name, t.value);
    } else if (t.t === "match") {
      for (const { tag, as } of t.arms) {
        if (!as) continue;
        bind(place, [as]);
        opened.set(as.name, { on: t.on, tag, isInside: isInside(t, as) });
      }
    } else if (t.t === "block" || t.t === "loop") {
      bind(place, [...t.params, ...(t.t === "loop" ? boundByRounds(t.rounds) : [])]);
      targets.set(t.label, t);
    } else if (t.t === "jump") jumps.set(t.to, (jumps.get(t.to) ?? new Set<TermOf<"jump">>()).add(t));
  };

  const jumpsTo = (label: Label): number => jumps.get(label)?.size ?? 0;

  /** What `body` returns, where that can be read outside the term that binds `names`. */
  const without = (names: readonly Name[], body: Term): Exp | undefined => {
    const value = returned(body);
    if (!value || names.length === 0) return value;
    const read = freeIn(value);
    return names.some((name) => read.has(name)) ? undefined : value;
  };

  /** The value that `t` returns, where it does nothing else that is left once this is tidy; undefined for any other term. */
  const returned = (t: Term): Exp | undefined => {
    switch (t.t) {
      case "return": return standsFor(t.value);
      case "let": return without([t.binder.name], t.body);
      case "match": {
        const arm = chosen.get(t);
        return arm && without(arm.as ? [arm.as.name] : [], arm.body);
      }
      case "block": return jumpsTo(t.label) < 2 ? returned(t.start) : undefined;
      case "jump": {
        const to = targets.get(t.to);
        return to?.t === "block" && jumpsTo(t.to) === 1 ? without(to.params.map((p) => p.name), to.body) : undefined;
      }
      case "loop":
      case "stop": return undefined;
    }
  };

  const standsFor = (e: Exp): Exp => {
    if (e.e === "name") {
      const to = stands.get(e.name);
      return to ? standsFor(to) : e;
    }
    return e.e === "do" ? (returned(e.body) ?? e) : e;
  };

  /** Look at `t` again, and at the term whose value it is part of. A jump is looked at with the others to its label. */
  const again = (t: Term): void => {
    const own = t.t === "jump" ? targets.get(t.to) : t;
    if (own) waiting.add(own);
    const holder = holders.get(t);
    if (holder) again(holder);
  };

  /** `binder` holds `value`. A name or a literal is read in its place, but not where `binder` says more of its case: a field may be read by that. */
  const copied = (binder: Binder, value: Exp): void => {
    const to = standsFor(value);
    if (stands.has(binder.name) || (to.e !== "name" && to.e !== "lit")) return;
    const { cases } = binder;
    if (to.e === "name" && cases && !binders.get(to.name)?.cases?.every((tag) => cases.includes(tag))) return;
    stands.set(binder.name, to);
    for (const t of readers.get(binder.name) ?? []) again(t);
  };

  const fix = (binder: Binder, value: Exp): void => {
    if (!fixed.has(binder.name)) fixed.set(binder.name, value);
    copied(binder, value);
  };

  /** No path comes to `t` any more, so no jump in it counts. */
  const remove = (t: Term): void => {
    if (gone.has(t)) return;
    gone.add(t);
    if (t.t === "jump" && jumps.get(t.to)?.delete(t)) again(t);
    eachInside(t, { exp: () => undefined, term: remove });
  };

  /** `e`, or for a name that an arm binds for the value matched, that value as it was before. */
  const beforeOpened = (written: Exp): Exp => {
    const e = standsFor(written);
    const from = e.e === "name" ? opened.get(e.name) : undefined;
    return from && !from.isInside ? beforeOpened(from.on) : e;
  };

  /** One text for two values without a body that are the same: made the same way from the same values. An optional made again from what was in it is still that optional. Undefined for a value with a body. */
  const textOf = (written: Exp): string | undefined => {
    const e = beforeOpened(written);
    if (e.e === "name") return `name ${JSON.stringify(e.name)}`;
    const inner = e.e === "some" ? standsFor(e.value) : undefined;
    const from = inner?.e === "name" ? opened.get(inner.name) : undefined;
    if (from?.isInside && from.tag === "some") return textOf(from.on);
    const parts: (string | undefined)[] = [];
    eachInside(e, { exp: (part) => { parts.push(textOf(part)); }, term: () => { parts.push(undefined); } });
    return parts.includes(undefined) ? undefined : `${e.e} ${partOf(e)}(${parts.join(", ")})`;
  };

  /** Whether each name `e` reads is bound outside the term at `place`, so that it can be read there. */
  const isOutside = (e: Exp, place: number): boolean => [...freeIn(e)].every((name) => {
    const to = stands.get(name);
    return to ? isOutside(to, place) : (boundAt.get(name) ?? place) < place;
  });

  /** The parameters of `t` that are the same on every jump to it. */
  const settleBlock = (t: TermOf<"block">, place: number): void => {
    const all = [...(jumps.get(t.label) ?? [])];
    const [first, another] = all;
    if (!first) {
      remove(t.body);
      return;
    }
    for (const [i, p] of t.params.entries()) {
      const args = all.flatMap((jump) => jump.args[i] ?? []);
      const [arg] = args;
      if (!arg) continue;
      if (!another) {
        // The body goes where the one jump to it is, so there it can read all that the jump can.
        fix(p, arg);
        continue;
      }
      const text = textOf(arg);
      if (text === undefined || !args.every((x) => textOf(x) === text)) continue;
      const seen = args.flatMap((x) => [x, beforeOpened(x)]).find((x) => isOutside(x, place));
      if (seen) fix(p, seen);
    }
  };

  /** The parameters of `t` that every round passes on as they are: each is what it starts as. */
  const settleLoop = (t: TermOf<"loop">): void => {
    const all = [...(jumps.get(t.label) ?? [])];
    for (const [i, p] of t.params.entries()) {
      const init = t.init[i];
      if (!init || fixed.has(p.name)) continue;
      const own = textOf({ e: "name", name: p.name, at: t.at });
      const start = textOf(init);
      const isPassedOn = all.every((jump) => {
        const arg = jump.args[i];
        const text = arg && textOf(arg);
        return text !== undefined && (text === own || text === start);
      });
      if (isPassedOn) fix(p, init);
    }
  };

  /** The case of `on`, which `t` matches; undefined where it can be one of several. */
  const caseOf = (t: TermOf<"match">, on: Exp): string | undefined => {
    if (on.e === "lit") return String(on.value);
    if (on.e === "none" || on.e === "some") return on.e;
    if (on.e === "make") return on.tag;
    const [tag, another] = (on.e === "name" ? binders.get(on.name)?.cases : undefined) ?? [];
    if (tag !== undefined && another === undefined) return tag;
    // The other arms are dead, by what the data flow showed.
    return t.arms.length === 1 ? t.arms[0]?.tag : undefined;
  };

  /** Gives `as`, the name that the chosen arm of `t` has for `on`, its value where that is at hand. Where it isn't, the `match` stays, to open it. */
  const open = (t: TermOf<"match">, as: Binder, on: Exp): void => {
    if (!isInside(t, as)) {
      if (on.e === "make") fix(as, on);
      else copied(as, on);
      return;
    }
    const made = on.e === "name" ? values.get(on.name) : on;
    const inner = made?.e === "some" ? made.value : made?.e === "make" ? made.fields.get("value") : undefined;
    if (!inner) return;
    // What a name holds was computed for it. Computing it again is only for what costs nothing.
    if (on.e === "name") copied(as, inner);
    else fix(as, inner);
  };

  const settleMatch = (t: TermOf<"match">): void => {
    const on = standsFor(t.on);
    const tag = caseOf(t, on);
    const arm = chosen.get(t) ?? t.arms.find((x) => x.tag === tag);
    if (!arm) return;
    if (!chosen.has(t)) {
      chosen.set(t, arm);
      for (const other of t.arms) if (other !== arm) remove(other.body);
      const holder = holders.get(t);
      if (holder) again(holder);
    }
    if (arm.as) open(t, arm.as, on);
  };

  for (const [place, t] of terms.entries()) index(t, place);
  for (const t of terms) if (t.t !== "jump" && t.t !== "return" && t.t !== "stop") waiting.add(t);
  // What is added while this goes on comes after the rest.
  for (const t of waiting) {
    waiting.delete(t);
    if (gone.has(t)) continue;
    if (t.t === "let") copied(t.binder, t.value);
    if (t.t === "match") settleMatch(t);
    if (t.t === "block") settleBlock(t, at.get(t) ?? 0);
    if (t.t === "loop") settleLoop(t);
  }
  return { standsFor, isOther: (name) => stands.has(name), fixed, chosen, target: (jump) => targets.get(jump.to), jumpsTo };
};
