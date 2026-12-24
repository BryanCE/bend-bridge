// The build stays fast: one example is built cold, then again with nothing changed, by a bend that
// notes each of its starts. The number of starts is the same on every machine, so its limit is tight;
// the times are only there to catch a build that is many times too slow.
import { expect, test } from "bun:test";
import { measureBuild, type MeasuredBuild } from "./checkout.ts";
import { REPO, workCopy } from "./helpers.ts";

/** What a build may take: bend starts, and seconds. */
type Limit = { readonly starts: number; readonly seconds: number };
const COLD: Limit = { starts: 12, seconds: 20 };
/** The one start asks bend its version: a new bend has to run every step again. */
const UNCHANGED: Limit = { starts: 1, seconds: 3 };

/** What `built` took past `limit`, a line each: the starts with what each one was for. */
const past = (built: MeasuredBuild, limit: Limit): string[] => [
  ...(built.bend.length > limit.starts ? [`bend started ${built.bend.length} times, and ${limit.starts} are allowed: ${built.bend.slice(0, limit.starts + 10).join("; ")}`] : []),
  ...(built.ms > limit.seconds * 1000 ? [`it took ${(built.ms / 1000).toFixed(1)} s, and ${limit.seconds} s are allowed (by step, in ms: ${JSON.stringify(built.steps)})`] : []),
];

const dir = workCopy("speed", "flags");

test("a cold build starts bend a few times, however many proofs it tries", async () => {
  const built = await measureBuild(REPO, dir);
  expect(built.out).toContain("bend-ts: done. ALL PROOFS CHECK");
  expect(built.code).toBe(0);
  expect(past(built, COLD)).toEqual([]);
}, 600_000);

test("a build with nothing changed asks bend its version, and nothing else", async () => {
  const built = await measureBuild(REPO, dir);
  expect(built.code).toBe(0);
  expect(built.bend).toEqual(["version"]);
  expect(past(built, UNCHANGED)).toEqual([]);
}, 600_000);
