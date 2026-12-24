// Every app under examples/ builds from a fresh copy, and every one of its laws is proven but those listed here as open.
import { describe, expect, test } from "bun:test";
import { examplesOf } from "./checkout.ts";
import { buildBeside, REPO, workCopy } from "./helpers.ts";

/** True laws the proof search finds no proof for, by app. One that gets a proof fails this test until it is taken off. */
const OPEN: Readonly<Partial<Record<string, readonly string[]>>> = {
  notes: ["pinned_never_outnumber_notes"],
};

describe("every example builds, and only the laws listed as open have no proof", () => {
  // A build waits for its turn within this limit.
  test.concurrent.each(examplesOf(REPO))("%s", async (app) => {
    const b = await buildBeside(workCopy(`example-${app}`, app));
    const open = OPEN[app];
    expect(b.out).toContain(open ? `bend-ts: bend-ts couldn't find a proof for: ${open.join(", ")}\n` : "bend-ts: done. ALL PROOFS CHECK");
    expect(b.code).toBe(open ? 1 : 0);
  }, 3_600_000);
});
