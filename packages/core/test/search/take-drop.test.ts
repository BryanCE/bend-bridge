// Laws about a list cut in two with `slice`: found with the list lemmas about `take` and `drop`.
import { expect, test } from "bun:test";
import type { BendLaw, Value } from "../../src/index.ts";
import { at, BOOL, EVENT, EVENTS, gate, law, LIMIT, listLemmas, lit, NAT, natLemmas, of, op, PROVEN, replay, search, STATE, T, v } from "./fixtures.ts";

const [events, n] = [v("events"), v("n")];
const start = lit(NAT, 0);
/** `events.slice(0, n)`. */
const firstOnes: Value = { v: "slice", list: events, from: start, to: n, at };
/** `[...events.slice(0, n), ...events.slice(n)]`. */
const cutAndJoined: Value = { v: "join", k: EVENT, parts: [firstOnes, { v: "slice", list: events, from: n, at }], at };
const lengthOf = (list: Value): Value => ({ v: "over", how: "count", list, k: EVENT, at });

const replayedInTwo = law("replayed_in_two", { events: EVENTS, start: STATE, n: NAT }, of(replay, cutAndJoined, v("start")), of(replay, events, v("start")));
const partIsNoLonger = law("a_part_is_no_longer", { events: EVENTS, n: NAT }, op("nat.le", lengthOf(firstOnes), lengthOf(events)), lit(BOOL, true), [], BOOL);

test.each<{ name: string; l: BendLaw; uses: readonly string[] }>([
  { name: "a list cut in two and joined again replays as the list", l: replayedInTwo, uses: ["E.List.lemma.drop_zero", "E.List.lemma.take_append_drop"] },
  { name: "the first items are no more than the list has", l: partIsNoLonger, uses: ["E.List.lemma.drop_zero", "E.List.lemma.length_take", "N.Nat.lemma.min_le_right"] },
])("$name: found by rewriting, with no induction", async ({ l, uses }) => {
  const { found, open, refuted } = await search([l], LIMIT, undefined, [...natLemmas, ...listLemmas]);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(refuted).toEqual([]);
  expect(found.map((f) => f.how)).toEqual([{ method: "computation", on: [], uses }]);
  expect(await gate([l], found)).toBe(PROVEN);
}, T);
