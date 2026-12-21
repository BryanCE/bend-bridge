// Which functions a build proves, and which laws it accepts: a tag or a "prove" entry selects,
// a law lives beside its source, and every way to get it wrong names the place and the fix.
import { describe, expect, test } from "bun:test";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { bendBaseNames, declsByName } from "@bend-bridge/core";
import { readFunctions, type Frontend } from "../src/generator/read-functions.ts";
import { readTypes } from "../src/generator/read-types.ts";
import { listed, proveEntries } from "../src/generator/select.ts";
import { withProject } from "../src/generator/ts-project.ts";
import { BEND, edit, workCopy } from "./helpers.ts";

const T = { timeout: 60_000 };
const SETTLE = '\nexport function settle(state: PaymentState): PaymentState {\n  return state;\n}\n';

/** The functions and laws of the project in `dir`, read as a build with these "prove" patterns reads them. */
const read = (dir: string, prove: readonly string[] = []): Promise<Frontend> => {
  const types = join(dir, "src", "types.ts");
  const selection = proveEntries(prove, dir);
  if ("problem" in selection) throw new Error(selection.problem);
  return withProject(types, undefined, async (project) => {
    const reading = await readTypes(project, types, bendBaseNames(BEND, dir));
    return readFunctions(project, reading.kOf, declsByName(reading.types), "@bend-bridge/ts", (f) => relative(dir, f).replace(/\\/g, "/"), selection.entries);
  });
};

const names = (f: Frontend): string[] => f.targets.map((t) => t.name);
/** The 1-based line of the only place `text` occurs in `file`. */
const lineOf = (file: string, text: string): number => readFileSync(file, "utf8").split(text)[0]!.split("\n").length;

/** A copy of the example whose payments.ts has a second, untagged function, `settle`. */
const withSettle = (name: string): { dir: string; payments: string } => {
  const dir = workCopy(name);
  const payments = join(dir, "src", "payments.ts");
  appendFileSync(payments, SETTLE);
  return { dir, payments };
};
const untag = (payments: string): void => edit(payments, "\n * @bend-ts\n", "\n");

describe("which functions are selected", () => {
  test("a tagged function is selected, and an untagged one beside it isn't", async () => {
    const f = await read(withSettle("select-tag").dir);
    expect(f.problems).toEqual([]);
    expect(names(f)).toEqual(["step"]);
    expect(f.laws.map((l) => l.name)).toEqual(["first_pay_wins", "refund_returns_the_amount"]);
  }, T);

  test("a listed file selects every exported function, with no tags", async () => {
    const { dir, payments } = withSettle("select-file");
    untag(payments);
    const f = await read(dir, ["src/payments.ts"]);
    expect(f.problems).toEqual([]);
    expect(names(f)).toEqual(["step", "settle"]);
    expect(f.fns.map((x) => x.name)).toEqual(["step", "settle"]);
  }, T);

  test("a function a listed file doesn't export isn't selected", async () => {
    const { dir, payments } = withSettle("select-private");
    untag(payments);
    edit(payments, "export function settle", "function settle");
    expect(names(await read(dir, ["src/payments.ts"]))).toEqual(["step"]);
  }, T);

  test("a listed folder selects the files under it", async () => {
    const { dir, payments } = withSettle("select-folder");
    untag(payments);
    expect(names(await read(dir, ["src/**"]))).toEqual(["step", "settle"]);
  }, T);

  test("a tag inside a listed file fails", async () => {
    const { dir, payments } = withSettle("select-both");
    const f = await read(dir, ["src/payments.ts"]);
    expect(f.problems).toEqual([
      {
        where: `src/payments.ts:${lineOf(payments, "export function step")}`,
        problem: 'step is tagged @bend-ts, and src/payments.ts is already listed under "prove" in bend-ts.json',
        fix: "remove the tag: every exported function in a listed file is proven",
      },
    ]);
  }, T);
});

describe("which laws are accepted", () => {
  const LAW = '\nexport const settle_keeps = law((s: PaymentState) => eq(settle(s), s));\n';

  test("a law outside a .laws.ts file fails", async () => {
    const { dir, payments } = withSettle("law-place");
    edit(payments, "\nexport function settle", "\n/** @bend-ts */\nexport function settle");
    appendFileSync(payments, `import { eq, law } from "@bend-bridge/ts";${LAW}`);
    const f = await read(dir);
    expect(f.problems).toEqual([
      {
        where: `src/payments.ts:${lineOf(payments, "export const settle_keeps")}`,
        problem: "law settle_keeps is declared in src/payments.ts; laws live in payments.laws.ts beside payments.ts",
        fix: "move it to a .laws.ts file beside the function it is about",
      },
    ]);
  }, T);

  test("a laws file with no source file beside it fails", async () => {
    const { dir } = withSettle("law-orphan");
    const orphan = join(dir, "src", "orphan.laws.ts");
    writeFileSync(orphan, 'import { eq, law, type Nat } from "@bend-bridge/ts";\nimport { step } from "./payments.ts";\nexport const orphan = law((a: Nat) => eq(step({ status: "paid", amountCents: a }, { type: "pay", amountCents: a }), { status: "paid", amountCents: a }));\n');
    const f = await read(dir);
    expect(f.problems.map((p) => [p.where, p.problem])).toEqual([["src/orphan.laws.ts:3", "law orphan is declared in src/orphan.laws.ts; laws live in orphan.laws.ts beside orphan.ts"]]);
  }, T);

  test("a law that calls an unselected function fails, naming the function and its file", async () => {
    const { dir } = withSettle("law-unselected");
    const laws = join(dir, "src", "payments.laws.ts");
    appendFileSync(laws, `import { settle } from "./payments.ts";\nimport type { PaymentState } from "./types.ts";${LAW}`);
    const f = await read(dir);
    expect(f.problems).toEqual([
      {
        where: `src/payments.laws.ts:${lineOf(laws, "export const settle_keeps")}`,
        problem: "law settle_keeps calls settle, which isn't selected for proving",
        fix: 'add @bend-ts above settle in src/payments.ts, or list src/payments.ts under "prove" in bend-ts.json',
      },
    ]);
  }, T);
});

describe('"prove" patterns', () => {
  test("a star anywhere but a final /** is a problem", () => {
    for (const pattern of ["src/*.ts", "src/**/*.ts", "**", "src/*/**"])
      expect(proveEntries(["src/payments.ts", pattern], "/app")).toEqual({ problem: `"prove" entry "${pattern}" isn't a file or a folder ending in /**` });
  });

  test("a folder lists its files at any depth, never a sibling with the same prefix nor a laws file", () => {
    const selection = proveEntries(["src\\billing\\**", "./src/payments.ts"], "/app");
    if ("problem" in selection) throw new Error(selection.problem);
    const isListed = (file: string): boolean => listed(selection.entries, `/app/${file}`);
    expect(["src/payments.ts", "src/billing/tax.ts", "src/billing/eu/vat.ts"].filter((f) => !isListed(f))).toEqual([]);
    expect(["src/billing.ts", "src/billing-old/tax.ts", "src/billing/tax.laws.ts", "src/server.ts"].filter(isListed)).toEqual([]);
  });
});
