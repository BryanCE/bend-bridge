// Laws about order: a comparison proven from the facts in hand, by a lemma that needs them.
import { expect, test } from "bun:test";
import type { BendLaw, K, Value } from "../../src/index.ts";
import { at, BOOL, cardCount, CARDS, clamp, contains, field, gate, isEmpty, law, lawWithDefs, LIMIT, lit, type Module, NAT, natLemmas, of, op, OPEN_TURNS, overlaps, ownOf, pointedCards, PROVEN, removeCard, search, SLOT, spanOf, SQUAD, STRING, T, usedAfterAdding, v } from "./fixtures.ts";

const [a, b, c] = [v("a"), v("b"), v("c")];
const [x, lo, hi] = [v("x"), v("lo"), v("hi")];
const three = { a: NAT, b: NAT, c: NAT };
/** The law that `claim` is true wherever each of `given` is. */
const holds = (name: string, params: Record<string, K>, claim: Value, given: readonly Value[] = []): BendLaw => law(name, params, claim, lit(BOOL, true), given, BOOL);
const clamped = of(clamp, x, lo, hi);
const inRange = { x: NAT, lo: NAT, hi: NAT };

/** The proofs found for `l`, checked by the gate. */
const proofsOf = async (l: BendLaw, module?: Module) => {
  const { found, open, refuted } = await search([l], LIMIT, module, natLemmas);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(refuted).toEqual([]);
  expect(await gate([l], found, module)).toBe(PROVEN);
  return found;
};

test.concurrent("a filtered list is no longer than the list: the kept side closes by what the law says of the rest, and the dropped side by a lemma from that", async () => {
  const found = await proofsOf(holds("filtered_is_no_longer", { cards: CARDS }, op("nat.le", cardCount(of(pointedCards, v("cards"))), cardCount(v("cards")))));
  expect(found.map((f) => f.how)).toEqual([{ method: "cases", on: ["b"], uses: ["N.Nat.lemma.le_succ"] }, { method: "induction", on: ["cards"], uses: ["L.filtered_is_no_longer.helper1"] }]);
}, T);

test.concurrent("an inequality that says nothing of what a list is made of is proven for any list in its place", async () => {
  const removed = of(removeCard, v("cards"), v("id"));
  const l = holds("filtered_again_is_no_longer", { cards: CARDS, id: STRING }, op("nat.le", cardCount(of(pointedCards, removed)), cardCount(removed)));
  const found = await proofsOf(l);
  expect(found.find((f) => f.law.name === `${l.name}.helper1`)?.law.params).toEqual([{ name: "v", type: "List<&2, T.Card>" }]);
  expect(found.at(-1)?.how).toEqual({ method: "computation", on: [], uses: [`L.${l.name}.helper1`] });
}, T);

test.concurrent.each([
  { name: "the lower of two is at most the first", l: holds("min_is_at_most_a", { a: NAT, b: NAT }, op("nat.le", op("nat.min", a, b), a)), uses: ["N.Nat.lemma.min_le_left"] },
  { name: "what is left is at most what there was", l: holds("less_is_at_most_a", { a: NAT, b: NAT }, op("nat.le", op("nat.sub", a, b), a)), uses: ["N.Nat.lemma.sub_le"] },
])("a comparison that needs no fact is a rewrite: $name", async ({ l, uses }) => {
  expect((await proofsOf(l)).map((f) => f.how.uses)).toEqual([uses]);
}, T);

test.concurrent.each([
  { name: "`a <= b` and `b <= c` give `a <= c`", l: holds("le_le", three, op("nat.le", a, c), [op("nat.le", a, b), op("nat.le", b, c)]), uses: "le_trans" },
  { name: "`a < b` and `b <= c` give `a < c`, whichever is first", l: holds("le_lt", three, op("nat.lt", a, c), [op("nat.le", b, c), op("nat.lt", a, b)]), uses: "lt_of_lt_of_le" },
  { name: "`a <= b` and `b < c` give `a < c`", l: holds("lt_le", three, op("nat.lt", a, c), [op("nat.le", a, b), op("nat.lt", b, c)]), uses: "lt_of_le_of_lt" },
  { name: "`a < b` gives `a <= b`", l: holds("lt_is_le", three, op("nat.le", a, b), [op("nat.lt", a, b)]), uses: "le_of_lt" },
  { name: "`a === b` gives `a <= b`", l: holds("eq_is_le", three, op("nat.le", a, b), [op("nat.eq", a, b)]), uses: "le_of_eq" },
  { name: "`a < b` gives `a < b + 1`", l: holds("lt_is_lt_more", three, op("nat.lt", a, op("nat.add", lit(NAT, 1), b)), [op("nat.lt", a, b)]), uses: "lt_succ" },
  { name: "the claim and the conditions written the other way around", l: holds("ge_ge", three, op("nat.ge", c, a), [op("nat.ge", b, a), op("bool.not", op("nat.gt", b, c))]), uses: "le_trans" },
  { name: "conditions that are `!` of the opposite", l: holds("not_not", three, op("bool.not", op("nat.ge", a, c)), [op("bool.not", op("nat.lt", b, a)), op("bool.not", op("nat.le", c, b))]), uses: "lt_of_le_of_lt" },
])("a comparison follows from the law's own conditions: $name", async ({ l, uses }) => {
  const found = await proofsOf(l);
  expect(found.map((f) => f.law.name)).toEqual([l.name]);
  expect(found[0]!.how.uses).toContain(`N.Nat.lemma.${uses}`);
}, T);

