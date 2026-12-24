// Laws stuck on conditions inside other helpers: what a split of one leaves is settled by the facts told of it, by another split, or by an induction of its own.
import { expect, test } from "bun:test";
import { printExpr } from "../../src/bend-term.ts";
import type { BendLaw, Value } from "../../src/index.ts";
import { ACCOUNT, BOOL, cardCount, CARDS, CART, countSame, field, gate, holds, isDoing, isDone, isSome, lawWithDefs, LIMIT, listLemmas, lit, make, mayOpen, type Module, NAT, natLemmas, of, op, pickedCards, progressOf, PROVEN, removeCardBy, RULE, search, STRING, stringLemmas, T, v, worth } from "./fixtures.ts";

const yes = lit(BOOL, true);
const [cards, id] = [v("cards"), v("id")];
const searchAll = (l: BendLaw, module: Module) => search([l], LIMIT, module, [...natLemmas, ...stringLemmas, ...listLemmas]);
/** `<list>.length <= cards.length`. */
const noMoreThanCards = (list: Value): Value => op("nat.le", cardCount(list), cardCount(cards));

test.concurrent("a call whose type its def computes from a step is split as what that type computes to", async () => {
  const oneRule = make(RULE, "all", { rules: { v: "list", k: RULE, items: [v("rule")], at: "payments.ts" } });
  const { l, module } = lawWithDefs("all_of_one_is_that_one", { rule: RULE, cart: CART }, of(holds, oneRule, v("cart")), of(holds, v("rule"), v("cart")), [], BOOL);
  const { found, open } = await searchAll(l, module);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => f.law.name)).toEqual([`${l.name}.helper1`, l.name]);
  expect(found[0]!.law.params[0]).toEqual({ name: "b", type: "Bool" });
  expect(printExpr(found[0]!.law.rhs)).toBe("b");
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

test.concurrent("a law's condition that waits on the condition split is told of its value, and refutes the side where it is false", async () => {
  const counted = of(countSame, v("x"), v("y"));
  const { l, module } = lawWithDefs("some_is_worth_one", { x: STRING, y: STRING }, of(worth, counted), lit(NAT, 1), [of(isSome, counted)], NAT);
  const { found, open } = await searchAll(l, module);
  expect(open.map((o) => o.output)).toEqual([]);
  const [helper] = found;
  const [e, s] = helper!.law.params.slice(-2);
  expect(e!.type).toBe("{String.eq(x, y) == b : Bool}");
  expect(s!.type).toContain("(b)");
  expect(s!.type).not.toContain("String.eq");
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

test.concurrent("three conditions of an induction arm, one inside another, are each told what the law says of the rest of the list", async () => {
  const { l, module } = lawWithDefs("picks_no_more", { cards: CARDS, id: STRING }, noMoreThanCards(of(pickedCards, cards, id)), yes, [], BOOL);
  const { found, open } = await searchAll(l, module);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => f.law.name)).toEqual([`${l.name}.helper1.helper1.helper1`, `${l.name}.helper1.helper1`, `${l.name}.helper1`, l.name]);
  for (const { law } of found.slice(0, -1)) expect(law.params.at(-1)!.type).toContain("cards_tail");
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

test.concurrent("one side of a condition that waits on what a helper finds is split on that, then on a field of it", async () => {
  const progress = of(progressOf, cards, id, v("own"));
  const { l, module } = lawWithDefs("doing_is_not_done", { cards: CARDS, id: STRING, own: STRING }, of(isDone, progress), lit(BOOL, false), [of(isDoing, progress)], BOOL);
  const { found, open } = await searchAll(l, module);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found[0]!.law.params[0]).toEqual({ name: "b", type: "Maybe<&2, T.Card>" });
  expect(found[0]!.how).toEqual({ method: "cases", on: ["b", "b.progress"], uses: [] });
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

test.concurrent("one side of a condition about a whole list that needs induction on it is stated alone, told nothing", async () => {
  const { l, module } = lawWithDefs("removing_adds_none", { cards: CARDS, by: STRING, id: STRING }, noMoreThanCards(of(removeCardBy, cards, v("by"), id)), yes, [], BOOL);
  const { found, open } = await searchAll(l, module);
  expect(open.map((o) => o.output)).toEqual([]);
  const alone = found.find((f) => f.how.method === "induction" && f.helps);
  expect(alone!.law.params.map((p) => p.name).toSorted()).toEqual(["cards", "id"]);
  expect(alone!.how.on).toEqual(["cards"]);
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

test.concurrent("an arm is split on the field its goal waits on once a lemma has rewritten it", async () => {
  const { l, module } = lawWithDefs("the_owner_may_open", { account: ACCOUNT }, of(mayOpen, v("account"), field("account", "id")), yes, [], BOOL);
  const { found, open } = await searchAll(l, module);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => f.how)).toEqual([{ method: "cases", on: ["account", "account.suspended"], uses: ["S.String.lemma.eq_self"] }]);
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);
