// Laws stuck on a list, or on what a call gives: a job queue that starts, finishes and counts its jobs.
import { expect, test } from "bun:test";
import type { Value } from "../../src/index.ts";
import { at, field, finish, gate, hasRoom, JOBS, listLemmas, LIMIT, lawWithDefs, make, NAT, natLemmas, of, op, OUTCOME, PROVEN, QUEUE, search, size, start, STRING, T, v } from "./fixtures.ts";

const queue = v("queue");
const lemmas = [...natLemmas, ...listLemmas];
const succeeded = make(OUTCOME, "true");
const failedOf = (of: Value): Value => ({ v: "field", of, field: "failed", at });

const A = lawWithDefs("a_full_queue_starts_nothing", { queue: QUEUE }, of(start, queue), queue, [op("bool.not", of(hasRoom, queue))], QUEUE);
const B = lawWithDefs("a_success_keeps_the_failed", { queue: QUEUE, id: STRING }, failedOf(of(finish, queue, v("id"), succeeded)), field("queue", "failed"), [], JOBS);
const C = lawWithDefs("starting_keeps_the_size", { queue: QUEUE }, of(size, of(start, queue)), of(size, queue), [], NAT);

test.each([{ name: "A", ...A }, { name: "B", ...B }, { name: "C", ...C }])("probe $name", ({ l, module }) => {
  const tried: string[] = [];
  const r = search([l], LIMIT, module, lemmas, undefined, tried);
  console.log(r.attempts, r.found.map((f) => [f.law.name, f.law.params, f.body.join("\n"), f.how]));
  for (const x of r.open) console.log(x.output);
  if (r.open.length) console.log(tried.join("\n---\n"));
  expect(r.open).toEqual([]);
  expect(gate([l], r.found, module)).toBe(PROVEN);
}, T);
