/**
 * Loops, each as a def that recurses on the rounds left.
 *
 * @module
 */
import { type Expr, type Tail, usesOf } from "../bend-term.ts";
import { callsOf, type Fold, foldLoop, jumpsIn, type LoopStmt, roundVariables, setIn, type Stmt, uses, type Value } from "../host-ir.ts";
import { type K, NAT } from "../ir.ts";
import { answersIn, besideItems, withoutAnswers } from "./answers.ts";
import { call, carriable, type DefCx, define, helper, joined, readable, refuseSelfCall } from "./defs.ts";
import { type Carried, functionType, type Helper, type Loop, needed, onlyEnds, routesFrom, type Scope, type Then, unique, withLocal } from "./scope.ts";
import { calling, COUNTING, LIST, natural, nextIndex, replaceCalls } from "./terms.ts";
import { fresh, problem, span, typeOf, value } from "./values.ts";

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

/** The {@link Rounds} of loop `s`. */
const roundsOf = (cx: DefCx, s: LoopStmt): Rounds => {
  if (s.s === "each") {
    const list: K = { k: "array", item: s.k };
    return {
      role: s.index === undefined ? "for" : "forIndex", on: s.list.v === "var" ? s.list.name : "items", type: typeOf(cx, list), none: LIST.empty, more: LIST.item,
      reads: s.list, start: (at) => [value(cx, s.list, list, at), ...(s.index === undefined ? [] : [natural(0)])],
    };
  }
  return {
    role: "times", on: "left", type: typeOf(cx, NAT), none: COUNTING.zero, more: COUNTING.next,
    reads: { v: "op", op: "nat.sub", args: [s.to, s.from], at: s.at },
    start: (at) => {
      const { from, count } = span(cx, s.from, s.to, at);
      return [count, from];
    },
  };
};

export const loop = (cx: DefCx, s: LoopStmt, rest: readonly Stmt[], scope: Scope, then: Then): Tail => {
  if (s.index !== undefined && setIn(s.body).includes(s.index)) return problem(cx, s.at, `\`${s.index}\` is given a new value in the loop that counts it`, "use a local of its own for the new value, or leave the loop with a `break`");
  const rounds = roundsOf(cx, s);
  return readable(cx, rounds.reads, [s, ...rest], scope, then, (at) => running(cx, s, rounds, rest, at, then));
};

/**
 * Run loop `s`, which goes through `rounds`, in a helper that takes what is left of it first, and `rest` where no round is left or a
 * `break` leaves it; and the call of it. `local`, when given, is a host variable bound in `at` and what the loop starts with for it.
 */
