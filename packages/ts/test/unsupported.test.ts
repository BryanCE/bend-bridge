// Types that can't cross into Bend: the generator must report every one at
// once, with the exact message and a fix, and the build must write nothing.
import { describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bendBaseNames } from "@bend-bridge/core";
import { typesOf } from "./read.ts";
import { BEND, build, WORK, workCopy } from "./helpers.ts";

const FIXTURE = join(import.meta.dir, "fixtures", "unsupported");
const r = await typesOf(join(FIXTURE, "src", "types.ts"), bendBaseNames(BEND, FIXTURE));

describe("unsupported types", () => {

  test("every problem, in order, with its exact message", () => {
    expect(r.problems.map((p) => [p.where, p.problem])).toEqual([
      ["Customer", "class Customer instances can't cross yet"],
      ["Box.value", "a generic type parameter can't cross into Bend"],
      ["Everything.price", "plain `number` doesn't say which Bend number it is"],
      ["Everything.meta", "`any` can't cross into Bend"],
      ["Everything.payload", "`unknown` can't cross into Bend"],
      ["Everything.big", "bigint has no Bend type yet"],
      ["Everything.byId", "Map keys must be string (Bend maps are keyed by String), got number"],
      ["Everything.seen", "a Set has no Bend type yet"],
      ["Everything.ro", "ReadonlyMap isn't supported"],
      ["Everything.optTuple", "tuple EverythingOptTuple has optional or rest elements, so its length isn't fixed"],
      ["Everything.restTuple", "tuple EverythingRestTuple has optional or rest elements, so its length isn't fixed"],
      ["Everything.mixedIndex", "an object with both named fields and an index signature can't be one Bend type"],
      ["Everything.numIndex", "index signatures must be keyed by string (got number)"],
      ["Everything.onDone", "functions can't cross into Bend"],
      ["Everything.pending", "a Promise can't cross into Bend (Bend is pure)"],
      ["Everything.customer", "class Customer instances can't cross yet"],
      ["Everything.slug", "template literal types aren't supported yet"],
      ["Everything.id", "symbols can't cross into Bend"],
      ["Shape", "union Shape has no tag field, so its members can't be told apart reliably"],
      ["Mixed", "union Mixed mixes objects and primitives (or several primitive types)"],
    ]);
  });

  test("every problem comes with a fix", () => {
    for (const p of r.problems) expect(p.fix.length).toBeGreaterThan(10);
    expect(r.problems.find((p) => p.where === "Everything.price")!.fix).toContain("import { Nat, Int, U32, F32 } from \"@bend-bridge/ts\"");
  });

  test("the supported fields next to them are fine", () => {
    const where = new Set(r.problems.map((p) => p.where));
    for (const ok of ["ok", "tags", "scores", "pair", "boxed"]) expect([...where].some((w) => w.startsWith(`Everything.${ok}`))).toBe(false);
  });

  test("the build lists them all, exits 1 and writes nothing", () => {
    rmSync(join(FIXTURE, "bend"), { recursive: true, force: true });
    const b = build(FIXTURE);
    expect(b.code).toBe(1);
    expect(b.out).toContain("20 type(s) can't cross into Bend");
    expect(b.out).toContain("(nothing was written)");
    expect(existsSync(join(FIXTURE, "bend"))).toBe(false);
    expect(existsSync(join(FIXTURE, "src", "bend"))).toBe(false);
  });
});

test("a type TS itself can't resolve is reported, not guessed", async () => {
  const dir = join(WORK, "unresolved");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] }, include: ["src"] }));
  writeFileSync(join(dir, "src", "types.ts"), 'import type { Nat } from "./missing.ts";\nexport interface A { n: Nat }\n');
  const r = await typesOf(join(dir, "src", "types.ts"), new Set());
  expect(r.problems.map((p) => [p.where, p.problem])).toEqual([
    ["A.n", "this type could not be resolved (TypeScript reports an error here, e.g. a broken import)"],
  ]);
});

test("arithmetic in a proven function is refused, because JavaScript rounds where Bend doesn't", () => {
  const dir = workCopy("arithmetic");
  appendFileSync(join(dir, "src", "payments.ts"), '\nimport type { Nat } from "@bend-bridge/ts";\n/** @bend-ts */\nexport function add(a: Nat, b: Nat): Nat {\n  return a + b;\n}\n');
  const b = build(dir);
  expect(b.code).toBe(1);
  expect(b.out).toMatch(/- src\/payments\.ts:\d+\n {6}arithmetic \(`\+`\) isn't translated yet\n {6}fix: bend-ts doesn't prove arithmetic yet: JavaScript rounds past 2\^53 where Bend doesn't, so a law could pass and be false in your app\. Keep the arithmetic outside the proven function for now/);
  expect(existsSync(join(dir, "src", "bend"))).toBe(false);
}, 60_000);
