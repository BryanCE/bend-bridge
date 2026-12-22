// How a function that calls itself with one less than a number reads and lowers to Bend, which spellings are refused, and a build of each accepted one.
import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lowerFunctions, printDef, runHost } from "@bend-bridge/core";
import type { BuildReport } from "../src/generator/report.ts";
import { build, importGenerated, WORK, workCopy } from "./helpers.ts";
import { read, type Fixture } from "./read.ts";

const T = { timeout: 60_000 };
const ROUNDS = [0, 1, 2, 50];

const RECURSION: Fixture = { file: "recursion", imports: 'import type { Nat } from "@bend-bridge/ts";\n' };

/** An accepted function `f`: its parameters, what it returns, its body, what it is given after `n`, and what it returns for each of {@link ROUNDS}. */
type Accepted = { readonly name: string; readonly params: string; readonly ret: string; readonly body: string; readonly others: readonly boolean[]; readonly returns: readonly unknown[] };

const even = (name: string, body: string): Accepted => ({ name, params: "n: Nat", ret: "boolean", body: body.replaceAll("f(", `${name}(`), others: [], returns: [true, false, true, true] });
const EVEN = [
  even("early", "if (n === 0) return true; return !f(n - 1);"),
  even("above", "if (n > 0) return !f(n - 1); return true;"),
  even("unequal", "if (n !== 0) { return !f(n - 1); } else { return true; }"),
  even("atLeast", "if (n >= 1) return !f(n - 1); return true;"),
  even("ternary", "return n > 0 ? !f(n - 1) : true;"),
  even("switched", "switch (n) { case 0: return true; default: return !f(n - 1); }"),
  even("held", "const done = n === 0; if (done) return true; const m = n - 1; return !f(m);"),
];
const ACCEPTED: readonly Accepted[] = [
  ...EVEN,
  { name: "parity", params: "n: Nat, on: boolean", ret: "boolean", body: "if (n === 0) return on; return parity(n - 1, !on);", others: [true], returns: [true, false, true, true] },
  { name: "count", params: "n: Nat", ret: "Nat", body: "if (n === 0) return 0; return 1 + count(n - 1);", others: [], returns: ROUNDS },
  { name: "bounded", params: "n: Nat", ret: "Nat", body: "if (n === 0 || n > 100) return 0; return 100 + bounded(n - 1);", others: [], returns: [0, 100, 200, 5000] },
  { name: "limited", params: "n: Nat", ret: "Nat", body: "if (n === 0) return 0; return Math.min(100, 1 + Math.min(100, limited(n - 1)));", others: [], returns: ROUNDS },
];
const sourceOf = (all: readonly Accepted[]): string => all.map(({ name, params, ret, body }) => `export function ${name}(${params}): ${ret} { ${body} }\n`).join("");

