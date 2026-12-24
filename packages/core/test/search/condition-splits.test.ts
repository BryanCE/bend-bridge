// Laws stuck on a condition Bend can't compute: a helper law splits it, and each side knows what it computes to.
import { expect, test } from "bun:test";
import { printExpr } from "../../src/bend-term.ts";
import type { BendLaw, HostFn, Value } from "../../src/index.ts";
import { addCard, applyCoupon, at, BOOL, capped, cappedFlipped, CARD, cardCount, CARDS, computed, COUPON, field, gate, hasCard, higher, ITEM, law, lawWithDefs, LIMIT, lineTotal, lit, lower, make, type Module, NAT, natLemmas, of, oneInOrder, op, OPEN_TURNS, ownOf, PROVEN, removeCard, removeTitled, search, seats, stepsWith, STRING, stringLemmas, T, twoNats, v } from "./fixtures.ts";

const yes = lit(BOOL, true);
const flat = make(COUPON, "flat", { amountCents: v("amount") });
const freeItem: Value = { v: "make", type: ITEM, tag: undefined, fields: new Map([["sku", v("sku")], ["priceCents", v("price")], ["qty", lit(NAT, 0)]]), at };
const noneOfItem = law("none_of_item", { sku: STRING, price: NAT }, of(lineTotal, freeItem), lit(NAT, 0), [], NAT);
const flatNeverAdds = law("flat_never_adds", { total: NAT, amount: NAT }, op("nat.le", of(applyCoupon, v("total"), flat), v("total")), yes, [], BOOL);
const couponNeverAdds = law("coupon_never_adds", { total: NAT, coupon: COUPON }, op("nat.le", of(applyCoupon, v("total"), v("coupon")), v("total")), yes, [], BOOL);
const totalNeverLess = law("total_never_less", { total: NAT, amount: NAT }, yes, op("nat.ge", v("total"), of(applyCoupon, v("total"), flat)), [], BOOL);
const searchWith = (l: BendLaw) => search([l], LIMIT, undefined, natLemmas);

test.concurrent.each([
  { name: "none_of_item", l: noneOfItem, others: ["price"] },
  { name: "flat_never_adds", l: flatNeverAdds, others: ["amount", "total"] },
  { name: "coupon_never_adds, in one arm of a split", l: couponNeverAdds, others: ["coupon_amountCents", "total"] },
  { name: "total_never_less, stuck on the right", l: totalNeverLess, others: ["amount", "total"] },
])("a law true on both sides of the condition is found with a helper law: $name", async ({ l, others }) => {
  const { found, open } = await searchWith(l);
  expect(open).toEqual([]);
  expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([[`${l.name}.helper1`, l.name], [l.name, undefined]]);
  const [helper, proof] = found;
  expect(helper!.law.params[0]).toEqual({ name: "b", type: "Bool" });
  expect(helper!.law.params.slice(1, -1).map((p) => p.name).toSorted()).toEqual([...others]);
  const told = helper!.law.params.at(-1);
  expect(told?.name).toBe("e");
  expect(told?.type).toMatch(/^\{.* == b : Bool\}$/);
  expect(helper!.how.on[0]).toBe("b");
  expect(proof!.how.uses).toContain(`L.${l.name}.helper1`);
  expect(await gate([l], found)).toBe(PROVEN);
}, T);

const atMostThree = (name: string, fn: HostFn) => law(name, seats, op("nat.le", of(fn, v("seats")), lit(NAT, 3)), yes, [], BOOL);

test.concurrent.each([
  { name: "a cap, whose condition is the claim's opposite", l: atMostThree("at_most_three", capped), uses: ["N.Nat.fact.gt_not_le"] },
  { name: "a cap, whose condition is that with its numbers swapped", l: atMostThree("at_most_three_flipped", cappedFlipped), uses: ["N.Nat.fact.lt_not_le"] },
  { name: "the lower of two is at most the first", l: law("lower_is_at_most_x", { x: NAT, y: NAT }, op("nat.le", of(lower, v("x"), v("y")), v("x")), yes, [], BOOL), uses: ["N.Nat.lemma.le_self", "N.Nat.lemma.le_not_gt", "N.Nat.lemma.gt_flip"] },
  { name: "the higher of two is at least the second, as `x > y` gives `x >= y`", l: law("higher_is_no_less", { x: NAT, y: NAT }, op("nat.ge", of(higher, v("x"), v("y")), v("y")), yes, [], BOOL), uses: ["N.Nat.lemma.ge_flip", "N.Nat.lemma.le_of_lt", "N.Nat.lemma.gt_flip", "N.Nat.lemma.ge_self"] },
])("a law true on one side only because of what the condition says is found: $name", async ({ l, uses }) => {
  const { found, open } = await searchWith(l);
  expect(open).toEqual([]);
  expect(found.map((f) => f.law.name)).toEqual([`${l.name}.helper1`, l.name]);
  const [helper, proof] = found;
  expect(helper!.how).toEqual({ method: "cases", on: ["b"], uses });
  expect(stepsWith(proof!.body, `L.${l.name}.helper1`)).toBe(1);
  expect(proof!.body.join("\n")).toContain(", {==})) : {_ == True{} : Bool}");
  expect(await gate([l], found)).toBe(PROVEN);
}, T);

