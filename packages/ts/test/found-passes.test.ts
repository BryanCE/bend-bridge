// Builds and checks that pass, and must not. Each test is one mistake found by building the smallest project that shows it.
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Run } from "./checkout.ts";
import { build, cli, edit, workCopy } from "./helpers.ts";

const T = 240_000;
const NUMBERS = 'import type { Nat } from "@bend-bridge/ts";\n';
const KIT = 'import { eq, law, type Nat } from "@bend-bridge/ts";\n';
const F = `${NUMBERS}export function f(n: Nat): Nat { return n; }\n`;
const F_LAW = `${KIT}import { f } from "./a.ts";\nexport const gives_it_back = law((n: Nat) => eq(f(n), n));\n`;

/** A project with these files alone, by path, that proves src/a.ts unless they hold a config. */
const project = (name: string, files: Readonly<Record<string, string>>): string => {
  const dir = workCopy(name, "access");
  rmSync(join(dir, "src"), { recursive: true });
  for (const [path, text] of Object.entries({ "bend-ts.json": '{ "prove": ["src/a.ts"] }\n', ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
};

const passes = (r: Run): void => {
  expect(r.out).toContain("ALL PROOFS CHECK");
  expect(r.code).toBe(0);
};

describe("a law that is false of the TypeScript", () => {
  test("a record has the keys every object inherits, so `key in {}` and `{}[key]` aren't always absent", async () => {
    const dir = project("inherited-keys", {
      "src/a.ts": `${NUMBERS}export function has(stock: Record<string, Nat>, sku: string): boolean { return sku in stock; }\nexport function count(stock: Record<string, Nat>, sku: string): Nat { return stock[sku] ?? 0; }\n`,
      "src/a.laws.ts": `${KIT}import { count, has } from "./a.ts";\nexport const nothing_in_none = law((sku: string) => eq(has({}, sku), false));\nexport const none_of_none = law((sku: string) => eq(count({}, sku), 0));\n`,
    });
    const { has, count } = (await import(join(dir, "src", "a.ts"))) as { has: (stock: object, sku: string) => unknown; count: (stock: object, sku: string) => unknown };
    // Both laws are false.
    expect(has({}, "toString")).toBe(true);
    expect(count({}, "toString")).not.toBe(0);
    expect(build(dir).code).toBe(1);
  }, T);

  test("a record read under Object.hasOwn finds only its own keys, and builds", () => {
    const dir = project("own-keys", {
      "src/a.ts": `${NUMBERS}export function has(stock: Record<string, Nat>, sku: string): boolean { return Object.hasOwn(stock, sku); }
export function count(stock: Record<string, Nat>, sku: string): Nat { return Object.hasOwn(stock, sku) ? stock[sku]! : 0; }
export function some(stock: Record<string, Nat>, sku: string): boolean { return Object.hasOwn(stock, sku) && stock[sku]! > 0; }
export function held(stock: Record<string, Nat>, sku: string): Nat { if (!Object.hasOwn(stock, sku)) return 0; return stock[sku]!; }\n`,
      "src/a.laws.ts": `${KIT}import { count, has, held, some } from "./a.ts";
export const nothing_in_none = law((sku: string) => eq(has({}, sku), false));
export const none_of_none = law((sku: string) => eq(count({}, sku), 0));
export const some_of_none = law((sku: string) => eq(some({}, sku), false));
export const held_of_none = law((sku: string) => eq(held({}, sku), 0));\n`,
    });
    passes(build(dir));
  }, T);

  test("a table with null in it, one that leaves entries out, and an `as const` list read as JavaScript has them, and build", () => {
    const dir = project("constants-in-full", {
      "src/a.ts": `${NUMBERS}export type Plan = "free" | "pro" | "team";
const UNDER: Readonly<Record<Plan, Plan | null>> = { free: null, pro: "free", team: "pro" };
const EXTRA: Readonly<Partial<Record<Plan, Nat>>> = { pro: 5 };
const PAID = ["pro", "team"] as const;
const STEPS = [10, 20, 40] as const;
export function under(plan: Plan): Plan | null { return UNDER[plan]; }
export function extra(plan: Plan): Nat { return EXTRA[plan] ?? 0; }
export function free_extra(): Nat { return EXTRA.free ?? 1; }
export function paid_plans(): Nat { return PAID.length; }
export function is_paid(plan: Plan): boolean { for (const paid of PAID) if (paid === plan) return true; return false; }
export function some_paid(plan: Plan): boolean { return PAID.some((paid) => plan === paid); }
export function all_steps(): Nat { let sum: Nat = 0; for (const step of STEPS) sum += step; return sum; }
export function first_step(): Nat { return STEPS[0]; }\n`,
      "src/a.laws.ts": `import { eq, law } from "@bend-bridge/ts";
import { all_steps, extra, first_step, free_extra, is_paid, paid_plans, some_paid, under } from "./a.ts";
export const nothing_under_free = law(() => eq(under("free"), null));
export const free_under_pro = law(() => eq(under("pro"), "free"));
export const free_has_none = law(() => eq(extra("free"), 0));
export const pro_has_five = law(() => eq(extra("pro"), 5));
export const none_is_left_out = law(() => eq(free_extra(), 1));
export const two_are_paid = law(() => eq(paid_plans(), 2));
export const free_is_not = law(() => eq(is_paid("free"), false));
export const team_is = law(() => eq(is_paid("team"), true));
export const pro_is_one = law(() => eq(some_paid("pro"), true));
export const free_is_none = law(() => eq(some_paid("free"), false));
export const steps_add_up = law(() => eq(all_steps(), 70));
export const ten_is_first = law(() => eq(first_step(), 10));\n`,
    });
    passes(build(dir));
  }, T);

  test("a typed top-level object or array that the app changes is no constant", async () => {
    const dir = project("changed-constant", {
      "bend-ts.json": "{}\n",
      "src/a.ts": `${NUMBERS}const LIMITS: { top: Nat } = { top: 10 };\nexport function raise(): void { LIMITS.top = 20; }\n/** @bend-ts */\nexport function capped(n: Nat): Nat { return n > LIMITS.top ? LIMITS.top : n; }\n`,
      "src/a.laws.ts": `${KIT}import { capped } from "./a.ts";\nexport const fifteen_is_capped = law(() => eq(capped(15), 10));\n`,
    });
    const { raise, capped } = (await import(join(dir, "src", "a.ts"))) as { raise: () => void; capped: (n: number) => number };
    raise();
    expect(capped(15)).toBe(15);
    expect(build(dir).code).toBe(1);
  }, T);
});

describe("what the developer wrote is proven or refused, never left out", () => {
  const forms: readonly (readonly [string, string])[] = [
    ["a default export", "export default law((n: Nat) => eq(f(n), n + 1));"],
    ["an entry of an object", "export const all = { wrong: law((n: Nat) => eq(f(n), n + 1)) };"],
    ["parentheses", "export const wrong = (law((n: Nat) => eq(f(n), n + 1)));"],
    ["the package's namespace", 'import * as B from "@bend-bridge/ts";\nexport const wrong = B.law((n: Nat) => B.eq(f(n), n + 1));'],
    ["another name for law", "const claim = law;\nexport const wrong = claim((n: Nat) => eq(f(n), n + 1));"],
    ["an entry of an array", "export const all = [law((n: Nat) => eq(f(n), n + 1))];"],
    ["`law` given to `map`", "export const all = [(n: Nat) => eq(f(n), n + 1)].map(law);"],
    ["a module of the app's that exports law again", 'import { law as claim } from "./kit.ts";\nexport const wrong = claim((n: Nat) => eq(f(n), n + 1));'],
  ];
  for (const [i, [how, text]] of forms.entries())
    test(`a false law written with ${how}`, () => {
      const dir = project(`left-out-law-${i}`, { "src/a.ts": F, "src/kit.ts": 'export { law } from "@bend-bridge/ts";\n', "src/a.laws.ts": `${F_LAW}${text}\n` });
      expect(build(dir).code).toBe(1);
    }, T);

  const exported: readonly (readonly [string, string])[] = [
    ["a function expression", "export const g = function (n: Nat): Nat { return n + 1; };"],
    ["an arrow in parentheses", "export const g = ((n: Nat): Nat => n + 1);"],
    ["a function exported as the default by its name", "function g(n: Nat): Nat { return n + 1; }\nexport default g;"],
    ["a function exported from another file", 'export { g } from "./b.ts";'],
  ];
  for (const [i, [how, text]] of exported.entries())
    test(`${how} in a file "prove" lists, with no law`, () => {
      const dir = project(`left-out-function-${i}`, { "src/a.ts": `${F}${text}\n`, "src/b.ts": `${NUMBERS}export function g(n: Nat): Nat { return n + 1; }\n`, "src/a.laws.ts": F_LAW });
      expect(build(dir).code).toBe(1);
    }, T);

  test("a file in a folder \"prove\" lists, which tsconfig.json leaves out", () => {
    const dir = project("left-out-file", { "bend-ts.json": '{ "prove": ["src/pay/**"] }\n', "src/pay/a.ts": F, "src/pay/b.ts": F.replace(" f(", " g("), "src/pay/a.laws.ts": F_LAW });
    edit(join(dir, "tsconfig.json"), '"include": ["src"]', '"include": ["src"], "exclude": ["src/pay/b.ts"]');
    expect(build(dir).code).toBe(1);
  }, T);

  test("a laws file that tsconfig.json leaves out, beside no function that is proven", () => {
    const dir = project("left-out-laws", { "src/a.ts": F, "src/a.laws.ts": F_LAW, "laws/more.laws.ts": F_LAW.replace("./a.ts", "../src/a.ts") });
    const b = build(dir);
    expect(b.out).toContain("laws/more.laws.ts\n      your tsconfig.json leaves this file out, so its laws aren't read");
    expect(b.code).toBe(1);
  }, T);

  test("a tagged function and a law in files that tsconfig.json leaves out, beside a test that only calls the app", () => {
    const dir = project("left-out-tag", {
      "src/a.ts": F,
      "src/a.laws.ts": F_LAW,
      "lib/b.ts": F.replace("export", "/** @bend-ts */\nexport").replace(" f(", " g("),
      "lib/c.ts": F_LAW.replace("law, ", "law as rule, ").replace("= law(", "= rule(").replace("./a.ts", "../src/a.ts"),
      "test/a.test.ts": 'import { f } from "../src/a.ts";\nif (f(1) !== 1) throw new Error("f");\n',
    });
    const b = build(dir);
    expect(b.out).toContain("lib/b.ts:3\n      your tsconfig.json leaves this file out, so what it tags @bend-ts isn't proven");
    expect(b.out).toContain("lib/c.ts:1\n      your tsconfig.json leaves this file out, so the laws it makes aren't read");
    expect(b.out).not.toContain("test/a.test.ts");
    expect(b.code).toBe(1);
  }, T);

  test("a law that a file tsconfig.json leaves out makes by the app's own export of `law`", () => {
    const dir = project("left-out-kit", {
      "src/a.ts": F,
      "src/a.laws.ts": F_LAW,
      "src/kit.ts": 'export { eq, law as claim } from "@bend-bridge/ts";\n',
      "extra/more.ts": 'import { f } from "../src/a.ts";\nimport { claim, eq } from "../src/kit.ts";\nexport const wrong = claim((n: Parameters<typeof f>[0]) => eq(f(n), n + 1));\n',
    });
    const b = build(dir);
    expect(b.out).toContain("extra/more.ts:2\n      your tsconfig.json leaves this file out, so the laws it makes aren't read");
    expect(b.code).toBe(1);
  }, T);

  test("a tagged generic function that only another function uses", () => {
    const dir = project("left-out-generic", {
      "bend-ts.json": "{}\n",
      "src/a.ts": "/** @bend-ts */\nexport function first_of<T>(items: T[]): T | undefined { return items[0]; }\n/** @bend-ts */\nexport function has_first(names: string[]): boolean { return first_of(names) !== undefined; }\n",
      "src/a.laws.ts": `${KIT.replace(", type Nat", "")}import { has_first } from "./a.ts";\nexport const none = law(() => eq(has_first([]), false));\n`,
    });
    const b = build(dir);
    expect(b.out).toContain("first_of has no law");
    expect(b.code).toBe(1);
  }, T);

  test("a file that tsconfig.json leaves out, and that gains a tag after a good build", () => {
    const dir = project("left-out-later", { "src/a.ts": F, "src/a.laws.ts": F_LAW, "lib/b.ts": F.replace(" f(", " g(") });
    passes(build(dir));
    edit(join(dir, "lib", "b.ts"), "export", "/** @bend-ts */\nexport");
    const b = build(dir);
    expect(b.out).toContain("lib/b.ts:3\n      your tsconfig.json leaves this file out");
    expect(b.code).toBe(1);
  }, T);
});

test("check notices a change to anything the build read", () => {
  const dir = project("unlocked", {
    "bend-ts.json": '{ "prove": ["src/a.ts"], "modules": [{ "bend": "bend/mod.bend", "out": "src/mod" }] }\n',
    "src/a.ts": `${F}import type { Kind } from "pkg";\nexport type Box = { kind: Kind };\nexport function g(box: Box): Nat { return box.kind === "a" ? 1 : 2; }\n`,
    "src/node_modules/pkg/package.json": '{ "name": "pkg", "version": "1.0.0", "types": "index.d.ts" }\n',
    "src/node_modules/pkg/index.d.ts": 'export type Kind = "a" | "b";\n',
    "src/a.laws.ts": `${KIT}import { f, g } from "./a.ts";\nexport const zero = law(() => eq(f(0), 0));\nexport const one = law(() => eq(g({ kind: "a" }), 1));\n`,
    "bend/helper.bend": "import Base\nimport ../bend-ts/proven-ts.bend as P\n\ndef zero() -> {P.f(0n) == 0n : Nat}:\n  {==}\n",
    "bend/proofs.bend": "import Base\nimport ./helper.bend as H\nimport ../bend-ts/laws-ts.bend as L\n\ndef L.zero():\n  H.zero()\n",
    "bend/util.bend": "import Base\n\ndef up(n: Nat) -> Nat:\n  1n+n\n",
    "bend/mod.bend": "import Base\nimport ./util.bend as U\n\ndef bump(n: Nat) -> Nat:\n  U.up(n)\n",
  });
  passes(build(dir));
  expect(cli(["check"], dir).code).toBe(0);
  const changes: readonly (readonly [string, string, string])[] = [
    ["tsconfig.json", '"noEmit": true', '"noEmit": true, "noUncheckedIndexedAccess": false'],
    ["src/node_modules/pkg/index.d.ts", '"a" | "b"', '"a" | "b" | "c"'],
    ["bend/helper.bend", "{==}", "nothing"],
    ["bend/util.bend", "1n+n", "2n+n"],
  ];
  const unnoticed = changes.flatMap(([path, from, to]) => {
    const file = join(dir, path);
    const before = readFileSync(file, "utf8");
    edit(file, from, to);
    const { code } = cli(["check"], dir);
    writeFileSync(file, before);
    return code === 0 ? [path] : [];
  });
  expect(unnoticed).toEqual([]);
}, T);