const { fns, problems } = await read(RECURSION, "recursion-read", sourceOf(ACCEPTED));
const { defs, problems: refused } = lowerFunctions(fns, new Map(), (id) => id.replace(/.*#/, ""));

describe("a function that calls itself with n - 1, under a test that n is not 0", () => {
  const defOf = (name: string): string => defs.filter((d) => d.name === name).flatMap(printDef).join("\n");

  test("is taken in each spelling", () => {
    expect([problems, refused]).toEqual([[], []]);
  });

  test("is one def that matches n, with the call on what is one less, however the test is written", () => {
    for (const { name } of EVEN)
      expect(defOf(name)).toBe([`def ${name}(n: Nat) -> Bool:`, "  match n:", "    case Zero{}: True{}", `    case Succ{n_less}: Bool.not(${name}(n_less))`].join("\n"));
    expect(defOf("parity")).toContain("    case Zero{}: on\n    case Succ{n_less}: parity(n_less, Bool.not(on))");
    expect(defOf("count")).toContain("    case Zero{}: 0n\n    case Succ{n_less}: Nat.add(1n, count(n_less))");
    expect(defOf("bounded.down_n")).toContain("    case Succ{+n_less}: bounded.step_n(n_less, bounded.down_n(n_less))");
  });

  test("is read as what the original computes", async () => {
    const byId = new Map(fns.map((f) => [f.id, f]));
    const originals = await importGenerated<Record<string, (...args: readonly unknown[]) => unknown>>(join(WORK, "recursion-read", "src", "recursion.ts"));
    for (const { name, others, returns } of ACCEPTED)
      for (const [i, n] of ROUNDS.entries()) {
        const args = [n, ...others];
        expect([name, n, originals[name]?.(...args), runHost(byId, new Map(), `src/recursion.ts#${name}`, args)]).toEqual([name, n, returns[i], { kind: "value", value: returns[i] }]);
      }
  });
});

describe("is refused", () => {
  const RULE = "a function may call itself with n - 1, under a test that n is not 0: here ";

  test("where it takes away more than 1, has no test, or counts down what is no parameter, by a message that says the rule", async () => {
    const own = (needs: string) => `f calls itself after a ${needs} that Bend needs in a function of its own`;
    const cases: readonly (readonly [params: string, body: string, problem: string, fix: string])[] = [
      ["n: Nat", "if (n <= 1) return true; return f(n - 2);", own("condition"), `${RULE}no parameter is passed less 1 at every call`],
      ["n: Nat, m: Nat", "if (n === 0) return m > 0; return f(n, m);", own("condition"), `${RULE}no parameter is passed less 1 at every call`],
      ["n: Nat", "const half = Math.floor(n / 2); if (half > 0) return f(half - 1); return true;", own("condition"), `${RULE}no parameter is passed less 1 at every call`],
    ];
    for (const [i, [params, body, problem, fix]] of cases.entries()) {
      const taken = await read(RECURSION, `recursion-refused-${i}`, `export function f(${params}): boolean { ${body} }\n`);
      expect(taken.problems).toEqual([]);
      const found = lowerFunctions(taken.fns, new Map(), () => "f").problems.map((p) => `${p.problem}\n${p.fix}`);
      expect(found).toContain(`${problem}\n${fix}`);
    }
    // The reader asks for the test itself, as for any difference.
    const untested = await read(RECURSION, "recursion-untested", "export function f(n: Nat): boolean { return !f(n - 1); }\n");
    expect(untested.problems.map((p) => p.fix)).toEqual(["guard it: if (n >= 1) { ... }"]);
    expect(lowerFunctions(untested.fns, new Map(), () => "f").problems.map((p) => [p.problem, p.fix])).toEqual(untested.fns.length ? [["f calls itself where Bend can't see that it ends", `${RULE}n can be 0 where it calls itself`]] : []);
  }, T);

  test("where its result can pass what JavaScript holds exactly", async () => {
    const problemsOf = async (name: string, body: string) => (await read(RECURSION, name, `export function f(n: Nat): Nat { ${body} }\n`)).problems.map((p) => p.problem.replace(/\d{16,}/g, "#"));
    const past = "this can reach #, past 2^53 - 1 (#), where JavaScript stops being exact";
    expect(await problemsOf("recursion-steep", "if (n === 0) return 0; return 100 + f(n - 1);")).toEqual([past]);
    expect(await problemsOf("recursion-factorial", "if (n === 0 || n > 15) return 1; return n * f(n - 1);")).toEqual([past]);
  }, T);
});

test("a build proves a law at 0, 1, 2 and 50 about each accepted spelling, and each agrees with the original", () => {
  const dir = workCopy("recursion-build", "access");
  const src = (name: string) => join(dir, "src", name);
  for (const name of ["access.ts", "access.laws.ts", "orders.ts", "orders.laws.ts"]) rmSync(src(name));
  writeFileSync(join(dir, "bend-ts.json"), '{ "prove": ["src/recursion.ts"] }\n');
  writeFileSync(src("recursion.ts"), RECURSION.imports + sourceOf(ACCEPTED));
  const laws = ACCEPTED.flatMap(({ name, others, returns }) => ROUNDS.map((n, i) => `export const ${name}_${n} = law(() => eq(${name}(${[n, ...others].join(", ")}), ${String(returns[i])}));\n`));
  writeFileSync(src("recursion.laws.ts"), `import { eq, law } from "@bend-bridge/ts";\nimport { ${ACCEPTED.map((f) => f.name).join(", ")} } from "./recursion.ts";\n\n${laws.join("")}`);
  const b = build(dir);
  expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
  expect(b.code).toBe(0);
  const { functions } = JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as BuildReport;
  expect(functions.map((f) => f.name).sort()).toEqual(ACCEPTED.map((f) => f.name).sort());
  for (const { compared } of functions) expect([compared.reading, compared.agreed]).toEqual([compared.cases, compared.cases]);
}, 240_000);
