// Every app under cases/ts does what its expect.json says: see cases/README.md.
import { describe, expect, test } from "bun:test";
import { cpSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { buildBeside, REPO, workCopy } from "./helpers.ts";

type Expected = { readonly expect: "pass" | "refuse" | "false-law"; readonly says?: string; readonly why: string };

const CASES = join(REPO, "cases", "ts");
const PASSED = "bend-ts: done. ALL PROOFS CHECK";

/** A project with the app of `name` as its only source. */
const projectOfCase = (name: string): string => {
  const dir = workCopy(name, "access");
  rmSync(join(dir, "src"), { recursive: true, force: true });
  cpSync(join(CASES, name), dir, { recursive: true });
  return dir;
};

describe("the cases every version of the compiler must get right", () => {
  test.concurrent.each(readdirSync(CASES).sort())("%s", async (name) => {
    const { expect: wanted, says, why } = JSON.parse(readFileSync(join(CASES, name, "expect.json"), "utf8")) as Expected;
    const { code, out } = await buildBeside(projectOfCase(name));
    const did = out.includes(PASSED) && code === 0 ? "pass" : "fail";
    expect({ did, why, out: did === (wanted === "pass" ? "pass" : "fail") ? "" : out }).toEqual({ did: wanted === "pass" ? "pass" : "fail", why, out: "" });
    if (says !== undefined) expect(out).toContain(says);
  }, 600_000);
});
