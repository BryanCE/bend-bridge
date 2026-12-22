// Types that can't cross into Bend: the generator must report every one at
// once, with the exact message and a fix, and the build must write nothing.
import { describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bendBaseNames, type TypeSet } from "@bend-bridge/core";
import { read, readProject, typesOf } from "./read.ts";
import { BEND, build, edit, WORK, workCopy } from "./helpers.ts";

const FIXTURE = join(import.meta.dir, "fixtures", "unsupported");
const r = await typesOf(join(FIXTURE, "src", "types.ts"), bendBaseNames(BEND, FIXTURE));

describe("unsupported types", () => {

  test("every problem, in order, with its exact message", () => {
    expect(r.problems.map((p) => [p.where, p.problem])).toEqual([
      ["Customer", "class Customer instances can't cross yet"],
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
    expect(b.out).toContain("19 type(s) can't cross into Bend");
    expect(b.out).toContain("(nothing was written)");
    expect(existsSync(join(FIXTURE, "bend"))).toBe(false);
    expect(existsSync(join(FIXTURE, "src", "bend"))).toBe(false);
  });
});

/** The type set of a project that is only this types file. */
const typesIn = (name: string, text: string): Promise<TypeSet> => {
  const dir = join(WORK, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] }, include: ["src"] }));
  writeFileSync(join(dir, "src", "types.ts"), text);
  return typesOf(join(dir, "src", "types.ts"), new Set());
};

test("a type TS itself can't resolve is reported, not guessed", async () => {
  const { problems } = await typesIn("unresolved", 'import type { Nat } from "./missing.ts";\nexport interface A { n: Nat }\n');
  expect(problems.map((p) => [p.where, p.problem])).toEqual([
    ["A.n", "this type could not be resolved (TypeScript reports an error here, e.g. a broken import)"],
  ]);
});

test("a generic type is no problem on its own, and is read where a type uses it", async () => {
  const BOX = "export type Box<T> = { value: T };\n";
  const alone = await typesIn("generic-alone", BOX);
  expect([alone.problems, alone.decls]).toEqual([[], []]);
  const used = await typesIn("generic-used", `${BOX}export interface Shelf { boxed: Box<string> }\n`);
  expect(used.problems).toEqual([]);
  const fields = (name: string): unknown => {
    const d = used.decls.find((x) => x.name === name);
    return d?.kind === "record" ? d.fields.map((f) => [f.ts, f.type]) : undefined;
  };
  expect(used.decls.map((d) => d.name).sort()).toEqual(["BoxString", "Shelf"]);
  expect([fields("Shelf"), fields("BoxString")]).toEqual([[["boxed", { k: "ref", name: "BoxString" }]], [["value", { k: "string" }]]]);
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

test("a constant table or list that isn't literals all the way, or lacks an entry, is refused", async () => {
  const PARAMETER = "pass it in as a parameter";
  const notLiteral = (name: string) => `\`${name}\` is a top-level constant, and its value isn't a number, string or boolean literal`;
  const cases: readonly (readonly [code: string, problem: string, fix: string])[] = [
    ["return SEATS[plan];", 'SEATS has no entry for "team"', "add the entry"],
    ["return FEW[plan];", 'FEW has no entry for "pro", "team"', "add the entries"],
    ["return MIXED[plan] === 1 ? 1 : 2;", "one side of this `MIXED[plan]` is a Nat, and the other is a string", "give both sides the same type"],
    ["return FULL[name];", "`name` is a string, and FULL is read by one of its own keys", "give the key a union of string literals as its type"],
    ["return FULL[sought];", "`sought` may be undefined here", "test it in its own if first, e.g. `if (sought === undefined) return ...`, and use it after that"],
    ["return CALLED.pro;", notLiteral("CALLED"), PARAMETER],
    ["return CALLED[plan];", notLiteral("CALLED"), PARAMETER],
    ["return READS.pro;", notLiteral("READS"), PARAMETER],
    ["return LOOSE.free;", notLiteral("LOOSE"), PARAMETER],
    ["return SPREAD.free;", notLiteral("SPREAD"), PARAMETER],
    ["return LIST.length;", notLiteral("LIST"), PARAMETER],
    ["return LOOSE_LIST.length;", notLiteral("LOOSE_LIST"), PARAMETER],
    ["return ITSELF.length;", notLiteral("ITSELF"), PARAMETER],
    ["return PAID.includes(size) ? 1 : 2;", "`includes` compares a Plan with a Size", "compare two values of the same type"],
  ];
  const constants = `
let changing = 5;
const SEATS = { free: 1, pro: 5 } as const;
const FEW = { free: 1 } as const;
const MIXED = { free: 1, pro: "five", team: "six" } as const;
const FULL = { free: 1, pro: 5, team: 25 } as const;
const CALLED: Record<Plan, Nat> = { free: 1, pro: Math.max(1, 2), team: 25 };
const READS = { free: 1, pro: changing } as const;
const LOOSE = { free: 1 };
const SPREAD = { ...FULL } as const;
const LIST: readonly Nat[] = [1, changing];
const LOOSE_LIST = [1, 2];
const ITSELF: readonly unknown[] = [ITSELF];
const PAID: readonly Plan[] = ["pro", "team"];
`;
  const { problems, fns } = await read(
    { file: "tables", imports: `import type { Nat } from "@bend-bridge/ts";\nimport type { Plan, Size } from "./types.ts";\n${constants}`, types: '\nexport type Plan = "free" | "pro" | "team";\nexport type Size = "large" | "small";\n' },
    "unsupported-tables",
    cases.map(([code], i) => `export function f${i}(plan: Plan, size: Size, name: string, sought?: Plan): Nat { ${code} }\n`).join(""),
  );
  expect(problems.map((p) => [p.problem, p.fix])).toEqual(cases.map(([, problem, fix]) => [problem, fix]));
  expect(fns.map((f) => f.name)).toEqual(["step"]);
}, 60_000);

test("arithmetic that can pass what JavaScript holds exactly is refused", () => {
  const dir = workCopy("arithmetic");
  appendFileSync(join(dir, "src", "payments.ts"), '\nimport type { Nat } from "@bend-bridge/ts";\n/** @bend-ts */\nexport function times(a: Nat, b: Nat): Nat {\n  return a * b;\n}\n');
  const b = build(dir);
  expect(b.code).toBe(1);
  expect(b.out).toMatch(/- src\/payments\.ts:\d+\n {6}this can reach \d+, past 2\^53 - 1 \(9007199254740991\), where JavaScript stops being exact\n {6}fix: bound an operand first, e\.g\. if \(x <= 1000000\) \{ \.\.\. \}/);
  expect(existsSync(join(dir, "src", "bend"))).toBe(false);
}, 60_000);
