/**
 * Sorts, as an insertion sort in two defs.
 *
 * @module
 */
import type { Expr, Tail } from "../bend-term.ts";
import { readsOf, type Sort } from "../host-ir.ts";
import { BOOL } from "../ir.ts";
import { call, carriable, type DefCx, define, once, opening, refuseSelfCall, returning } from "./defs.ts";
import { partReadOf, unnamed } from "./reads.ts";
import { after, type Scope, unique, withLocal } from "./scope.ts";
import { calling, itemBefore, LIST, NO_ITEMS, replaceCalls, takes, text } from "./terms.ts";
import { fresh, typeOf, value } from "./values.ts";

/** Put the list of `v` in order in a helper that takes the list first, then the variables the body reads, with another that puts one item in its place; and the call of it. */
export const sort = (cx: DefCx, v: Sort, scope: Scope): Expr => {
  refuseSelfCall(cx, "sort", [{ s: "return", value: v.body, at: v.at }]);
  const reads = new Set(readsOf(v.body));
  const outside: Scope = { ...scope, vars: new Map([...scope.vars].filter(([host]) => reads.has(host))), nexts: [] };
  const params = unique(carriable(cx, outside));
  const item = fresh(cx, v.first, outside);
  const sorted = fresh(cx, "sorted", outside, [item]);
  const other = fresh(cx, v.second, outside, [item, sorted]);
  const left = fresh(cx, "rest", outside, [item, sorted, other]);
  const list = fresh(cx, v.list.v === "var" ? v.list.name : "items", outside, [item, left]);
  const listType = typeOf(cx, cx.returns);
  const valueOf = (host: string, at: Scope): Expr => value(cx, { v: "var", name: host, at: v.at }, v.k, at);
  // The body is lowered before the def that inserts has a name, so this one stands there for it. No def has a space in its name.
  const again = "insert again";

  /** Put the item, `x`, before the other one where `goesFirst` holds, else after it and further on. */
  const placed = (x: Expr, goesFirst: Expr, at: Scope): Expr => {
    const y = valueOf(v.second, at);
    const rest: Expr = { t: "var", name: left };
    return calling("Bool.pick", text(listType), goesFirst, itemBefore(x, itemBefore(y, rest)), itemBefore(y, calling(again, x, rest)));
  };
  const inDef = (x: Expr, at: Scope): Tail => placed(x, once(returning(cx, BOOL), "each", item, v.body, at), at);
  const nested = unnamed(v.body) !== undefined;
  /** Open variable `host`, one of the two items, where the body reads a part of it here. */
  const openedItem = (host: string, at: Scope, use: (at: Scope) => Tail): Tail => {
    const read = nested ? undefined : partReadOf(host, v.body);
    return read ? opening(cx, read, at, (_, closed) => use(closed), use) : use(at);
  };
  // Bend matches in binder order: the item, the sorted list, the item in front of that, then what the body reads from outside.
  const atItem: Scope = { ...withLocal(outside, v.first, item, v.k), matchable: [item, sorted, ...params.map((p) => p.name)] };
  const steps = openedItem(v.first, atItem, (at) => {
    const x = valueOf(v.first, at);
    const atOther: Scope = { ...withLocal(at, v.second, other, v.k), matchable: [other, ...after(at, sorted)] };
    const inserted = openedItem(v.second, atOther, (both) =>
      nested ? inDef(x, both) : opening(cx, v.body, both, (_, closed) => inDef(x, closed), (ready) => placed(x, value(cx, v.body, BOOL, ready), ready)));
    return { t: "match", on: sorted, arms: [{ ctor: LIST.empty, binds: [], body: itemBefore(x, NO_ITEMS) }, { ctor: LIST.item, binds: [other, left], body: inserted }] };
  });
  const carried = params.filter((p) => takes(steps, p.name));
  const passed = carried.map((p): Expr => ({ t: "var", name: p.name }));
  const insert = define(cx, "insert", item, [{ name: item, type: typeOf(cx, v.k) }, { name: sorted, type: listType }, ...carried], (self) => replaceCalls(steps, again, (args) => calling(self, ...args, ...passed)));
  const own = define(cx, "sort", item, [{ name: list, type: listType }, ...carried], (self) => ({
    t: "match", on: list, arms: [
      { ctor: LIST.empty, binds: [], body: NO_ITEMS },
      { ctor: LIST.item, binds: [item, left], body: calling(insert, { t: "var", name: item }, calling(self, { t: "var", name: left }, ...passed), ...passed) },
    ],
  }));
  return calling(own, value(cx, v.list, cx.returns, scope), ...call(cx, { name: own, params: carried }, scope).args);
};
