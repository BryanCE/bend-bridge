/**
 * Functions that call themselves: on the parts of a parameter, or with one less than a number.
 *
 * @module
 */
import { type Arm, type Expr, type Tail, usesOf } from "../bend-term.ts";
import type { Case } from "../cases.ts";
import type { Answer, ChildCalls, CountedCalls } from "../child-calls.ts";
import { NAT } from "../ir.ts";
import { call, type DefCx, define, helper, lift, once, refuseTwice, returning } from "./defs.ts";
import { unnamed, unopened } from "./reads.ts";
import { after, type Carried, functionType, type Scope, withLocal } from "./scope.ts";
import { calling, COUNTING, itemBefore, LIST, natural, NO_ITEMS, replaceCalls, text } from "./terms.ts";
import { ctor, fresh, open, problem, typeOf, value } from "./values.ts";

/** A number that is one more than another, which its one field holds. */
const ONE_MORE: Case = { ctor: COUNTING.next, tag: undefined, fields: [{ ts: "less", bend: "less", type: NAT }], base: true };

/** The one recursive def of a function read as `calls`, and the call of it for the function itself. */
export const walk = (cx: DefCx, { place, cases: known }: Extract<ChildCalls<Case>, { ok: true }>, scope: Scope): Tail => {
  const param = cx.fn.params[place];
  const b = param && scope.vars.get(param.name);
  if (!param || b?.kind !== "plain") return problem(cx, cx.fn.at, `${cx.fn.name} has no parameter ${place + 1}`, "call it on a part of one of its parameters");
  const others = cx.fn.params.flatMap((p, i) => {
    const bound = scope.vars.get(p.name);
    return i !== place && bound?.kind === "plain" ? [{ i, k: p.k, name: bound.bend, type: typeOf(cx, p.k) }] : [];
  });
  const same = others.map((p): Expr => ({ t: "var", name: p.name }));
  const answersType = typeOf(cx, { k: "array", item: cx.returns });
  const step = fresh(cx, "step", scope);
  const [own, out] = [`${cx.name}.walk_${b.bend}`, `${cx.name}.out_${b.bend}`];

  const caseArm = ({ c, stmts, answers }: (typeof known)[number]): Arm => {
    const inCase = open(cx, scope, b, c);
    const at: Scope = { ...inCase.scope, matchable: others.map((p) => p.name) };
    const bindOf = (field: string): string => inCase.binds[c.fields.findIndex((f) => f.ts === field)]!;
    const left = fresh(cx, "left", at, [step]);
    const onStep = (zero: Tail, more: Tail): Tail => ({ t: "match", on: step, arms: [{ ctor: COUNTING.zero, binds: [], body: zero }, { ctor: COUNTING.next, binds: [left], body: more }] });
    if (!answers.length) return { ctor: ctor(cx, c), binds: inCase.binds, body: onStep(cx.block(cx, stmts, at, { go: "nowhere", at: cx.fn.at }), NO_ITEMS) };

    // Two answers that ask the same are one list, at one step.
    const asked = [...new Map(answers.filter((a) => a.each).map((a) => [a.key, a])).values()];
    const passed = new Map(answers.map((a) => [a.key, others.map((p) => {
      const v = a.args[p.i]!;
      return unnamed(v) || unopened(v, at, cx.decls) !== undefined ? once(returning(cx, p.k), "pass", p.name, v, at) : value(cx, v, p.k, at);
    })]));
    const inOwn = answers.reduce((s, a) => withLocal(s, a.name, fresh(cx, a.each ? a.name : `${a.field}_answer`, s), a.each ? { k: "array", item: cx.returns } : cx.returns), at);
    const does = call(cx, lift(cx, "of", c.ctor, stmts, inOwn, { go: "nowhere", at: cx.fn.at }), inOwn);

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
        const rest: Expr = { t: "ctor", ctor: ctor(cx, c), args: c.fields.map((f): Expr => (f.ts === a.field ? { t: "var", name: first[1] } : partAt(f.ts))) };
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
      if (!items.has(field)) items.set(field, [fresh(cx, "item", at, used), fresh(cx, "rest", at, used)]);
    }
    const opened = [...items].reduceRight<(open: ReadonlyMap<string, readonly [string, string] | undefined>) => Tail>((inner, [field, names]) => (open) => {
      return { t: "match", on: bindOf(field), arms: [{ ctor: LIST.empty, binds: [], body: inner(new Map(open).set(field, undefined)) }, { ctor: LIST.item, binds: names, body: inner(new Map(open).set(field, names)) }] };
    }, steps);
    return { ctor: ctor(cx, c), binds: inCase.binds, body: opened(new Map()) };
  };

  const arms = known.map(caseArm);
  cx.helpers.set(out, { doc: [`${cx.fn.name}, the type of what ${own} returns at each step.`], role: "out", name: out, params: [{ name: step, type: typeOf(cx, NAT) }], ret: "Type", body: { t: "match", on: step, arms: [{ ctor: COUNTING.zero, binds: [], body: text(typeOf(cx, cx.returns)) }, { ctor: COUNTING.next, binds: ["left"], body: text(answersType) }] } });
  cx.helpers.set(own, { doc: [`${cx.fn.name}, at step 0 what it returns, and at each step after that its answers for the items of one list in ${b.bend}.`], role: "walk", name: own, params: [{ name: b.bend, type: typeOf(cx, b.k) }, { name: step, type: typeOf(cx, NAT) }, ...others.map((p) => ({ name: p.name, type: p.type }))], ret: `${out}(${step})`, body: { t: "match", on: b.bend, arms } });
  return calling(own, { t: "var", name: b.bend }, natural(0), ...same);
};