test.concurrent("a law's own condition says what the same condition in its goal computes to", async () => {
  const l = law("in_order_gives_one", twoNats, of(oneInOrder, v("a"), v("b")), lit(NAT, 1), [op("nat.le", v("a"), v("b"))], NAT);
  const { found, open } = await searchWith(l);
  expect(open).toEqual([]);
  expect(found.map((f) => f.how)).toEqual([computed]);
  expect(found[0]!.body).toHaveLength(2);
  expect(found[0]!.body[0]).toMatch(/^ {2}%Equal\.sym\(Bool, .*, True\{\}, h1\) : \{P\.oneInOrder\.pick_\w+\(_\) == 1n : Nat\}$/);
  expect(await gate([l], found)).toBe(PROVEN);
}, T);

test.concurrent("the helper law is the goal with a variable for the condition", async () => {
  const [helper] = (await searchWith(noneOfItem)).found;
  expect(printExpr(helper!.law.lhs)).toMatch(/^P\.lineTotal\.if_item\(b, /);
  expect(printExpr(helper!.law.rhs)).toBe("0n");
  // No induction on the price: the condition is about this price, so what it says can't be passed on to a smaller one.
  expect(helper!.how).toEqual({ method: "cases", on: ["b"], uses: ["N.Nat.lemma.mul_zero"] });
}, T);

test.concurrent.each([
  { why: "is false", l: law("flat_takes_all", { total: NAT, amount: NAT }, of(applyCoupon, v("total"), flat), lit(NAT, 0), [], NAT) },
  { why: "is false on the side where its condition is", l: law("at_most_two", seats, op("nat.le", of(capped, v("seats")), lit(NAT, 2)), yes, [], BOOL) },
])("a law that $why stays open, inside the limit of its own turn and its helper laws'", async ({ l }) => {
  const { found, refuted, open, attempts } = await searchWith(l);
  expect(ownOf(found)).toEqual([]);
  expect(refuted).toEqual([]);
  expect(open.map((o) => o.law)).toEqual([l]);
  expect(open[0]!.output).toContain("observed");
  // None of its helper laws is found, so the law has one turn of its own.
  expect(attempts).toBeLessThanOrEqual(LIMIT * OPEN_TURNS);
}, T);

const [cards, card, id] = [v("cards"), v("card"), v("id")];
const cardsAndId = { cards: CARDS, id: STRING };
const removed = of(removeCard, cards, id);
const searchCards = (l: BendLaw, module: Module) => search([l], LIMIT, module, [...natLemmas, ...stringLemmas]);

test.concurrent.each([
  { name: "a removed card is gone", ...lawWithDefs("a_removed_card_is_gone", cardsAndId, of(hasCard, removed, id), lit(BOOL, false), [], BOOL), on: ["cards"], stuckOn: "String.eq(cards_head_id, id)" },
  { name: "removing a card twice is removing it once", ...lawWithDefs("removing_twice", cardsAndId, of(removeCard, removed, id), removed, [], CARDS), on: ["cards"], stuckOn: "String.eq(cards_head_id, id)" },
  { name: "an added card is there", ...lawWithDefs("an_added_card_is_there", { cards: CARDS, card: CARD }, of(hasCard, of(addCard, cards, card), field("card", "id")), yes, [], BOOL), on: ["cards", "card"], stuckOn: "String.eq(cards_head_id, card_id)" },
])("a condition inside a list method is split in the induction arm, and each side is told what the law says of the rest of the list: $name", async ({ l, module, on, stuckOn }) => {
  const { found, open } = await searchCards(l, module);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([[`${l.name}.helper1`, l.name], [l.name, undefined]]);
  const [helper, proof] = found;
  expect(helper!.how).toMatchObject({ method: "cases", on: ["b"] });
  const [e, s] = helper!.law.params.slice(-2);
  expect(e).toEqual({ name: "e", type: `{${stuckOn} == b : Bool}` });
  expect(s!.type).toContain("cards_tail");
  expect(proof!.how).toMatchObject({ method: "induction", on });
  expect(proof!.body.join("\n")).toContain(`, {==}, L.${l.name}(cards_tail, `);
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

const titled = of(removeTitled, v("cards"), v("id"), v("title"));
const cardsAndTexts = { cards: CARDS, id: STRING, title: STRING };

test.concurrent.each([
  { name: "the list is no longer", ...lawWithDefs("removing_never_adds", cardsAndTexts, op("nat.le", cardCount(titled), cardCount(v("cards"))), yes, [], BOOL) },
  { name: "filtering twice is filtering once", ...lawWithDefs("removing_twice", cardsAndTexts, of(removeTitled, titled, v("id"), v("title")), titled, [], CARDS) },
])("a filter's condition of two comparisons is split as one: $name", async ({ l, module }) => {
  const { found, open } = await search([l], LIMIT, module, natLemmas);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => f.law.name)).toEqual([`${l.name}.helper1`, l.name]);
  expect(found[0]!.law.params.find((p) => p.name === "e")?.type).toMatch(/^\{Bool\.and\(String\.eq\(.*\), String\.eq\(.*\)\) == b : Bool\}$/);
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

test.concurrent("a law that is false on one side of a condition inside a list method stays open, inside the limit of its own turn and its helper laws'", async () => {
  // The added card's id may be another.
  const { l, module } = lawWithDefs("any_card_is_there", { cards: CARDS, card: CARD, id: STRING }, of(hasCard, of(addCard, cards, card), id), yes, [], BOOL);
  const { found, open, attempts } = await searchCards(l, module);
  expect(ownOf(found)).toEqual([]);
  expect(open.map((o) => o.law)).toEqual([l]);
  expect(attempts).toBeLessThanOrEqual(LIMIT * OPEN_TURNS);
}, T);
