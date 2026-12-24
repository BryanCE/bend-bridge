// Laws about a sorted list: what the insert does to the sorted rest it does to any list, and that is the helper law.
import { expect, test } from "bun:test";
import { printExpr } from "../../src/bend-term.ts";
import type { HostFn, K, Value } from "../../src/index.ts";
import { at, BOOL, freshestFirst, freshestOf, gate, JOB, jobCount, JOBS, lawWithDefs, LIMIT, listLemmas, lit, NAT, natLemmas, NATS, of, op, OPEN_TURNS, ownOf, PROVEN, rising, search, STRING, T, v } from "./fixtures.ts";

const lemmas = [...natLemmas, ...listLemmas];
/** The law that `sort` of a list of `item` is as long as the list. */
const keepsLength = (name: string, sort: HostFn, list: K, item: K) => {
  const count = (of: Value): Value => ({ v: "over", how: "count", list: of, k: item, at });
  return lawWithDefs(name, { xs: list }, count(of(sort, v("xs"))), count(v("xs")), [], NAT);
};

test.concurrent.each([
  { name: "records by a number", ...keepsLength("sorted_jobs", freshestFirst, JOBS, JOB), item: "T.Job", insert: "P.freshestFirst.insert_a(xs_head, v)" },
  { name: "numbers", ...keepsLength("sorted_numbers", rising, NATS, NAT), item: "Nat", insert: "P.rising.insert_a(xs_head, v)" },
])("a sorted list is as long as the list: found with a helper law about the insert, for any list in place of the sorted rest: $name", async ({ l, module, item, insert }) => {
  const { found, open } = await search([l], LIMIT, module, lemmas);
  expect(open.map((o) => o.output)).toEqual([]);
  // The insert's own condition is split inside the helper law, which is found by induction on the new list.
  expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([[`${l.name}.helper1.helper1`, l.name], [`${l.name}.helper1`, l.name], [l.name, undefined]]);
  expect(found.map((f) => f.how.method)).toEqual(["cases", "induction", "induction"]);
  const { law } = found[1]!;
  expect(law.params).toEqual([{ name: "v", type: `List<&2, ${item}>` }, { name: "xs_head", type: item }]);
  expect([printExpr(law.lhs), printExpr(law.rhs)]).toEqual([`List.length(&2, ${item}, ${insert})`, `1n+List.length(&2, ${item}, v)`]);
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

test.concurrent("a filtered, sorted list is no longer than the list: the insert's helper law is an inequality, from the bound the law gives of the rest", async () => {
  const { l, module } = lawWithDefs("freshest_of", { jobs: JOBS, id: STRING }, op("nat.le", jobCount(of(freshestOf, v("jobs"), v("id"))), jobCount(v("jobs"))), lit(BOOL, true), [], BOOL);
  const { found, open } = await search([l], LIMIT, module, lemmas);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => f.law.name)).toEqual([".helper1.helper1.helper1", ".helper1.helper1", ".helper1", ""].map((helper) => l.name + helper));
  const { law } = found[1]!;
  expect(printExpr(law.lhs)).toMatch(/^Cmp\.is_le\(Nat\.cmp\(List\.length\(&2, T\.Job, P\.freshestFirst\.insert_a\(.*, v\)\), 1n\+List\.length\(&2, T\.Job, v\)\)\)$/);
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

test.concurrent("a law true of the sorted rest and false of any other list stays open, inside the limit of its own turn and its helper laws'", async () => {
  const { l, module } = lawWithDefs("sorting_twice", { xs: NATS }, of(rising, of(rising, v("xs"))), of(rising, v("xs")), [], NATS);
  const { found, open, attempts } = await search([l], LIMIT, module, lemmas);
  expect(ownOf(found)).toEqual([]);
  expect(open.map((o) => o.law)).toEqual([l]);
  expect(attempts).toBeLessThanOrEqual(LIMIT * OPEN_TURNS);
}, T);
