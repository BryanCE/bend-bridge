/**
 * Values made from every item of a list, or for every number below a count.
 *
 * Each is a function that recurses on the list and builds on what the rest of it gives, so none is tail-recursive: a proof by induction needs that plain shape. A sort is an
 * insertion sort, which keeps the order of the items its test doesn't tell apart.
 *
 * @module
 */
import { INT_ALIAS } from "../../bend-libraries.ts";
import { COUNTED_RULE } from "../../child-calls.ts";
import { BOOL, type K, NAT } from "../../ir.ts";
import { integer, natural } from "../../lower/terms.ts";
import { type Binder, eachInside, type Exp, sourceOf, type Term } from "../block.ts";
import { headOf } from "./choices.ts";
import { closed, type Code, CONS, consOf, defined, FALSE, type Fun, give, NIL, NONE, NOTHING_IN, oneMore, read, run, SUCC, TRUE, UNIT_VALUE, type Val, type Var, ZERO } from "./code.ts";
import { bendType, type Beside, bound, type Cx, functionOf, hiddenVar, problem, typeOf } from "./context.ts";
import { needsName } from "./hoist.ts";

type Of<E extends Exp["e"]> = Extract<Exp, { e: E }>;
type Over = Of<"over">;

/** For each `over`, what it gives for no items, and whether an item can settle the answer: such a function runs on the rest of the list only when it is given a `Unit`. */
const FORMS: Readonly<Record<Over["how"], { readonly none: Val; readonly settles: boolean }>> = {
  some: { none: FALSE, settles: true },
  every: { none: TRUE, settles: true },
  filter: { none: NOTHING_IN, settles: false },
  find: { none: NONE, settles: true },
  findIndex: { none: closed(integer(-1)), settles: true },
  map: { none: NOTHING_IN, settles: false },
};

/** What an `over` gives for a list, from its `body` for the first item and what it gives for the `rest`. */
const stepOf = (cx: Cx, how: Over["how"], item: Var, k: K, body: Val, rest: Val): Val => {
  const type = closed({ t: "lit", text: bendType(cx, k) });
  switch (how) {
    case "some": return defined("List.any.if", rest, body);
    case "every": return defined("List.all.if", rest, body);
    case "filter": return defined("List.filter.put", type, read(item), rest, body);
    case "find": return defined("List.find.if", type, read(item), rest, body);
    case "findIndex": return defined(`${INT_ALIAS}.Int.position.if`, rest, body);
    case "map": return consOf(body, rest);
  }
};

/** `cx` inside a body that runs once for each item, where the function can't call itself. */
export const inRounds = (cx: Cx, needs: "loop" | "sort"): Cx => ({
  ...cx, self: (_, at) => problem(cx, at, `${cx.host} calls itself after a ${needs} that Bend needs in a function of its own`, `${COUNTED_RULE}: here it calls itself inside a loop, so make the call before the loop or after it`),
});

/** What `body` returns, of type `type`. */
const returned = (body: Term, type: K): Exp => (body.t === "return" ? body.value : { e: "do", type, body, at: body.at });

/** What `to` makes of what `body` returns, of type `ret`, for `on`. */
const stepBy = (cx: Cx, body: Term, ret: K, on: Var | string, to: (value: Val) => Val): Code => {
  const inBody: Cx = { ...cx, ret };
  const value = returned(body, ret);
  const isWhole = needsName(inBody, value);
  const each = functionOf(inBody, { role: "each", on, ret, at: body.at }, () => (isWhole ? cx.code(inBody, { t: "return", value, at: body.at }) : give(cx.value(inBody, value))));
  return { c: "step", each, isWhole, to };
};

/** What the variable that has `list` is named after. */
export const listHint = (list: Exp): string => (list.e === "name" ? sourceOf(list.name) : "items");

/** How a function goes through lists of answers beside its own list: `lists` are its parameters for them, one each. */
export const goBeside = (cx: Cx, beside: readonly Beside[]) => {
  const all = beside.map(({ list, answer }) => {
    const type: K = { k: "array", item: answer.type };
    return { list: hiddenVar(sourceOf(list), type), answer: bound(cx, answer), rest: hiddenVar("rest", type), of: cx.vars.get(list) };
  });
  return {
    lists: all.map((x) => x.list),
    answers: all.map((x) => x.answer),
    start: all.flatMap(({ list, of }): readonly (readonly [Var, Val])[] => (of ? [[list, read(of)]] : [])),
    onward: all.map(({ list, rest }): readonly [Var, Val] => [list, read(rest)]),
    /** `body` with the first answer of each list open. The lists are as long as the loop's own, so `none` is never reached by one of them alone. */
    opened: (none: Code, body: Code): Code =>
      all.reduceRight<Code>((inner, { list, answer, rest }) => ({ c: "match", on: list, arms: [{ c: NIL, binds: [], body: none }, { c: CONS, binds: [answer, rest], brings: [answer], body: inner }] }), body),
  };
};

