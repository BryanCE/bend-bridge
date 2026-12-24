/**
 * A function that calls itself inside a loop, on the items of a list one of its parameters holds: a rule on the rules inside it, a comment on its replies. Bend has no mutual
 * recursion, so the loop's def and the function can't call each other. Such a function is read here as one that is given the answers for the parts it asks about, and calls itself
 * nowhere: each call is a name, and says which part that is the answer for. walk.ts computes those answers.
 *
 * @module
 */
import type { Case } from "../../cases.ts";
import type { Where } from "../../host-ir.ts";
import type { Field, K, Problem } from "../../ir.ts";
import { type Binder, type BlockFn, eachInside, type Exp, freeIn, insideExp, insideTerm, type Name, sourceOf, type Term } from "../block.ts";
import type { Types } from "../pass.ts";
import { casesIn } from "../type-of.ts";
import type { Beside } from "./context.ts";
import { copyOf, type Fresh, type Known, reads } from "./copies.ts";
import { callsIn } from "./counted.ts";
import { share } from "./share.ts";

/** An answer: what the function gives for `field` of the parameter, or with `each` for every item of the list that is, in a list. `args` are what it is called with, in order; the one for the parameter itself has no use. Two that ask the same have one `key`. */
export type Answer = { readonly binder: Binder; readonly field: string; readonly each: boolean; readonly args: readonly Exp[]; readonly key: string };

/** What the function does where its parameter is case `c`. */
export type ChildCase = { readonly c: Case; readonly body: Term; readonly answers: readonly Answer[] };

/** The function by the case of parameter number `place`, with the answers each loop goes through beside its items; or why Bend can't be shown that it ends. */
export type ChildCalls =
  | { readonly ok: true; readonly place: number; readonly cases: readonly ChildCase[]; readonly beside: ReadonlyMap<Name, readonly Beside[]> }
  | { readonly ok: false; readonly problem: Problem };

/** Why a call can't be read as an answer. */
type Refused = { readonly why: "not a part" | "changes"; readonly problem: Problem };

const notAPart = ({ name }: BlockFn, where: Where): Refused => ({
  why: "not a part",
  problem: {
    where, problem: `${name} calls itself on a value that isn't a part of the one it was given, so Bend can't see that it ends`,
    fix: "call it on a field of the parameter it branches on, or on an item of a list that parameter holds",
  },
});

/** Sorting moves the items, so a list of answers beside them would no longer be in their order. */
const comparesByItself = ({ name }: BlockFn, where: Where): Refused => ({
  why: "changes",
  problem: {
    where, problem: `${name} calls itself to compare the items of a list it sorts, and Bend needs those answers before it sorts`,
    fix: "make a list of the items with what the call returns for each first, by a `map`, and sort that list",
  },
});

/** What two calls that ask the same have in common, as text. */
const keyOf = (field: string, each: boolean, args: readonly Exp[]): string =>
  JSON.stringify([field, each, args], (name, x: unknown) => (name === "at" ? undefined : x instanceof Map ? [...x] : x));

/** A loop over list `field` of the parameter, and the answers its body reads so far, by key. */
type Round = { readonly field: string; readonly answers: Map<string, Beside> };

/** `body` with `to` in place of the name `from`. */
const renamed = (body: Term, from: Name, to: Name): Term => {
  const exp = (e: Exp): Exp => (e.e === "name" ? (e.name === from ? { ...e, name: to } : e) : insideExp(e, { exp, term }));
  const term = (t: Term): Term => insideTerm(t, { exp, term });
  return term(body);
};

