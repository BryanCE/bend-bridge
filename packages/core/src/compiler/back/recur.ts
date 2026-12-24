/**
 * Loops and blocks as functions (pass 7 of docs/COMPILER.md).
 *
 * Bend has no loops and no local code that two paths share, so each loop is a function that recurses on its rounds, and each block that is left is a function its
 * paths run. Bend computes a value once only where a def takes it, so the code after a local is a function of that. A choice by a computed value is one too (choices.ts).
 *
 * @module
 */
import { type Binder, type Exp, type Label, type Name, type Term } from "../block.ts";
import { computedChoice, matchCode, matchedBy } from "./choices.ts";
import { type Code, give, run, type Val, type Var } from "./code.ts";
import { bound, type Cx, functionOf, standing } from "./context.ts";
import { copyOf, jumpsTo, reads } from "./copies.ts";
import { withName } from "./hoist.ts";
import { loopCode, roundOf } from "./loops.ts";

type Of<T extends Term["t"]> = Extract<Term, { t: T }>;

/** The arguments of the jump that `body` only is, where that goes to `label`. */
const passedTo = (body: Term, label: Label): readonly Exp[] | undefined => (body.t === "jump" && body.to === label ? body.args : undefined);

/** Whether `a` and `b` are the same name. */
const isSameName = (a: Exp, b: Exp | undefined): boolean => a.e === "name" && b?.e === "name" && a.name === b.name;

/** The code after a choice that every path to it reaches with nothing done first, as the arm for all of those cases. Undefined where some path does something, or the code asks which case it was. */
const commonArm = (cx: Cx, t: Of<"block">): Code | undefined => {
  const { start, label } = t;
  if (start.t !== "match") return undefined;
  const on = matchedBy(cx, start);
  const passed = start.arms.flatMap((arm) => { const args = passedTo(arm.body, label); return args ? [{ args, arm }] : []; });
  const [first] = passed;
  if (!on || !first || passed.length !== jumpsTo(start, label)) return undefined;
  const isSame = passed.every(({ args }) => args.every((arg, i) => isSameName(arg, first.args[i])));
  const boundInArms = new Set(passed.flatMap(({ arm }) => arm.as?.name ?? []));
  if (!isSame || first.args.some((arg) => arg.e === "name" && boundInArms.has(arg.name)) || (start.on.e === "name" && reads(t.body, start.on.name))) return undefined;
  const body = copyOf(t.body, new Map(t.params.map((p, i): [Binder, Exp] => [p, first.args[i]!])), new Map(), (name) => name);
  return matchCode(cx, start, on, (arm) => passedTo(arm, label) !== undefined, () => cx.code(cx, body));
};

/** The variable that says where a block's paths come from: the item of the loop they leave, or what they were chosen by. */
const comesFrom = (cx: Cx, start: Term): { readonly role: "after" | "end"; readonly on: Var | string } => {
  if (start.t === "loop") return { role: "end", on: bound(cx, roundOf(start)) };
  if (start.t === "block") return comesFrom(cx, start.start);
  if (start.t === "match") return { role: "after", on: matchedBy(cx, start) ?? "choice" };
  return start.t === "let" ? comesFrom(cx, start.body) : { role: "after", on: "choice" };
};

const blockCode = (cx: Cx, t: Of<"block">): Code => {
  const common = commonArm(cx, t);
  if (common) return common;
  const params = t.params.map((p) => bound(cx, p));
  if (t.start.t === "let") bound(cx, t.start.binder);
  const fun = functionOf(cx, { ...comesFrom(cx, t.start), back: params, ret: cx.ret, at: t.at }, () => cx.code(cx, t.body));
  cx.labels.set(t.label, (args) => run(fun, params.map((p, i) => [p, args[i]!] as const)));
  return { c: "first", fun, inner: cx.code(cx, t.start) };
};

/** `args` with `value` in place of `name`, where that is all one of them is and no other reads it. */
const passedOn = (args: readonly Exp[], name: Name, value: Exp): readonly Exp[] | undefined => {
  const place = args.findIndex((arg) => arg.e === "name" && arg.name === name);
  if (place < 0 || args.some((arg, i) => i !== place && reads(arg, name))) return undefined;
  return args.map((arg, i) => (i === place ? value : arg));
};

const letCode = (cx: Cx, t: Of<"let">): Code => {
  const { binder, value, body } = t;
  // The next function on the path takes the value, so it needs none of its own.
  const args = body.t === "jump" ? passedOn(body.args, binder.name, value) : undefined;
  if (args && body.t === "jump") return cx.code(cx, { ...body, args });
  const on = bound(cx, binder);
  const fun = functionOf(cx, { role: "let", on, front: [on], ret: cx.ret, at: t.at }, () => cx.code(cx, body));
  return give(run(fun, [[on, cx.value(cx, value)]]));
};

const jumpValue = (cx: Cx, t: Of<"jump">): Val => {
  const to = cx.labels.get(t.to);
  if (!to) throw new Error(`bend-bridge: a jump at ${t.at} goes to ${t.to}, which isn't around it`);
  return to(t.args.map((arg) => cx.value(cx, arg)));
};

/** What the code `t` returns. */
export const codeOf = (cx: Cx, t: Term): Code => {
  const named = withName(cx, t);
  if (named) return codeOf(cx, named);
  const choice = computedChoice(cx, t);
  if (choice) return choice;
  switch (t.t) {
    case "return": return give(cx.value(cx, t.value));
    case "let": return letCode(cx, t);
    case "match": {
      const on = matchedBy(cx, t);
      if (!on) throw new Error(`bend-bridge: the choice at ${t.at} is by a value that nothing binds`);
      return matchCode(cx, t, on, () => false, undefined);
    }
    case "block": return blockCode(cx, t);
    case "loop": return loopCode(cx, t);
    case "jump": return give(jumpValue(cx, t));
    case "stop": return give(standing(cx.module, cx.ret, t.at));
  }
};