/** The one recursive def of a function read as `calls`: the function itself, or a def that takes its number first, and the call of that. */
export const countDown = (cx: DefCx, { place, less, atZero, above, keepsBefore }: Extract<CountedCalls, { ok: true }>, scope: Scope): Tail => {
  const param = cx.fn.params[place];
  const b = param && scope.vars.get(param.name);
  if (!param || b?.kind !== "plain") return problem(cx, cx.fn.at, `${cx.fn.name} has no parameter ${place + 1}`, "call it with one less than one of its parameters");
  const others = cx.fn.params.flatMap((p, i): readonly Carried[] => {
    const bound = scope.vars.get(p.name);
    return i !== place && bound?.kind === "plain" ? [{ from: "host", host: p.name, name: bound.bend, k: p.k, type: typeOf(cx, p.k) }] : [];
  });
  const matchable = keepsBefore ? after(scope, b.bend) : others.map((p) => p.name);
  const opened = open(cx, scope, b, ONE_MORE);
  const below = opened.binds[0]!;
  const params: readonly Carried[] = others.length ? others : [{ from: "unit", name: fresh(cx, "unit", opened.scope), type: "Unit" }];
  const next: Carried = { from: "next", name: fresh(cx, "next", opened.scope, params.map((p) => p.name)), type: functionType(params, typeOf(cx, cx.returns)) };
  const inAbove: Scope = {
    ...withLocal(opened.scope, less, below, NAT), matchable: [below, ...matchable], nexts: [next],
    made: new Map(scope.made).set(less, [param.name]), own: { fn: cx.fn.id, place, next: next.name },
  };
  const zero = cx.block(cx, atZero, { ...scope, matchable }, { go: "nowhere", at: cx.fn.at });
  const body = cx.block(cx, above, inAbove, { go: "nowhere", at: cx.fn.at });
  const arms = (ends: Tail, more: Tail): Tail => ({ t: "match", on: b.bend, arms: [{ ctor: COUNTING.zero, binds: [], body: ends }, { ctor: COUNTING.next, binds: [below], body: more }] });
  const [number, lower]: readonly [Expr, Expr] = [{ t: "var", name: b.bend }, { t: "var", name: below }];
  /** The def that takes the number first, whose body `bodyOf` gives, and the call of it. */
  const down = (bodyOf: (own: string) => Tail): Tail =>
    calling(define(cx, "down", b.bend, [{ name: b.bend, type: typeOf(cx, param.k) }, ...params], bodyOf), number, ...call(cx, { name: "", params }, scope).args);

  // No helper takes `next`, so the arm stays in the recursive def, which calls itself by name.
  if (usesOf(body, next.name) === 0) {
    if (keepsBefore) return arms(zero, replaceCalls(body, next.name, (args) => calling(cx.name, ...(others.length ? args : []).toSpliced(place, 0, lower))));
    return down((own) => arms(zero, replaceCalls(body, next.name, (args) => calling(own, lower, ...args))));
  }
  refuseTwice(cx, "step", body, inAbove);
  const step = helper(cx, "step", b.bend, [{ from: "host", host: less, name: below, k: NAT, type: typeOf(cx, NAT) }, ...others, next], body);
  // The def is passed as a value, and its type is `next`'s only if it uses each parameter at most once.
  const ends = params.some((p) => usesOf(zero, p.name) > 1) ? call(cx, helper(cx, "zero", b.bend, others, zero), scope) : zero;
  const stepped = (own: string): Tail => arms(ends, { t: "call", fn: step.name, args: step.params.map((p): Expr => (p.name === next.name ? calling(own, lower) : { t: "var", name: p.name })) });
  return place === 0 && others.length ? stepped(cx.name) : down(stepped);
};
