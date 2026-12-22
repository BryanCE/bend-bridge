// Every app under examples/ builds from a fresh copy, and every one of its laws is proven.
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { build, REPO, workCopy } from "./helpers.ts";

const apps = readdirSync(join(REPO, "examples"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

describe("every example builds with all its proofs", () => {
  test.each(apps)("%s", (app) => {
    const b = build(workCopy(`example-${app}`, app));
    expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK");
    expect(b.code).toBe(0);
  }, 900_000);
});