/** `fn` where `on`, its parameter number `place`, is case `c`. The answers that loops go through beside their items go in `beside`. */
const inCase = (fn: BlockFn, place: number, on: Binder, c: Case, fresh: Fresh, beside: Map<Name, readonly Beside[]>): ChildCase & { readonly refused: readonly Refused[] } => {
  const answers: Answer[] = [];
  const refused: Refused[] = [];
  const given = new Set(fn.params.map((p) => p.name));
  const listType: K = { k: "array", item: fn.ret };
  /** Names that only stand for the parameter or a part of it, and the value of each local, by the function's parameters where it can be. */
  const stands = new Map<Name, Exp>();
  const lets = new Map<Name, Exp>();
  const rounds = new Map<Name, Round>();
  const compared = new Set<Name>();

  const resolvedIn = (t: Term): Term => insideTerm(t, { exp: resolved, term: resolvedIn });
  const resolved = (e: Exp): Exp => (e.e === "name" ? (stands.get(e.name) ?? lets.get(e.name) ?? e) : insideExp(e, { exp: resolved, term: resolvedIn }));
  const isOn = (e: Exp): boolean => e.e === "name" && e.name === on.name;
  /** The field of the parameter `e` is, where that has the type `is` accepts. */
  const fieldOf = (e: Exp, is: (k: K) => boolean): Field | undefined => (e.e === "field" && isOn(e.of) ? c.fields.find((f) => f.ts === e.field && is(f.type)) : undefined);
  const isOwn = (k: K): boolean => k.k === "ref" && on.type.k === "ref" && k.name === on.type.name;

  /** Whether `x` reads the parameter other than by a field. */
  const readsWhole = (x: Exp | Term): boolean => {
    if ("e" in x && isOn(x)) return true;
    if ("e" in x && x.e === "field" && isOn(x.of)) return false;
    let found = false;
    const see = (inside: Exp | Term): void => { found ||= readsWhole(inside); };
    eachInside(x, { exp: see, term: see });
    return found;
  };
  /** Whether `e` can be computed from the parameters before the function's own code runs. */
  const isGiven = (e: Exp): boolean => callsIn(e, fn.id).length === 0 && !readsWhole(e) && [...freeIn(e)].every((name) => given.has(name));

  /** The name for what `call` returns; `call` itself where it is refused. */
  const answer = (call: Extract<Exp, { e: "call" }>): Exp => {
    const args = call.args.map(resolved);
    const part = args[place];
    // The checker reports a wrong number of arguments.
    if (!part || args.length !== fn.params.length) return call;
    const round = part.e === "name" ? rounds.get(part.name) : undefined;
    const field = round?.field ?? fieldOf(part, isOwn)?.ts;
    if (field === undefined) {
      refused.push(part.e === "name" && compared.has(part.name) ? comparesByItself(fn, call.at) : notAPart(fn, call.at));
      return call;
    }
    if (!args.every((arg, i) => i === place || isGiven(arg))) {
      refused.push({
        why: "changes",
        problem: {
          where: call.at, problem: `${fn.name} calls itself with an argument that isn't computed from its own parameters alone`,
          fix: "pass it only its parameters and what is computed from them, and combine what it returns in the loop: `total += f(child)`, not `total = f(child, total)`",
        },
      });
      return call;
    }
    const asked = args.map((arg, i): Exp => (i === place ? { e: "name", name: on.name, at: call.at } : arg));
    const key = keyOf(field, round !== undefined, asked);
    const read = (name: Name): Exp => ({ e: "name", name, at: call.at });
    const before = round?.answers.get(key);
    if (before) return read(before.answer.name);
    if (!round || part.e !== "name") {
      const binder: Binder = { name: fresh(`${field}_answer`), type: fn.ret };
      answers.push({ binder, field, each: false, args: asked, key });
      return read(binder.name);
    }
    const list: Binder = { name: fresh(`${sourceOf(part.name)}_answers`), type: listType };
    const own: Beside = { list: list.name, answer: { name: fresh("answer"), type: fn.ret } };
    answers.push({ binder: list, field, each: true, args: asked, key });
    round.answers.set(key, own);
    return read(own.answer.name);
  };

  /**
   * The loop over `list` that names its item `item` and does `body`, where its items are parts of the parameter. One that only reads one answer for its item is over the answers;
   * `keeps` says it gives its items back, so it can't be.
   */
  const looped = (list: Exp, item: Binder, body: Term, keeps: boolean): { readonly list: Exp; readonly item: Binder; readonly body: Term } => {
    const field = fieldOf(resolved(list), (k) => k.k === "array" && isOwn(k.item))?.ts;
    const round: Round | undefined = field === undefined ? undefined : { field, answers: new Map() };
    if (round) rounds.set(item.name, round);
    const [source, inside] = [exp(list), term(body)];
    const all = [...(round?.answers.values() ?? [])];
    const [only, ...others] = all;
    if (only && !others.length && !keeps && !reads(inside, item.name)) return { list: { e: "name", name: only.list, at: list.at }, item: { name: item.name, type: fn.ret }, body: renamed(inside, only.answer.name, item.name) };
    if (all.length) beside.set(item.name, all);
    return { list: source, item, body: inside };
  };

  const exp = (e: Exp): Exp => {
    if (e.e === "name") return stands.get(e.name) ?? e;
    if (e.e === "call" && e.fn === fn.id) return answer(e);
    if (e.e === "over") return { ...e, ...looped(e.list, e.item, e.body, e.how === "filter" || e.how === "find") };
    if (e.e === "sort") for (const { name } of [e.first, e.second]) compared.add(name);
    return insideExp(e, { exp, term });
  };

  const term = (t: Term): Term => {
    if (t.t === "match" && isOn(resolved(t.on))) {
      const arm = t.arms.find((x) => x.tag === c.tag);
      if (!arm) return { t: "stop", why: { kind: "excluded", claim: `\`${on.name}\` can't be ${JSON.stringify(c.tag)} here` }, at: t.at };
      const whole: Exp = { e: "name", name: on.name, at: t.at };
      if (arm.as) stands.set(arm.as.name, c.holds ? { e: "field", of: whole, field: "value", at: t.at } : whole);
      return term(arm.body);
    }
    if (t.t === "let") {
      const value = exp(t.value);
      lets.set(t.binder.name, resolved(t.value));
      return { ...t, value, body: term(t.body) };
    }
    if (t.t !== "loop" || t.rounds.by !== "items") return insideTerm(t, { exp, term });
    const init = t.init.map(exp);
    const { list, item, body } = looped(t.rounds.list, t.rounds.item, t.body, false);
    return { ...t, init, rounds: { ...t.rounds, list, item }, body, done: term(t.done) };
  };

  // The code is written for each case, so each has names of its own. What only one case does has one path left, so it is shared again before the loops in it are read.
  const known = new Map<Name, Known>(c.tag === undefined ? [] : [[on.name, { tag: c.tag }]]);
  const body = term(share(copyOf(fn.body, new Map(), known, fresh), fn.params, fresh));
  // What is left of a list differs from item to item, so no argument can be computed from one.
  const lists = new Set(answers.flatMap((a) => (a.each ? [a.field] : [])));
  const readsList = (x: Exp | Term): boolean => {
    let found = "e" in x && x.e === "field" && isOn(x.of) && lists.has(x.field);
    const see = (inside: Exp | Term): void => { found ||= readsList(inside); };
    if (!found) eachInside(x, { exp: see, term: see });
    return found;
  };
  if (answers.some(({ args }) => args.some(readsList))) {
    refused.push({
      why: "changes",
      problem: { where: fn.at, problem: `${fn.name} calls itself with an argument computed from the list whose items it calls itself on`, fix: "pass it only its parameters and what is computed from their other fields" },
    });
  }
  return { c, body, answers, refused };
};

