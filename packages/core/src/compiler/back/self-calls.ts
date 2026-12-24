/**
 * Functions that call themselves: on the parts of a parameter, or with one less than a number.
 *
 * @module
 */
import { bendName } from "../../bend-names.ts";
import { type K, NAT } from "../../ir.ts";
import { natural, text } from "../../lower/terms.ts";
import type { BlockFn, Exp } from "../block.ts";
import { type Code, type CodeArm, CONS, consOf, closed, ctorIn, type Fun, funOf, give, made, NIL, NOTHING_IN, read, type Rounds, run, SUCC, type Val, type Var, ZERO } from "./code.ts";
import { bendType, bound, type Cx, functionOf, hiddenVar } from "./context.ts";
import type { Answer, ChildCalls, ChildCase } from "./children.ts";
import type { Counted } from "./counted.ts";
import { needsName } from "./hoist.ts";

type Walked = Extract<ChildCalls, { ok: true }>;

/** The first item of a list and what is left of it; undefined for a list that is empty. */
type First = { readonly item: Var; readonly rest: Var } | undefined;

/** Whether `v` reads a part of a variable other than `x`. */
const readsOthers = (v: Val, x: Var): boolean => {
  if (v.v === "part") return v.of !== x;
  if (v.v === "ctor" || v.v === "def") return v.args.some((arg) => readsOthers(arg, x));
  return v.v === "run" && [...v.args.values()].some((arg) => readsOthers(arg, x));
};

/** `lists` one after the other, each at the step after the last, where `left` more steps are to go. */
const atSteps = (left: Var, [list, ...more]: readonly Val[]): Code => {
  if (!more.length) return give(list ?? NOTHING_IN);
  const inner: Var = { hint: left.hint, type: NAT, hidden: true, of: { whole: left } };
  return { c: "match", on: left, arms: [{ c: ZERO, binds: [], body: give(list ?? NOTHING_IN) }, { c: SUCC, binds: [inner], matchable: [inner], body: atSteps(inner, more) }] };
};

/**
 * The one recursive function of `fn` read as {@link ChildCalls}, and the call of it for `fn` itself. It takes the parameter, then a step: at 0 it gives what `fn` returns, and at each
 * step after that the answers for the items of one list. `given` are the variables of `fn`'s parameters.
 */
