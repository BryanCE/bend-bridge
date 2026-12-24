// Sums, products, minimums and maximums whose terms are in another order: the search writes the steps that sort them, and Bend checks them like any proof.
import { expect, test } from "bun:test";
import type { OpName } from "../../src/ops.ts";
import type { Value } from "../../src/index.ts";
import { after, cardCount, CARDS, gate, INT, intLemmas, law, LIMIT, listLemmas, lit, NAT, natLemmas, NO_EARLIER, of, op, ownOf, paid, pointedFirst, PROVEN, refund, refunded, search, SLOT, spanOf, T, v } from "./fixtures.ts";

const nats = { a: NAT, b: NAT, c: NAT, d: NAT };
const [a, b, c, d] = [v("a"), v("b"), v("c"), v("d")];
/** `x . y` for one operator, as it nests. */
const joining = (name: OpName) => (x: Value, y: Value): Value => op(name, x, y);
const add = joining("nat.add");
const mul = joining("nat.mul");
const min = joining("nat.min");
const max = joining("nat.max");
const addInt = joining("int.add");
const [N, I] = ["N.Nat", "BendBridgeInt.Int"];
const lemmas = [...natLemmas, ...intLemmas];

test.concurrent.each([
  { name: "two sums of two", l: law("swaps_the_middle", nats, add(add(a, b), add(c, d)), add(add(a, c), add(b, d)), [], NAT), fact: `${N}.fact.add_left_comm` },
  { name: "the same sum inside a field", l: law("refund_regroups_a_sum", nats, after(paid(add(add(a, b), add(c, d))), refund), refunded(add(add(a, c), add(b, d)))), fact: `${N}.fact.add_left_comm` },
  { name: "literals, which Bend prints as `1n+`", l: law("adds_literals", nats, add(add(a, lit(NAT, 1)), add(b, add(lit(NAT, 2), c))), add(add(c, lit(NAT, 3)), add(b, a)), [], NAT), fact: `${N}.fact.add_left_comm` },
  { name: "a term that is there twice", l: law("repeats_a_term", nats, add(add(a, b), add(a, c)), add(add(c, a), add(b, a)), [], NAT), fact: `${N}.fact.add_left_comm` },
  { name: "a product", l: law("swaps_factors", nats, mul(mul(a, b), mul(c, d)), mul(mul(a, c), mul(b, d)), [], NAT), fact: `${N}.fact.mul_left_comm` },
  { name: "a minimum", l: law("regroups_a_minimum", nats, min(min(a, b), min(c, d)), min(min(d, b), min(c, a)), [], NAT), fact: `${N}.fact.min_left_comm` },
  { name: "a maximum", l: law("regroups_a_maximum", nats, max(max(a, b), max(c, d)), max(max(d, b), max(c, a)), [], NAT), fact: `${N}.fact.max_left_comm` },
])("$name: found by sorting the terms", async ({ l, fact }) => {
  const { found, open } = await search([l], LIMIT, undefined, natLemmas);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => f.how.method)).toEqual(["computation"]);
  expect(found[0]!.how.uses).toContain(fact);
  expect(await gate([l], found)).toBe(PROVEN);
}, T);

test.concurrent("a sum of three is found", async () => {
  const l = law("turns_around", nats, add(add(a, b), c), add(c, add(b, a)), [], NAT);
  const { found, open } = await search([l], LIMIT, undefined, natLemmas);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(await gate([l], found)).toBe(PROVEN);
}, T);

test.concurrent("a minimum in one field and a maximum in another are sorted in one attempt", async () => {
  const l = law("span_is_symmetric", { a: SLOT, b: SLOT }, of(spanOf, a, b), of(spanOf, b, a), [], SLOT);
  const { found, open } = await search([l], LIMIT, undefined, natLemmas);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => f.how)).toEqual([{ method: "cases", on: ["a", "b"], uses: [`${N}.lemma.min_comm`, `${N}.lemma.max_comm`] }]);
  expect(await gate([l], found)).toBe(PROVEN);
}, T);

test.concurrent("a sum of Ints is found by sorting the terms", async () => {
  const l = law("swaps_ints", { a: INT, b: INT, c: INT, d: INT }, addInt(addInt(a, b), addInt(c, d)), addInt(addInt(a, c), addInt(b, d)), [], INT);
  const { found, open } = await search([l], LIMIT, undefined, lemmas);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found[0]!.how).toMatchObject({ method: "computation", on: [] });
  expect(found[0]!.how.uses).toContain(`${I}.fact.add_left_comm`);
  expect(await gate([l], found)).toBe(PROVEN);
}, T);

test.concurrent("the law on a smaller value is brought to normal form as the goal is, and its sum found there in another order", async () => {
  const l = law("pointed_first_keeps_every_card", { cards: CARDS }, cardCount(of(pointedFirst, v("cards"))), cardCount(v("cards")), [], NAT);
  const { found, open } = await search([l], LIMIT, undefined, [...natLemmas, ...listLemmas]);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.at(-1)!.how).toMatchObject({ method: "induction", on: ["cards"] });
  expect(found.flatMap((f) => f.how.uses)).toContain("E.List.lemma.length_append");
  expect(await gate([l], found)).toBe(PROVEN);
}, T);

test.concurrent("a goal whose terms differ is left open, with no attempt at sorting it", async () => {
  const l = law("adds_one_twice", nats, add(add(a, b), add(c, d)), add(add(a, c), add(b, b)), [], NAT);
  const tried: string[] = [];
  const { found, open } = await search([l], LIMIT, undefined, natLemmas, NO_EARLIER, tried);
  expect(ownOf(found)).toEqual([]);
  expect(open.map((o) => o.law)).toEqual([l]);
  expect(tried).not.toEqual([]);
  expect(tried.filter((body) => body.includes(".fact."))).toEqual([]);
}, T);
