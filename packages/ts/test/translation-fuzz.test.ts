// A few random functions of a fixed seed, translated and compared. bench/fuzz.ts runs many more.
import { expect, test } from "bun:test";
import { fuzz } from "./translation-fuzz.ts";

const FUNCTIONS = 24;
/** Changed only on purpose: a new seed is a new test. */
const SEED = 1;

test("random functions do the same as TypeScript, as core's reading and as compiled Bend", async () => {
  const { counted, wrong } = await fuzz(FUNCTIONS, SEED);
  expect(wrong).toEqual([]);
  // With most of them refused, the test would pass by testing little.
  expect(counted.agrees).toBeGreaterThanOrEqual(FUNCTIONS / 2);
}, 600_000);