test.concurrent.each([
  { name: "at most the high end", l: holds("clamp_is_at_most_hi", inRange, op("nat.le", clamped, hi), [op("nat.le", lo, hi)]) },
  { name: "at least the low end", l: holds("clamp_is_at_least_lo", inRange, op("nat.ge", clamped, lo), [op("nat.le", lo, hi)]) },
])("a clamped number is $name: the second condition is split inside the helper law about the first, and each is told the law's condition", async ({ l }) => {
  const found = await proofsOf(l);
  expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([[`${l.name}.helper1.helper1`, l.name], [`${l.name}.helper1`, l.name], [l.name, undefined]]);
  expect(found.map((f) => f.how.method)).toEqual(["cases", "cases", "computation"]);
}, T);

test.concurrent.each([
  { name: "between 0 and a high end", l: law("clamp_twice_from_zero", { x: NAT, hi: NAT }, of(clamp, of(clamp, x, lit(NAT, 0), hi), lit(NAT, 0), hi), of(clamp, x, lit(NAT, 0), hi), [], NAT), inner: ["N.Nat.lemma.lt_zero", "N.Nat.lemma.gt_self", "N.Nat.fact.gt_not_le"] },
  { name: "between any two ends in order", l: law("clamp_twice", inRange, of(clamp, clamped, lo, hi), clamped, [op("nat.le", lo, hi)], NAT), inner: ["N.Nat.fact.lt_not_le", "N.Nat.lemma.gt_self", "N.Nat.fact.gt_not_le"] },
])("clamping twice $name is clamping once: the inner clamp's conditions are split first, and only in the arm that waits on them", async ({ l, inner }) => {
  const found = await proofsOf(l);
  expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([[`${l.name}.helper1.helper1`, l.name], [`${l.name}.helper1`, l.name], [l.name, undefined]]);
  expect(found.map((f) => f.how.method)).toEqual(["cases", "cases", "computation"]);
  expect(found[0]!.how.uses).toEqual(inner);
  expect(found[0]!.law.params.find((p) => p.name === "e")?.type).toBe("{Cmp.is_gt(Nat.cmp(x, hi)) == b : Bool}");
}, T);

const twoSlots = { a: SLOT, b: SLOT };

test.concurrent.each([
  { name: "by a condition of the law that is a call, as Bend computes it once the slot is split", l: holds("a_real_slot_overlaps_itself", { a: SLOT }, of(overlaps, a, a), [op("bool.not", of(isEmpty, a))]), on: ["a"], uses: ["N.Nat.fact.le_not_lt"] },
  { name: "by a lemma each, that needs no fact", l: holds("a_span_contains_its_first", twoSlots, of(contains, of(spanOf, a, b), a)), on: ["a", "b"], uses: ["N.Nat.lemma.min_le_left", "N.Nat.lemma.le_max_left"] },
])("two comparisons put together with `&&` are settled in one attempt: $name", async ({ l, on, uses }) => {
  expect((await proofsOf(l)).map((f) => f.how)).toEqual([{ method: "cases", on, uses }]);
}, T);

const inSeats = op("nat.le", field("squad", "used"), field("squad", "seats"));
const staysInSeats = op("nat.le", usedAfterAdding, field("squad", "seats"));
const squadAndCount = { squad: SQUAD, count: NAT };

test.concurrent.each([
  { name: "in the claim", ...lawWithDefs("adding_never_passes_seats", squadAndCount, { v: "pick", cond: inSeats, yes: staysInSeats, no: lit(BOOL, true), at }, lit(BOOL, true), [], BOOL), helpers: [".helper1.helper1", ".helper1"] },
  { name: "as the law's own", ...lawWithDefs("adding_stays_in_seats", squadAndCount, staysInSeats, lit(BOOL, true), [inSeats], BOOL), helpers: [".helper1"] },
])("a condition with another inside it that is asked for nowhere else is split whole, with the law's condition $name", async ({ l, module, helpers }) => {
  expect((await proofsOf(l, module)).map((f) => f.law.name)).toEqual([...helpers.map((helper) => l.name + helper), l.name]);
}, T);

test.concurrent.each([
  { name: "no fact links the two", l: holds("unlinked", three, op("nat.le", a, c), [op("nat.le", a, b)]) },
  { name: "the facts link them the wrong way", l: holds("backwards", three, op("nat.le", c, a), [op("nat.le", a, b), op("nat.le", b, c)]) },
])("a comparison the facts don't give isn't found: $name", async ({ l }) => {
  const { found, attempts } = await search([l], LIMIT, undefined, natLemmas);
  expect(ownOf(found)).toEqual([]);
  expect(attempts).toBeLessThanOrEqual(LIMIT * OPEN_TURNS);
}, T);