export const walkCode = (cx: Cx, fn: BlockFn, name: string, given: readonly Var[], { place, cases }: Walked): Code => {
  const on = given[place];
  if (!on) throw new Error(`bend-bridge: ${fn.name} has no parameter ${place + 1}`);
  const others = given.flatMap((x, i) => (i === place ? [] : [{ x, i }]));
  const same = others.map(({ x }): readonly [Var, Val] => [x, read(x)]);
  const answers: K = { k: "array", item: fn.ret };
  const [step, outStep] = [hiddenVar("step", NAT), hiddenVar("step", NAT)];
  const nameOfOn = bendName(on.hint);

  const out = functionOf(cx, { role: "out", on, front: [outStep], isFixed: true, ret: "Type", at: fn.at, doc: [`${fn.name}, the type of what ${name}.walk_${nameOfOn} returns at each step.`] }, () => ({
    c: "match", on: outStep, arms: [
      { c: ZERO, binds: [], body: give(closed(text(bendType(cx, fn.ret)))) },
      { c: SUCC, binds: [hiddenVar("left", NAT)], body: give(closed(text(bendType(cx, answers)))) },
    ],
  }));

  const armFor = (walk: Fun, { c, body, answers: asked }: ChildCase): CodeArm => {
    const parts = c.fields.map((f): Var => ({ hint: `${on.hint}_${f.bend}`, type: f.type, of: { whole: on, field: f.bend } }));
    const partOf = (field: string): Var => parts[c.fields.findIndex((f) => f.ts === field)]!;
    const left = hiddenVar("left", NAT);
    const onStep = (zero: Code, more: Code): Code => ({ c: "match", on: step, arms: [{ c: ZERO, binds: [], body: zero }, { c: SUCC, binds: [left], matchable: [left], body: more }] });
    if (!asked.length) return { c, binds: parts, body: onStep(cx.code(cx, body), give(NOTHING_IN)) };

    // An argument is computed in a function of its own where that has to open something.
    const before: Fun[] = [];
    const passed = (arg: Exp, x: Var): Val => {
      const ret = x.type ?? fn.ret;
      const inArg: Cx = { ...cx, ret };
      const value = needsName(inArg, arg) ? undefined : cx.value(inArg, arg);
      if (value && !readsOthers(value, on)) return value;
      const fun = functionOf(cx, { role: "pass", on: x, ret, at: arg.at }, () => cx.code(inArg, { t: "return", value: arg, at: arg.at }));
      before.push(fun);
      return run(fun);
    };
    const args = new Map(asked.map((a) => [a.key, others.map(({ x, i }): readonly [Var, Val] => [x, passed(a.args[i]!, x)])]));
    const vars = asked.map((a) => bound(cx, a.binder));
    const does = functionOf(cx, { role: "of", on: c.ctor, back: vars, ret: fn.ret, at: fn.at }, () => cx.code(cx, body));

    // Two answers that ask the same are one list, at one step.
    const lists = [...new Map(asked.filter((a) => a.each).map((a) => [a.key, a])).values()];
    const steps = (open: ReadonlyMap<string, First>): Code => {
      const answerOf = (a: Answer): Val => {
        const part = partOf(a.field);
        if (!a.each) return run(walk, [[on, read(part)], [step, closed(natural(0))], ...(args.get(a.key) ?? [])], true);
        const first = open.get(a.field);
        if (!first) return NOTHING_IN;
        const rest = made(ctorIn(cx.module, c), ...parts.map((x) => read(x === part ? first.rest : x)));
        const next = natural(lists.findIndex((x) => x.key === a.key) + 1);
        return consOf(run(walk, [[on, read(first.item)], [step, closed(natural(0))], ...(args.get(a.key) ?? [])], true), run(walk, [[on, rest], [step, closed(next)], ...same], true));
      };
      return onStep(give(run(does, asked.map((a, i): readonly [Var, Val] => [vars[i]!, answerOf(a)]))), atSteps(left, lists.map(answerOf)));
    };
    // Bend opens the lists in the order the case has them.
    const fields = c.fields.filter((f) => lists.some((a) => a.field === f.ts));
    const opened = fields.reduceRight<(open: ReadonlyMap<string, First>) => Code>((inner, { ts, type }) => (open) => {
      const first = { item: hiddenVar("item", on.type), rest: hiddenVar("rest", type) };
      return { c: "match", on: partOf(ts), arms: [{ c: NIL, binds: [], body: inner(new Map(open).set(ts, undefined)) }, { c: CONS, binds: [first.item, first.rest], body: inner(new Map(open).set(ts, first)) }] };
    }, steps);
    const code = [...before, does].reduceRight<Code>((inner, fun) => ({ c: "first", fun, inner }), opened(new Map()));
    return { c, binds: parts, body: code };
  };

  const doc = [`${fn.name}, at step 0 what it returns, and at each step after that its answers for the items of one list in ${nameOfOn}.`];
  const fun = functionOf(cx, { role: "walk", on, front: [on, step, ...others.map(({ x }) => x)], isFixed: true, ret: { by: out, on: step }, at: fn.at, doc }, (own) => ({ c: "match", on, arms: cases.map((known) => armFor(own, known)) }));
  return give(run(fun, [[on, read(on)], [step, closed(natural(0))], ...same]));
};

/**
 * The one recursive function of `fn` read as {@link Counted}, and the call of it for `fn` itself. It opens the number: what `fn` does at 0 is its end, and what it does above that is a
 * round, which goes on with one less. The lifting pass makes `fn` itself that function where Bend can see that it ends.
 */
export const countCode = (cx: Cx, fn: BlockFn, given: readonly Var[], { place, less, atZero, above, keepsBefore }: Extract<Counted, { ok: true }>): Code => {
  const n = given[place];
  if (!n) throw new Error(`bend-bridge: ${fn.name} has no parameter ${place + 1}`);
  const others = given.filter((x) => x !== n);
  const lower: Var = { hint: `${n.hint}_less`, type: NAT, of: { whole: n, field: "less" } };
  cx.vars.set(less, lower);
  cx.stands.set(less, [n.source ?? n.hint]);
  // Bend matches in binder order, and the function may be the def itself, whose earlier parameters come before the number.
  const matchable = keepsBefore ? given.slice(place + 1) : others;
  const about = { on: n, ret: fn.ret, at: fn.at };
  const [ends, body] = [funOf({ ...about, role: "zero" }), funOf({ ...about, role: "step", front: [lower] })];
  const rounds: Rounds = { shrinks: [n], onward: new Map([[n, read(lower)]]), body, ends, next: hiddenVar("next"), unit: hiddenVar("unit"), counts: { keepsBefore, place } };
  const fun = functionOf(cx, { ...about, role: "down", front: [n, ...others], isFixed: true, rounds }, (own) => {
    const self = (args: readonly Val[]): Val => run(own, given.map((x, i): readonly [Var, Val] => [x, i === place ? read(lower) : args[i]!]), true);
    cx.bodies.set(ends, cx.code(cx, atZero));
    cx.bodies.set(body, cx.code({ ...cx, self }, above));
    return {
      c: "match", on: n, arms: [
        { c: ZERO, binds: [], matchable, body: { c: "in", fun: ends } },
        { c: SUCC, binds: [lower], matchable: [lower, ...matchable], body: { c: "in", fun: body } },
      ],
    };
  });
  return give(run(fun, given.map((x): readonly [Var, Val] => [x, read(x)])));
};