/** Whether `fn` calls itself inside something that runs once for each item or number. */
export const callsInRounds = ({ id, body }: BlockFn): boolean => {
  let found = false;
  const see = (x: Exp | Term): void => {
    if ((("e" in x && (x.e === "over" || x.e === "sort" || x.e === "series")) || ("t" in x && x.t === "loop")) && callsIn(x.body, id).length > 0) found = true;
    if (!found) eachInside(x, { exp: see, term: see });
  };
  see(body);
  return found;
};

/** Reads `fn` as {@link ChildCalls} by the first parameter that every call of the function itself is given a part of. */
export const childCalls = (fn: BlockFn, types: Types, fresh: Fresh): ChildCalls => {
  const tries = fn.params.flatMap((on, place) => {
    if (on.type.k !== "ref") return [];
    const beside = new Map<Name, readonly Beside[]>();
    const cases = [...casesIn(on.type, types).values()].map((c) => inCase(fn, place, on, c, fresh, beside));
    return cases.length ? [{ place, cases, beside, refused: cases.flatMap((x) => x.refused) }] : [];
  });
  const read = tries.find((t) => !t.refused.length);
  if (read) return { ok: true, place: read.place, beside: read.beside, cases: read.cases.map(({ c, body, answers }) => ({ c, body, answers })) };
  const onParts = tries.find((t) => t.refused.every((r) => r.why === "changes"));
  const [first = notAPart(fn, fn.at)] = (onParts ?? tries[0])?.refused ?? [];
  return { ok: false, problem: first.problem };
};
