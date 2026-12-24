// Builds and checks that pass, and must not. Each test is one mistake found by building the smallest project that shows it.
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { build, cli, edit, workCopy, type Run } from "./helpers.ts";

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
