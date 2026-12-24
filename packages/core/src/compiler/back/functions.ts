/**
 * One function, or one side of a law, through passes 6 to 9.
 *
 * @module
 */
import type { BendDef } from "../../bend-term.ts";
import { COUNTED_RULE } from "../../child-calls.ts";
import { NAT } from "../../ir.ts";
import type { BlockFn, Name, Term } from "../block.ts";
import { bindIn, scopeOf } from "../type-of.ts";
import { callsInRounds, childCalls } from "./children.ts";
import { type Code, type Fun, funOf, type Module, read, run, type Val, type Var } from "./code.ts";
import { bindAllIn, type Beside, bound, type Cx, problem } from "./context.ts";
import { copyOf, type Fresh, freshIn } from "./copies.ts";
import { callsIn, countedCalls } from "./counted.ts";
import { lift } from "./lift.ts";
import { order } from "./order.ts";
import { codeOf } from "./recur.ts";
import { countCode, walkCode } from "./self-calls.ts";
import { share } from "./share.ts";
import { valueIn } from "./values.ts";

type Self = Cx["self"];

/** What `fn` works with, where a call of itself is `self`. Every name of `bodies` has its type in it. */
const contextOf = (module: Module, fn: BlockFn, bodies: readonly Term[], fresh: Fresh, beside: ReadonlyMap<Name, readonly Beside[]>, self: Self): Cx => {
  const scope = scopeOf(module.types, fn.params);
  for (const body of bodies) bindAllIn(scope, body);
  return {
    module, host: fn.name, ret: fn.ret, bodies: new Map(), scope, vars: new Map(), fresh, labels: new Map(), heads: new Map(), stands: new Map(), beside, self,
    value: valueIn(fn.id), code: codeOf,
  };
};

/** A function as one of the back end, with the code of each function in it. `why` is why it isn't one that counts a number down, where it calls itself and might be. */
type Recurring = { readonly main: Fun; readonly bodies: ReadonlyMap<Fun, Code>; readonly why: string | undefined };

/** `fn` through pass 7; undefined where it is refused as a whole. */
const recur = (module: Module, fn: BlockFn, role: "function" | "side", name: string): Recurring | undefined => {
  const body = share(fn.body, fn.params);
  const shared: BlockFn = { ...fn, body };
  const fresh = freshIn([body], fn.params);
  const calls = callsInRounds(shared) ? childCalls(shared, module.types, fresh) : undefined;
  const counted = !calls?.ok && callsIn(body, fn.id).length > 0 ? countedCalls(shared, fresh("less")) : undefined;
  if (calls && !calls.ok && !counted?.ok) {
    module.problems.push(calls.problem);
    return undefined;
  }

  const setUp = (cx: Cx): { readonly given: readonly Var[]; readonly main: Fun } => {
    const given = fn.params.map((p) => bound(cx, p));
    return { given, main: funOf({ role, on: name, front: given, isFixed: true, ret: fn.ret, at: fn.at }) };
  };
  if (calls?.ok) {
    const cx: Cx = contextOf(module, fn, calls.cases.map((x) => x.body), fresh, calls.beside, (_, at) => problem(cx, at, `${fn.name} calls itself where it has no answer yet`, "call it on a part of its parameter"));
    bindIn(cx.scope, calls.cases.flatMap((x) => x.answers.map((a) => a.binder)));
    bindIn(cx.scope, [...calls.beside.values()].flat().map((x) => x.answer));
    const { given, main } = setUp(cx);
    return { main, bodies: cx.bodies.set(main, walkCode(cx, fn, name, given, calls)), why: undefined };
  }
  if (counted?.ok) {
    // The two are written one after the other, so each has names of its own.
    const again = (t: Term): Term => share(copyOf(t, new Map(), new Map(), fresh), fn.params, fresh);
    const both = { ...counted, atZero: again(counted.atZero), above: again(counted.above) };
    const cx: Cx = contextOf(module, fn, [both.atZero, both.above], fresh, new Map(), (_, at) => problem(cx, at, `${fn.name} calls itself where its number can be 0`, COUNTED_RULE));
    bindIn(cx.scope, [{ name: counted.less, type: NAT }]);
    const { given, main } = setUp(cx);
    return { main, bodies: cx.bodies.set(main, countCode(cx, fn, given, both)), why: undefined };
  }
  // It is called only while the code is made, when `main` is there.
  const self = (args: readonly Val[]): Val => run(main, main.front.map((x, i): readonly [Var, Val] => [x, args[i] ?? read(x)]), true);
  const cx = contextOf(module, fn, [body], fresh, new Map(), self);
  const { main } = setUp(cx);
  return { main, bodies: cx.bodies.set(main, codeOf(cx, body)), why: counted?.why };
};

/** The defs of `fn`, whose own is `name`; none where the module has a new problem. */
export const defsOf = (module: Module, fn: BlockFn, role: "function" | "side", name: string): readonly BendDef[] => {
  const { problems } = module;
  const before = problems.length;
  const made = recur(module, fn, role, name);
  if (!made || problems.length > before) return [];
  const placed = order(module, made.main, made.bodies);
  if (problems.length > before) return [];
  const defs = lift(module, made.main, placed, { name, host: fn.name, doc: fn.doc, why: made.why });
  // A call that a def of its own needs is the plainer reason, so this one comes last.
  if (made.why !== undefined && problems.length === before) problems.push({ where: fn.at, problem: `${fn.name} calls itself where Bend can't see that it ends`, fix: `${COUNTED_RULE}: ${made.why}` });
  return problems.length > before ? [] : defs;
};