const running = (cx: DefCx, s: LoopStmt, rounds: Rounds, rest: readonly Stmt[], at: Scope, then: Then, local?: { readonly host: string; readonly value: () => Expr }): Expr => {
  const stmts = [...s.body, ...rest];
  refuseSelfCall(cx, "for", at.own ? s.body : stmts);
  const callsAfter = callsOf(rest).includes(cx.fn.id);
  const start = joined(cx, at, setIn(s.body));
  const answers = s.s === "each" ? answersIn(start, s.item, (name) => uses(name, s.body)) : [];
  // The body's own `continue` and `break` stay in this loop; those in `rest` are of the loop around it.
  const routes = [{ stmts: s.body, onward: then }, ...routesFrom({ stmts: rest, onward: then }, at.loop)];
  const taken = carriable(cx, withoutAnswers(start, answers)).filter((p) => routes.some((route) => needed(p, route)) || (callsAfter && p.name === at.own?.next));
  const carried = unique(taken);
  const kept = new Set([...setIn(stmts), ...taken.flatMap((p) => (p.from === "host" || p.from === "field" ? [p.host] : []))]);
  const inner: Scope = { ...start, vars: new Map([...start.vars].filter(([host, b]) => b.kind === "case" || kept.has(host))), matchable: carried.map((p) => p.name) };
  const left = fresh(cx, rounds.on, inner);
  const [first, ...position] = roundVariables(s);
  const item = fresh(cx, first.name, inner, [left]);
  const own = [{ ...first, bend: item }, ...position.map((x) => ({ ...x, bend: fresh(cx, x.name, inner, [left, item]) }))].map(({ name: host, k, bend }) => ({ from: "host", host, name: bend, k, type: typeOf(cx, k) }) as const);
  const beside = besideItems(cx, answers, inner, [left, ...own.map((p) => p.name)]);
  const names = [...own.map((p) => p.name), ...beside.names];
  // The loop's index is a parameter of its def; `more` binds the item of a list.
  const [index, items] = [own.filter((p) => p.host === s.index), own.filter((p) => p.host !== s.index).map((p) => p.name)];
  // The code after the loop is lowered first, so a loop added above another takes the later name.
  const after = cx.block(cx, rest, inner, then);
  const leaves: Helper | undefined = (jumpsIn(s.body).has("break") || answers.length > 0) && !onlyEnds(rest) ? helper(cx, "end", item, carried, after) : undefined;
  const end = leaves ? call(cx, leaves, inner) : after;

  const params: readonly Carried[] = carried.length ? carried : [{ from: "unit", name: fresh(cx, "unit", inner, [left, ...names]), type: "Unit" }];
  const next: Carried = { from: "next", name: fresh(cx, "next", inner, [left, ...names]), type: functionType(params, typeOf(cx, cx.returns)) };
  const goOn: Helper = { name: next.name, params };
  const here: Loop = { next: goOn, after: leaves ? { stmts: [], onward: { go: "helper", helper: leaves } } : { stmts: rest, onward: then }, outer: at.loop };
  const inBody: Scope = { ...own.reduce((scope, p) => withLocal(scope, p.host, p.name, p.k), beside.bound(inner)), matchable: [...own.map((p) => p.name), ...inner.matchable], nexts: [...inner.nexts, next], loop: here };
  const body = cx.block(cx, s.body, inBody, { go: "helper", helper: goOn });

  const others = fresh(cx, "rest", inBody, [left, ...beside.names]);
  // The loop's def, which takes `carry` last, returns `ends` where no round is left and `forRound` for a round; and its first call.
  const written = (carry: readonly Carried[], ends: Tail, forRound: (own: string) => Tail): Expr => {
    const def = define(cx, rounds.role, item, [...beside.params, { name: left, type: rounds.type }, ...index, ...carry], (self) => beside.opened(ends, {
      t: "match", on: left, arms: [{ ctor: rounds.none, binds: [], body: ends }, { ctor: rounds.more, binds: [...items, others], body: forRound(self) }],
    }));
    return calling(def, ...beside.lists(at), ...rounds.start(at), ...call(cx, { name: def, params: carry }, at, local && { host: local.host, value: local.value() }).args);
  };
  const onward: readonly Expr[] = [...beside.rest, { t: "var", name: others }, ...index.map((p) => nextIndex(p.name))];
  // No helper takes `next`, so the body stays in the loop's def and calls it by name.
  if (usesOf(body, next.name) === 0) return written(carried, end, (self) => replaceCalls(body, next.name, (args) => calling(self, ...onward, ...(carried.length ? args : []))));
  // The loop's def is passed as a value, and its type is `next`'s only if it uses each parameter at most once.
  const ends = carried.some((p) => usesOf(end, p.name) > 1) ? call(cx, helper(cx, "end", item, carried, end), inner) : end;
  const each = helper(cx, "body", item, [...own, ...beside.own, ...carried, next], body);
  return written(params, ends, (self) => ({ t: "call", fn: each.name, args: each.params.map((p): Expr => (p.name === next.name ? calling(self, ...onward) : { t: "var", name: p.name })) }));
};

/** Run the loop that computes `v`, and return the local it builds up. */
export const fold = (cx: DefCx, v: Fold, scope: Scope): Expr => {
  const outside: Scope = { ...scope, nexts: [], loop: undefined };
  const s = foldLoop(v);
  const last: Stmt = { s: "return", value: { v: "var", name: v.acc, at: v.at }, at: v.at };
  return running(cx, s, roundsOf(cx, s), [last], withLocal(outside, v.acc, fresh(cx, v.acc, outside), v.to), { go: "nowhere", at: v.at }, { host: v.acc, value: () => value(cx, v.init, v.to, scope) });
};
