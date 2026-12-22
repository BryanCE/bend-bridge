// Types that can't cross into Bend: the generator must report every one at
// once, with the exact message and a fix, and the build must write nothing.
import { describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bendBaseNames } from "@bend-bridge/core";
import { readProject, typesOf } from "./read.ts";
import { BEND, build, edit, WORK, workCopy } from "./helpers.ts";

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

test("an item by position, and a value by key, is refused where TypeScript hides that it can be absent", async () => {
  const dir = workCopy("unchecked-index");
  edit(join(dir, "tsconfig.json"), '"noEmit": true,', '"noEmit": true, "noUncheckedIndexedAccess": false,');
  const functions = [
    "by_index(ns: Nat[]): Nat { return ns[0]; }",
    "by_test(ns: Nat[]): Nat { return ns[0] === undefined ? 0 : ns[0]; }",
    "by_pattern(ns: Nat[]): Nat { const [first] = ns; return first; }",
    // The rest is always there, and \`at\` always says it may give undefined.
    "the_rest(ns: Nat[]): Nat[] { const [...rest] = ns; return rest; }",
    "by_method(ns: Nat[]): Nat | undefined { return ns.at(0); }",
    "by_key(stock: Record<string, Nat>, sku: string): Nat { return stock[sku]; }",
    // `get` always says it may give undefined.
    "by_get(limits: Map<string, Nat>, sku: string): Nat | undefined { return limits.get(sku); }",
  ];
  writeFileSync(join(dir, "src", "indexed.ts"), `import type { Nat } from "@bend-bridge/ts";\n${functions.map((f) => `/** @bend-ts */\nexport function ${f}\n`).join("")}`);
  const { fns, problems } = await readProject(dir);
  const hidden = (read: string, line: number) => ({ where: `src/indexed.ts:${line}`, problem: `\`${read}\` can be undefined, and TypeScript doesn't say so here`, fix: "turn on noUncheckedIndexedAccess in your tsconfig, or loop over the array with for...of" });
  expect(problems).toEqual([hidden("ns[0]", 3), hidden("ns[0]", 5), hidden("first", 7), { ...hidden("stock[sku]", 13), fix: "turn on noUncheckedIndexedAccess in your tsconfig" }]);
  expect(fns.map((f) => f.name)).toEqual(["the_rest", "by_method", "by_get", "step"]);
}, 60_000);

test("arithmetic that can pass what JavaScript holds exactly is refused", () => {
  const dir = workCopy("arithmetic");
  appendFileSync(join(dir, "src", "payments.ts"), '\nimport type { Nat } from "@bend-bridge/ts";\n/** @bend-ts */\nexport function times(a: Nat, b: Nat): Nat {\n  return a * b;\n}\n');
  const b = build(dir);
  expect(b.code).toBe(1);
  expect(b.out).toMatch(/- src\/payments\.ts:\d+\n {6}this can reach \d+, past 2\^53 - 1 \(9007199254740991\), where JavaScript stops being exact\n {6}fix: bound an operand first, e\.g\. if \(x <= 1000000\) \{ \.\.\. \}/);
  expect(existsSync(join(dir, "src", "bend"))).toBe(false);
}, 60_000);