export const overValue = (cx: Cx, e: Over): Val => {
  const k = e.item.type;
  if (e.how === "find" && k.k === "maybe") return problem(cx, e.at, "an item that may be absent is looked for, so finding an absent item and finding none look the same", "put the optional value in a record, and make a list of those");
  const { none, settles } = FORMS[e.how];
  const listType: K = { k: "array", item: k };
  const list = hiddenVar(listHint(e.list), listType);
  const [item, rest, unit] = [bound(cx, e.item), hiddenVar("rest", listType), hiddenVar("unit")];
  const index = e.index ? [bound(cx, e.index)] : [];
  const beside = goBeside(cx, cx.beside.get(e.item.name) ?? []);
  const ret = typeOf(cx, e) ?? BOOL;
  const fun = functionOf(cx, { role: e.how, on: item, front: [...beside.lists, list, ...index], last: settles ? [unit] : [], isFixed: true, ret, at: e.at }, (own) => {
    const onward = run(own, [...beside.onward, [list, read(rest)], ...index.map((i): readonly [Var, Val] => [i, oneMore(read(i))])], true);
    const body = stepBy(inRounds(cx, "loop"), e.body, e.how === "map" ? e.to : BOOL, item, (value) => stepOf(cx, e.how, item, k, value, onward));
    return beside.opened(give(none), { c: "match", on: list, arms: [{ c: NIL, binds: [], body: give(none) }, { c: CONS, binds: [item, rest], brings: [item, ...index], body }] });
  });
  return run(fun, [...beside.start, [list, cx.value(cx, e.list)], ...index.map((i): readonly [Var, Val] => [i, closed(natural(0))]), ...(settles ? [[unit, UNIT_VALUE] as const] : [])]);
};

export const seriesValue = (cx: Cx, e: Of<"series">): Val => {
  const [left, rest] = [hiddenVar("left", NAT), hiddenVar("rest", NAT)];
  const index = e.index ? [bound(cx, e.index)] : [];
  const fun = functionOf(cx, { role: "series", on: index[0] ?? "item", front: [left, ...index], isFixed: true, ret: { k: "array", item: e.to }, at: e.at }, (own) => {
    const onward = run(own, [[left, read(rest)], ...index.map((i): readonly [Var, Val] => [i, oneMore(read(i))])], true);
    const body = stepBy(inRounds(cx, "loop"), e.body, e.to, index[0] ?? "item", (value) => consOf(value, onward));
    return { c: "match", on: left, arms: [{ c: ZERO, binds: [], body: give(NOTHING_IN) }, { c: SUCC, binds: [rest], brings: index, body }] };
  });
  return run(fun, [[left, cx.value(cx, e.count)], ...index.map((i): readonly [Var, Val] => [i, closed(natural(0))])]);
};

/** Whether `body` reads a part of `name` where that is still whole: the first thing it computes, or a choice it starts with, reads one. */
const readsPart = (body: Term, { name }: Binder): boolean => {
  let found = false;
  const exp = (e: Exp): void => {
    if (e.e === "field" && e.of.e === "name" && e.of.name === name) found = true;
    eachInside(e, { exp, term });
  };
  const term = (t: Term): void => {
    const head = headOf(t);
    if (head) exp(head.on);
    else if (t.t !== "loop") eachInside(t, { exp, term: () => undefined });
  };
  term(body);
  return found;
};

export const sortValue = (cx: Cx, e: Of<"sort">): Val => {
  const k = e.first.type;
  const listType: K = { k: "array", item: k };
  const [item, other] = [bound(cx, e.first), bound(cx, e.second)];
  const [sorted, left, list] = [hiddenVar("sorted", listType), hiddenVar("rest", listType), hiddenVar(listHint(e.list), listType)];
  const isWhole = needsName(cx, returned(e.body, BOOL));
  const opened = (of: Var, binder: Binder, inner: Code): Code => (!isWhole && readsPart(e.body, binder) ? { c: "open", on: of, inner } : inner);
  const insert: Fun = functionOf(cx, { role: "insert", on: item, front: [item, sorted], isFixed: true, ret: listType, at: e.at }, (own) => {
    const again = run(own, [[item, read(item)], [sorted, read(left)]], true);
    // The item goes before the other one where the test holds, else after it and further on.
    const placed = stepBy(inRounds(cx, "sort"), e.body, BOOL, item, (goesFirst) =>
      defined("Bool.pick", closed({ t: "lit", text: bendType(cx, listType) }), goesFirst, consOf(read(item), consOf(read(other), read(left))), consOf(read(other), again)));
    return opened(item, e.first, {
      c: "match", on: sorted, arms: [
        { c: NIL, binds: [], body: give(consOf(read(item), NOTHING_IN)) },
        { c: CONS, binds: [other, left], brings: [other], body: opened(other, e.second, placed) },
      ],
    });
  });
  // One list in order takes the same of what is around it as putting one item in its place does.
  const tail = hiddenVar("rest", listType);
  const head: Var = { hint: item.hint, type: k, hidden: true };
  const fun = functionOf(cx, { role: "sort", on: head, front: [list], isFixed: true, ret: listType, at: e.at }, (own) => ({
    c: "match", on: list, arms: [
      { c: NIL, binds: [], body: give(NOTHING_IN) },
      { c: CONS, binds: [head, tail], brings: [], body: give(run(insert, [[item, read(head)], [sorted, run(own, [[list, read(tail)]], true)]])) },
    ],
  }));
  return run(fun, [[list, cx.value(cx, e.list)]]);
};
