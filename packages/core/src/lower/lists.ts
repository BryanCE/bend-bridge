/**
 * Values computed from every item of a list, or for every number below a count.
 *
 * @module
 */
import type { Expr, Tail } from "../bend-term.ts";
import { INT_ALIAS } from "../bend-libraries.ts";
import { type Fold, type OverItems, readsOf, type Series, type Value } from "../host-ir.ts";
import { BOOL, type K, NAT } from "../ir.ts";
import { answersIn, besideItems, withoutAnswers } from "./answers.ts";
import { call, carriable, type DefCx, define, once, opening, refuseSelfCall, returning } from "./defs.ts";
import { fold } from "./loops.ts";
import { unnamed } from "./reads.ts";
import { type Scope, unique, withLocal } from "./scope.ts";
import { ABSENT, calling, COUNTING, integer, itemBefore, LIST, mapResults, natural, nextIndex, NO_ITEMS, putFor, takes, text, UNIT } from "./terms.ts";
import { fresh, problem, typeOf, value } from "./values.ts";

/** An `over` whose def is a form of its own, which {@link FORMS} describes. A `fold` is a loop. */
type OwnForm = Exclude<OverItems, Fold>;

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

/** What `step` makes of `body`, of type `k`, for the item or number `on` at `scope`: `body` is computed there once what it reads is open, and in a def of its own where a `match` there can't open that. */
const eachStep = (cx: DefCx, body: Value, k: K, on: string, scope: Scope, step: (body: Expr, at: Scope) => Expr): Tail => {
  const inDef = (at: Scope): Tail => step(once(returning(cx, k), "each", on, body, at), at);
  return unnamed(body) ? inDef(scope) : opening(cx, body, scope, (_, at) => inDef(at), (at) => step(value(cx, body, k, at), at));
};

/** Make the list of `v` in a helper that takes how many items are left first, then the index, then the variables the body reads; and the call of it. */
export const series = (cx: DefCx, v: Series, scope: Scope): Expr => {
  refuseSelfCall(cx, "series", [{ s: "return", value: v.body, at: v.at }]);
  const reads = new Set(readsOf(v.body));
  const inner: Scope = { ...scope, vars: new Map([...scope.vars].filter(([host]) => reads.has(host))), nexts: [] };
  const left = fresh(cx, "left", inner);
  const on = fresh(cx, v.index ?? "item", inner, [left]);
  const rest = fresh(cx, "rest", inner, [left, on]);
  const index = v.index === undefined ? [] : [{ host: v.index, name: on, type: typeOf(cx, NAT) }];
  const params = unique(carriable(cx, inner));
  const inBody: Scope = { ...index.reduce((at, p) => withLocal(at, p.host, p.name, NAT), inner), matchable: [...index.map((p) => p.name), ...params.map((p) => p.name)] };
  // The body is lowered before the def is named, so `rest` stands there for what the def gives for the numbers left.
  const steps = eachStep(cx, v.body, v.to, on, inBody, (body) => itemBefore(body, { t: "var", name: rest }));
  const carried = params.filter((p) => takes(steps, p.name));
  const own = define(cx, "series", on, [{ name: left, type: typeOf(cx, NAT) }, ...index, ...carried], (self) => ({
    t: "match", on: left, arms: [
      { ctor: COUNTING.zero, binds: [], body: NO_ITEMS },
      { ctor: COUNTING.next, binds: [rest], body: mapResults(steps, (step) => putFor(step, rest, calling(self, { t: "var", name: rest }, ...index.map((p) => nextIndex(p.name)), ...carried.map((p): Expr => ({ t: "var", name: p.name }))))) },
    ],
  }));
  return calling(own, value(cx, v.count, NAT, scope), ...index.map(() => natural(0)), ...call(cx, { name: own, params: carried }, scope).args);
};

/** Go through the list of `v` in a helper that takes the list first, then the variables the body reads; and the call of it. */
export const over = (cx: DefCx, v: OverItems, scope: Scope): Expr => {
  if (v.how === "fold") return fold(cx, v, scope);
  if (v.how === "find" && v.k.k === "maybe") return problem(cx, v.at, "an item that may be absent is looked for, so finding an absent item and finding none look the same", "put the optional value in a record, and make a list of those");
  const reads = new Set(readsOf(v.body));
  const inner: Scope = { ...scope, vars: new Map([...scope.vars].filter(([host]) => reads.has(host))), nexts: [] };
  const list = fresh(cx, v.list.v === "var" ? v.list.name : "items", inner);
  const item = fresh(cx, v.item, inner, [list]);
  const left = fresh(cx, "rest", inner, [list, item]);
  const index = v.index === undefined ? [] : [{ host: v.index, name: fresh(cx, v.index, inner, [list, item, left]), type: typeOf(cx, NAT) }];
  const answers = answersIn(inner, v.item, (name) => reads.has(name));
  const beside = besideItems(cx, answers, withoutAnswers(inner, answers), [list, item, left, ...index.map((p) => p.name)]);
  const type = typeOf(cx, v.k);
  const { none, settles } = FORMS[v.how];
  // A step is lowered before its def has a name, so `rest` stands there for what the def gives for the rest of the list.
  const rest: Expr = { t: "var", name: left };

  const params = unique(carriable(cx, withoutAnswers(inner, answers)));
  refuseSelfCall(cx, v.how, [{ s: "return", value: v.body, at: v.at }]);
  const bodyKind: K = v.how === "map" ? v.to : BOOL;
  const step = (body: Expr, at: Scope): Expr => stepOf(v.how, type, value(cx, { v: "var", name: v.item, at: v.at }, v.k, at), body, rest);
  const inBody: Scope = { ...index.reduce((at, p) => withLocal(at, p.host, p.name, NAT), withLocal(beside.bound(inner), v.item, item, v.k)), matchable: [item, ...index.map((p) => p.name), ...params.map((p) => p.name)] };
  // The body is lowered before the def is named, so an `over` inside it takes the earlier name.
  const steps = eachStep(cx, v.body, bodyKind, item, inBody, step);
  const carried = params.filter((p) => takes(steps, p.name));
  const passed = carried.map((p): Expr => ({ t: "var", name: p.name }));
  const listType = typeOf(cx, { k: "array", item: v.k });
  const own = define(cx, v.how, item, [...beside.params, { name: list, type: listType }, ...index, ...carried, ...(settles ? [{ name: fresh(cx, "unit", inner, [list, item, left, ...index.map((p) => p.name), ...beside.names]), type: "Unit" }] : [])], (self) => beside.opened(none, {
    t: "match", on: list, arms: [
      { ctor: LIST.empty, binds: [], body: none },
      { ctor: LIST.item, binds: [item, left], body: mapResults(steps, (step) => putFor(step, left, calling(self, ...beside.rest, rest, ...index.map((p) => nextIndex(p.name)), ...passed))) },
    ],
  }));
  return calling(own, ...beside.lists(scope), value(cx, v.list, { k: "array", item: v.k }, scope), ...index.map(() => natural(0)), ...call(cx, { name: own, params: carried }, scope).args, ...(settles ? [UNIT] : []));
};
