// Laws stuck on a list, or on what a call gives, about a job queue: a list is split into empty and one with a first item, and a call's result into its cases.
import { expect, test } from "bun:test";
import type { BendLaw, Value } from "../../src/index.ts";
import { at, field, finish, gate, hasRoom, JOB, jobCount, JOBS, lawWithDefs, LIMIT, listLemmas, lit, make, type Module, NAT, natLemmas, of, op, OUTCOME, PROVEN, QUEUE, search, size, start, STRING, T, v } from "./fixtures.ts";

const queue = v("queue");
const failed = field("queue", "failed");
const failedOf = (of: Value): Value => ({ v: "field", of, field: "failed", at });
const succeeded = make(OUTCOME, "true");
const searchQueue = (l: BendLaw, module: Module) => search([l], LIMIT, module, [...natLemmas, ...listLemmas]);

const fullStartsNothing = lawWithDefs("a_full_queue_starts_nothing", { queue: QUEUE }, of(start, queue), queue, [op("bool.not", of(hasRoom, queue))], QUEUE);
const successKeepsFailed = lawWithDefs("a_success_keeps_the_failed", { queue: QUEUE, id: STRING }, failedOf(of(finish, queue, v("id"), succeeded)), failed, [], JOBS);
const sizeStays = lawWithDefs("starting_keeps_the_size", { queue: QUEUE }, of(size, of(start, queue)), of(size, queue), [], NAT);
const noFailed: Value = { v: "list", k: JOB, items: [], at };
const noneIsEmpty = lawWithDefs("a_count_of_none_is_empty", { queue: QUEUE }, failed, noFailed, [op("nat.eq", jobCount(failed), lit(NAT, 0))], JOBS);

test.concurrent("a list field whose first item and rest the goal reads is split where the goal waits on it, and its first item opened", async () => {
  const { l, module } = fullStartsNothing;
  const { found, open } = await searchQueue(l, module);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => f.how)).toEqual([{ method: "cases", on: ["queue", "queue.waiting"], uses: [] }]);
  const lines = found[0]!.body.map((line) => line.trim());
  expect(lines).toContain("case Nil{}: {==}");
  expect(lines).toContain("case Con{queue_waiting_head, +queue_waiting_tail}:");
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

test.concurrent("a goal that waits on the job a helper finds is split on whether there is one, and each side is told which", async () => {
  const { l, module } = successKeepsFailed;
  const { found, open } = await searchQueue(l, module);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([[`${l.name}.helper1`, l.name], [l.name, undefined]]);
  const [helper] = found;
  expect(helper!.law.params[0]).toEqual({ name: "b", type: "Maybe<&2, T.Job>" });
  expect(helper!.law.params.at(-1)).toEqual({ name: "e", type: "{P.finish.find_j(queue_running, id, Unit{}) == b : Maybe<&2, T.Job>}" });
  expect(helper!.how).toEqual({ method: "cases", on: ["b"], uses: [] });
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

test.concurrent("a list whose length a condition compares with a number written out is split, and its side with an item refuted", async () => {
  const { l, module } = noneIsEmpty;
  const { found, open } = await searchQueue(l, module);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => f.how)).toEqual([{ method: "cases", on: ["queue", "queue.failed"], uses: [] }]);
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

test.concurrent("a law whose sides are the same once two list lemmas simplify the goal and its sum is sorted is found, all of it in one arm", async () => {
  const { l, module } = sizeStays;
  const { found, open } = await searchQueue(l, module);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.at(-1)!.law).toEqual(l);
  for (const lemma of ["drop_zero", "length_append"]) expect(found[0]!.how.uses).toContain(`E.List.lemma.${lemma}`);
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);
