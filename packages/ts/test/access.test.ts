// End to end, on fresh copies of examples/access: plain TypeScript with laws beside it, no Bend written
// by hand and only "prove" in the config. The build proves every law, and stops when the code breaks one.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BuildReport } from "../src/generator/report.ts";
import { buildBeside, copyOf, edit, generated, workCopy } from "./helpers.ts";

const T = { timeout: 600_000 };

type Place = { readonly name: string; readonly at: string };

/** Each match of `declaration` in the copy's `files`, by the name it captures, with the file and line it is on. */
const declared = (dir: string, files: readonly string[], declaration: RegExp): Place[] =>
  files.flatMap((file) =>
    readFileSync(join(dir, file), "utf8").split("\n").flatMap((line, i) => {
      const name = declaration.exec(line)?.[1];
      return name === undefined ? [] : [{ name, at: `${file}:${i + 1}` }];
    }),
  );

const lawsIn = (dir: string): Place[] => declared(dir, ["src/access.laws.ts", "src/orders.laws.ts"], /^export const (\w+) = law\(/);
/** Every function in the example is selected: by its tag in access.ts, by "prove" in orders.ts. */
const functionsIn = (dir: string): Place[] => declared(dir, ["src/access.ts", "src/orders.ts"], /^export function (\w+)\(/);

const placeOf = ({ name, at }: Place): Place => ({ name, at });

describe("the access example", () => {
  const dir = workCopy("access", "access");
  const laws = lawsIn(dir);
  const functions = functionsIn(dir);
  const building = buildBeside(dir);
  const report = (): BuildReport => JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as BuildReport;

  test.concurrent("the build finds a proof of every law in the laws files", async () => {
    const b = await building;
    expect(b.out).toContain("ALL PROOFS CHECK");
    expect(b.code).toBe(0);
    expect(laws.length).toBeGreaterThan(0);
    expect(b.out).toMatch(new RegExp(`proving ${laws.length} law\\(s\\) with Bend \\S+: ${laws.length} found by bend-ts, 0 from `));
    expect(report().laws.map(placeOf)).toEqual(laws);
    expect(report().laws.filter((l) => l.proof.by !== "bend-ts")).toEqual([]);
  }, T);

  test.concurrent("it needs no bend/ folder, and generates under bend-ts/", async () => {
    await building;
    expect(existsSync(join(dir, "bend"))).toBe(false);
    const files = Object.keys(generated(dir));
    for (const f of ["proven-ts.bend", "laws-ts.bend", "proofs-ts.bend", "proven.mjs", "proven.gen.ts"]) expect(files).toContain(`bend-ts/${f}`);
    expect(files.filter((f) => !f.startsWith("bend-ts/")).toSorted()).toEqual(["bend-ts.lock.json", "bend-ts.report.json"]);
  }, T);

  test.concurrent("the report names each selected function, and each comparison agrees on every input", async () => {
    const b = await building;
    expect(functions.length).toBeGreaterThan(0);
    expect(report().functions.map(placeOf)).toEqual(functions);
    for (const { name, at, compared } of report().functions) {
      expect(b.out).toContain(`\n${name} (${at})\n`);
      expect(compared.cases).toBeGreaterThan(0);
      expect({ name, reading: compared.reading }).toEqual({ name, reading: compared.cases });
      // The translation can't run on inputs past compiled Bend's whole-number limit; it agrees on every other one.
      expect({ name, compared: compared.agreed + compared.beyondBend }).toEqual({ name, compared: compared.cases });
      expect(compared.agreed).toBeGreaterThan(0);
    }
    const lines = b.out.split("\n").filter((l) => l.startsWith("  compared with "));
    expect(lines).toHaveLength(2 * functions.length);
  }, T);

  test.concurrent("letting a shipped order be cancelled fails the build, naming the laws it breaks, and writes nothing", async () => {
    await building;
    const changed = copyOf(dir, "access-cancelled");
    const before = generated(changed);
    edit(
      join(changed, "src/orders.ts"),
      `    case "shipped":\n    case "cancelled":\n`,
      `    case "shipped":\n      if (event.type === "cancel") return { status: "cancelled" }; return state;\n    case "cancelled":\n`,
    );
    const broken = await buildBeside(changed);
    expect(broken.code).toBe(1);
    const named = laws.filter((l) => broken.out.includes(`  - ${l.name} (${l.at}): `)).map((l) => l.name);
    expect(named).toEqual(["final_order_ignores_events", "shipped_total_never_changes"]);
    expect(generated(changed)).toEqual(before);
  }, T);
});

describe("the access example with a gap", () => {
  test.concurrent("a law that calls a function without its tag fails the build", async () => {
    const dir = workCopy("access-untagged", "access");
    edit(join(dir, "src/access.ts"), "its role allows the action.\n * @bend-ts\n", "its role allows the action.\n");
    const b = await buildBeside(dir);
    expect(b.code).toBe(1);
    expect(b.out).toContain("law no_grant_is_denied calls decide, which isn't selected for proving");
    expect(generated(dir)).toEqual({});
  }, T);

  test.concurrent("a selected function no law is about fails the build", async () => {
    const dir = workCopy("access-no-law", "access");
    const file = join(dir, "src/orders.laws.ts");
    edit(file, `export const order_at_the_limit_is_small = law((limit: Nat) => eq(tier(limit, limit), "small"));\n`, "");
    edit(file, " tier,", "");
    const b = await buildBeside(dir);
    expect(b.code).toBe(1);
    expect(b.out).toContain("tier has no law, so nothing about it would be proven");
    expect(generated(dir)).toEqual({});
  }, T);
});
