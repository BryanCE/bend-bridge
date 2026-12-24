// Which functions a build proves, and which laws it accepts: a tag or a "prove" entry selects,
// what a selected function calls is read with it, a law lives beside its source, and every way to get it wrong names the place and the fix.
import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Frontend } from "../src/generator/read-functions.ts";
import type { K } from "@bend-bridge/core";
import { listed, proveEntries } from "../src/generator/select.ts";
import { translate } from "../src/generator/translation.ts";
import { edit, workCopy } from "./helpers.ts";
import { readProject, typesOf } from "./read.ts";

const T = { timeout: 600_000 };
const SETTLE = '\nexport function settle(state: PaymentState): PaymentState {\n  return state;\n}\n';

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
    const f = await readProject(withSettle("select-tag").dir);
    expect(f.problems).toEqual([]);
    expect(names(f)).toEqual(["step"]);
    expect(f.laws.map((l) => l.name)).toEqual(["first_pay_wins", "refund_returns_the_amount"]);
  }, T);

  test("a listed file selects every exported function, with no tags", async () => {
    const { dir, payments } = withSettle("select-file");
    untag(payments);
    const f = await readProject(dir, ["src/payments.ts"]);
    expect(f.problems).toEqual([]);
    expect(names(f)).toEqual(["step", "settle"]);
    expect(f.fns.map((x) => x.name)).toEqual(["step", "settle"]);
  }, T);

  test("a function a listed file doesn't export isn't selected", async () => {
    const { dir, payments } = withSettle("select-private");
    untag(payments);
    edit(payments, "export function settle", "function settle");
    expect(names(await readProject(dir, ["src/payments.ts"]))).toEqual(["step"]);
  }, T);

  test("a listed folder selects the files under it", async () => {
    const { dir, payments } = withSettle("select-folder");
    untag(payments);
    expect(names(await readProject(dir, ["src/**"]))).toEqual(["step", "settle"]);
  }, T);

  test("a tagged arrow const is selected like a function", async () => {
    const { dir, payments } = withSettle("select-arrow");
    appendFileSync(payments, "\n/**\n * Keeps the state.\n * @bend-ts\n */\nexport const keep = (state: PaymentState): PaymentState => state;\n");
    const f = await readProject(dir);
    expect(f.problems).toEqual([]);
    expect(names(f)).toEqual(["step", "keep"]);
    expect(f.fns.find((x) => x.name === "keep")?.doc).toEqual(["Keeps the state."]);
  }, T);

  test("a listed file selects an exported arrow const, and a function its export list names", async () => {
    const { dir, payments } = withSettle("select-forms");
    untag(payments);
    edit(payments, "export function settle", "function settle");
    appendFileSync(payments, "\nexport const LIMIT = 5;\nexport const keep = (state: PaymentState): PaymentState => settle(state);\nexport { settle };\n");
    const f = await readProject(dir, ["src/payments.ts"]);
    expect(f.problems).toEqual([]);
    expect(names(f)).toEqual(["step", "settle", "keep"]);
    expect(f.fns.find((x) => x.name === "keep")?.body).toMatchObject([{ s: "return", value: { v: "call", fn: "src/payments.ts#settle" } }]);
  }, T);

  test("a function exported only under another name fails", async () => {
    const { dir, payments } = withSettle("select-renamed");
    untag(payments);
    edit(payments, "export function settle", "function settle");
    appendFileSync(payments, "\nexport { settle as finish };\n");
    const f = await readProject(dir, ["src/payments.ts"]);
    expect(f.problems).toEqual([
      { where: `src/payments.ts:${lineOf(payments, "function settle")}`, problem: "settle is exported only as finish, and its laws need its own name", fix: "export it as `settle`" },
    ]);
  }, T);

  test("a tag on something that isn't a function fails", async () => {
    const { dir, payments } = withSettle("select-constant");
    appendFileSync(payments, "\n/** @bend-ts */\nexport const LIMIT = 5;\n");
    expect((await readProject(dir)).problems).toEqual([
      { where: `src/payments.ts:${lineOf(payments, "export const LIMIT")}`, problem: "@bend-ts marks something that isn't a named function", fix: "put @bend-ts on `export function name(...)` or `export const name = (...) => ...`" },
    ]);
  }, T);

  test("a tag on a const of several names is for each, and one that isn't an arrow function fails", async () => {
    const { dir, payments } = withSettle("select-several");
    appendFileSync(payments, "\n/** @bend-ts */\nexport const keep = (on: boolean): boolean => on,\n  other = function (on: boolean): boolean { return on; },\n  LIMIT = 5;\n");
    const f = await readProject(dir);
    expect(f.problems.map((p) => [p.where, p.problem])).toEqual(["other = function", "LIMIT = 5"].map((at) => [`src/payments.ts:${lineOf(payments, at)}`, "@bend-ts marks something that isn't a named function"]));
    expect(names(f)).toEqual(["step", "keep"]);
  }, T);

  test("a tag counts in any of the doc comments above a function", async () => {
    const { dir, payments } = withSettle("select-comments");
    appendFileSync(payments, "\n/** @bend-ts */ /** Keeps it. */\nexport const keep = (on: boolean): boolean => on;\n/** Turns it. @bend-ts */\n/** Twice. */\nexport const turn = (on: boolean): boolean => !!on;\n");
    const f = await readProject(dir);
    expect(f.problems).toEqual([]);
    expect(names(f)).toEqual(["step", "keep", "turn"]);
  }, T);

  test("a tag in a comment that is no doc comment of what follows fails, and one in prose or a string is only text", async () => {
    const G = "export function g(on: boolean): boolean { return on; }";
    const strays = [["block", `/* @bend-ts */ ${G}`, "/* @bend-ts */"], ["line", `// @bend-ts\n${G}`, "// @bend-ts"], ["inside", `export /** @bend-ts */ ${G.replace("export ", "")}`, "export /** @bend-ts */"], ["end", `${G}\n/** @bend-ts at the end */`, "@bend-ts at the end"]] as const;
    for (const [name, text, at] of strays) {
      const { dir, payments } = withSettle(`select-stray-${name}`);
      appendFileSync(payments, `\nexport const SAID = "// @bend-ts", MORE = \`\n/** @bend-ts */\n\`;\n// Each @bend-ts function has a law.\n${text}\n`);
      const found = readFileSync(payments, "utf8").lastIndexOf(at);
      const line = readFileSync(payments, "utf8").slice(0, found).split("\n").length;
      expect((await readProject(dir)).problems).toEqual([
        { where: `src/payments.ts:${line}`, problem: "this @bend-ts is in no function's doc comment, so it selects nothing", fix: "write it in a doc comment right above the function: `/** @bend-ts */`" },
      ]);
    }
  }, T);

  test("a tag on a method, or on a function inside another, fails", async () => {
    const { dir, payments } = withSettle("select-inside");
    appendFileSync(payments, "\nexport class Till {\n  /** @bend-ts */\n  count(): number { return 1; }\n}\n");
    expect((await readProject(dir)).problems.map((p) => [p.where, p.problem])).toEqual([[`src/payments.ts:${lineOf(payments, "count(): number")}`, "@bend-ts marks something that isn't a named function"]]);
  }, T);

  test("an exported function that a listed file writes in another form, or takes from another file, fails", async () => {
    const forms: readonly (readonly [text: string, at: string, problem: string, fix: string])[] = [
      ["export const g = function (n: number): number { return n; };", "g = function", 'g is a function that src/payments.ts exports, which "prove" in bend-ts.json lists, and it isn\'t written in a form bend-ts reads', "write it as `export function g(...)`"],
      ["export let g = (n: number): number => n;", "export let g", 'g is a function that src/payments.ts exports, which "prove" in bend-ts.json lists, and it isn\'t written in a form bend-ts reads', "write it as `export function g(...)`"],
      ["export default (n: number): number => n;", "export default", 'the default export is a function that src/payments.ts exports, which "prove" in bend-ts.json lists, and it isn\'t written in a form bend-ts reads', "write it as `export function name(...)`"],
      ["export default function g(n: number): number { return n; }", "export default function g", "g is exported only as default, and its laws need its own name", "export it as `g`"],
      ["function g(n: number): number { return n; }\nexport default g;", "function g", "g is exported only as default, and its laws need its own name", "export it as `g`"],
      ['export { other } from "./other.ts";', "export { other }", 'other is a function that src/payments.ts exports, which "prove" in bend-ts.json lists, and it is declared in src/other.ts, where it isn\'t selected', 'list src/other.ts under "prove" too, or add @bend-ts above other there'],
      ['export * from "./other.ts";', "export *", 'other is a function that src/payments.ts exports, which "prove" in bend-ts.json lists, and it is declared in src/other.ts, where it isn\'t selected', 'list src/other.ts under "prove" too, or add @bend-ts above other there'],
      ['export { isAbsolute } from "node:path";', "export { isAbsolute }", 'isAbsolute is a function that src/payments.ts exports, which "prove" in bend-ts.json lists, and it is declared in a package, where it isn\'t selected', 'export it from a file that "prove" doesn\'t list'],
    ];
    for (const [i, [text, at, problem, fix]] of forms.entries()) {
      const { dir, payments } = withSettle(`select-form-${i}`);
      untag(payments);
      writeFileSync(join(dir, "src", "other.ts"), "export function other(n: number): number { return n; }\n");
      appendFileSync(payments, `\n${text}\n`);
      expect((await readProject(dir, ["src/payments.ts"])).problems).toEqual([{ where: `src/payments.ts:${lineOf(payments, at)}`, problem, fix }]);
    }
  }, T);

  test("a listed file reads an arrow in parentheses, and one it exports from another selected file is proven there", async () => {
    const { dir, payments } = withSettle("select-read-forms");
    untag(payments);
    writeFileSync(join(dir, "src", "other.ts"), 'import type { PaymentState } from "./types.ts";\n/** @bend-ts */\nexport function other(state: PaymentState): PaymentState { return state; }\n');
    appendFileSync(payments, '\nexport const kept = ((state: PaymentState): PaymentState => state);\nexport { other } from "./other.ts";\n');
    const f = await readProject(dir, ["src/payments.ts"]);
    expect(f.problems).toEqual([]);
    expect(names(f).toSorted()).toEqual(["kept", "other", "settle", "step"]);
  }, T);

  test('a "prove" entry with no source file fails', async () => {
    const { dir } = withSettle("select-missing");
    const missing = (path: string) => ({ where: "bend-ts.json", problem: `"prove" lists ${path}, and no source file is there`, fix: "fix the path, include the file in tsconfig.json, or remove the entry" });
    expect((await readProject(dir, ["src/paymnts.ts", "src/billing/**"])).problems).toEqual([missing("src/paymnts.ts"), missing("src/billing/**")]);
  }, T);

  test("a tag inside a listed file fails", async () => {
    const { dir, payments } = withSettle("select-both");
    const f = await readProject(dir, ["src/payments.ts"]);
    expect(f.problems).toEqual([
      {
        where: `src/payments.ts:${lineOf(payments, "export function step")}`,
        problem: 'step is tagged @bend-ts, and src/payments.ts is already listed under "prove" in bend-ts.json',
        fix: "remove the tag: every exported function in a listed file is proven",
      },
    ]);
  }, T);
});

describe("a type written in place", () => {
  test("is read in a selected function and a helper, and uses the types file's type of its structure", async () => {
    const { dir, payments } = withSettle("select-inline");
    appendFileSync(join(dir, "src", "types.ts"), '\nexport type Way = "in" | "out";\n');
    appendFileSync(payments, '\n/** @bend-ts */\nexport const turn = (way: "in" | "out", speed: "slow" | "fast"): "in" | "out" => faster(speed, way);\nconst faster = (s: "fast" | "slow", w: "out" | "in"): "in" | "out" => w;\n');
    const f = await readProject(dir);
    expect(f.problems).toEqual([]);
    const [way, speed] = [{ k: "ref", name: "Way" }, { k: "ref", name: "TurnSpeed" }] as const;
    expect(f.fns.slice(1).map((x) => [x.name, x.params.map((p) => p.k), x.ret])).toEqual([["turn", [way, speed], way], ["faster", [speed, way], way]]);
  }, T);
});

describe("what a selected function calls", () => {
  const idsOf = (f: Frontend): string[] => f.helpers.map((h) => h.id);

  test("untagged, unexported functions are read as helpers, in the same file, in another, and from a helper", async () => {
    const { dir, payments } = withSettle("helper-files");
    edit(payments, "export function settle", "function settle");
    writeFileSync(
      join(dir, "src", "fees.ts"),
      'import type { PaymentState } from "./types.ts";\nconst inner = (state: PaymentState): PaymentState => state;\nexport function waive(state: PaymentState): PaymentState {\n  return inner(state);\n}\nexport function unused(state: PaymentState): PaymentState {\n  return state;\n}\n',
    );
    appendFileSync(payments, '\nimport { waive as drop } from "./fees.ts";\n/** @bend-ts */\nexport const finish = (state: PaymentState): PaymentState => drop(settle(settle(state)));\n');
    const f = await readProject(dir);
    // No law is about a helper, and that is no problem.
    expect(f.problems).toEqual([]);
    expect(names(f)).toEqual(["step", "finish"]);
    expect(idsOf(f)).toEqual(["src/fees.ts#waive", "src/payments.ts#settle", "src/fees.ts#inner"]);
    expect(f.fns.map((x) => x.name)).toEqual(["step", "finish", "waive", "settle", "inner"]);
    expect(f.fns.find((x) => x.name === "finish")?.body).toMatchObject([{ s: "return", value: { v: "call", fn: "src/fees.ts#waive", args: [{ v: "call", fn: "src/payments.ts#settle" }] } }]);
  }, T);

  test("a law that calls a helper directly fails", async () => {
    const { dir, payments } = withSettle("helper-law");
    appendFileSync(payments, "\n/** @bend-ts */\nexport const finish = (state: PaymentState): PaymentState => settle(state);\n");
    const laws = join(dir, "src", "payments.laws.ts");
    appendFileSync(laws, 'import { settle } from "./payments.ts";\nimport type { PaymentState } from "./types.ts";\nexport const settle_keeps = law((s: PaymentState) => eq(settle(s), s));\n');
    const f = await readProject(dir);
    expect(idsOf(f)).toEqual(["src/payments.ts#settle"]);
    expect(f.problems).toEqual([
      {
        where: `src/payments.laws.ts:${lineOf(laws, "export const settle_keeps")}`,
        problem: "law settle_keeps calls settle, which isn't selected for proving",
        fix: 'add @bend-ts above settle in src/payments.ts, or list src/payments.ts under "prove" in bend-ts.json',
      },
    ]);
  }, T);

  test("a problem in a helper is reported once, where the helper is", async () => {
    const { dir, payments } = withSettle("helper-problem");
    edit(payments, "export function settle(state: PaymentState)", "async function settle(state: PaymentState)");
    appendFileSync(payments, "\n/** @bend-ts */\nexport const one = (state: PaymentState): PaymentState => settle(state);\n/** @bend-ts */\nexport const two = (state: PaymentState): PaymentState => settle(state);\n");
    expect((await readProject(dir)).problems.map((p) => [p.where, p.problem])).toEqual([[`src/payments.ts:${lineOf(payments, "async function settle")}`, "settle is async or a generator"]]);
  }, T);

  test("a call to a package's function is refused, imported by name, whole, or through a file of the app", async () => {
    const { dir, payments } = withSettle("helper-package");
    writeFileSync(join(dir, "src", "paths.ts"), 'export { isAbsolute as rooted } from "node:path";\n');
    appendFileSync(
      payments,
      '\nimport { isLaw } from "@bend-bridge/ts";\nimport * as path from "node:path";\nimport { rooted } from "./paths.ts";\n/** @bend-ts */\nexport const named = (state: PaymentState): boolean => isLaw(state);\n/** @bend-ts */\nexport const whole = (name: string): boolean => path.isAbsolute(name);\n/** @bend-ts */\nexport const passed = (name: string): boolean => rooted(name);\n',
    );
    const f = await readProject(dir);
    const fix = "call it outside the proven function and pass its result in";
    expect(f.problems.map((p) => [p.problem, p.fix])).toEqual([
      ["isLaw comes from @bend-bridge/ts, which bend-ts doesn't read", fix],
      ["path.isAbsolute comes from node:path, which bend-ts doesn't read", fix],
      ["rooted comes from node:path, which bend-ts doesn't read", fix],
    ]);
    expect(f.helpers).toEqual([]);
  }, T);
});

describe("a parameter a call can leave out", () => {
  test("a computed default and a rest parameter are refused once, however many calls there are", async () => {
    const { dir, payments } = withSettle("param-refused");
    appendFileSync(
      payments,
      `
const start = (): boolean => true;
const called = (on: boolean = start()): boolean => on;
const copied = (on: boolean, also: boolean = on): boolean => also;
const rest = (...all: boolean[]): boolean => true;
/** @bend-ts */
export const one = (on: boolean): boolean => called() || called(on);
/** @bend-ts */
export const two = (on: boolean): boolean => copied(on) || copied(on, on);
/** @bend-ts */
export const three = (on: boolean): boolean => rest(on);
`,
    );
    const f = await readProject(dir);
    const at = (text: string): string => `src/payments.ts:${lineOf(payments, text)}`;
    const fix = "take the value as a plain parameter";
    const computed = { problem: "a default that is computed isn't translated yet", fix };
    expect(f.problems).toEqual([
      { where: at("const called"), ...computed },
      { where: at("const copied"), ...computed },
      { where: at("const rest"), problem: "a rest parameter isn't translated yet", fix: "take an array as a plain parameter" },
    ]);
  }, T);

  test("a default can name a constant of the file the function is in, or of another", async () => {
    const { dir, payments } = withSettle("param-constant");
    writeFileSync(join(dir, "src", "flags.ts"), "export const OFF = false;\n");
    writeFileSync(join(dir, "src", "fees.ts"), 'import { OFF } from "./flags.ts";\nconst ON = true;\nexport const either = (a: boolean = ON, b: boolean = OFF): boolean => a || b;\n');
    appendFileSync(payments, '\nimport { either } from "./fees.ts";\n/** @bend-ts */\nexport const fee = (on: boolean): boolean => either() || either(on);\n');
    const f = await readProject(dir);
    expect(f.problems).toEqual([]);
    const lit = (value: boolean) => ({ v: "lit", k: { k: "bool" }, value });
    const either = (...args: unknown[]) => ({ v: "call", fn: "src/fees.ts#either", args });
    expect(f.fns.find((x) => x.name === "fee")?.body).toMatchObject([{ s: "return", value: { v: "op", op: "bool.or", args: [either(lit(true), lit(false)), either({ v: "var", name: "on" }, lit(false))] } }]);
  }, T);
});

describe("a generic function", () => {
  const FIRST = "\n/** @bend-ts */\nexport function first<T>(items: T[]): T | undefined {\n  return items[0];\n}\n";
  const LAWS = 'import { eq, law, type Nat } from "@bend-bridge/ts";\nimport type { PaymentState } from "./types.ts";\n';
  /** A copy of the example with util.ts, its functions given, and its laws file. */
  const withUtil = (name: string, functions: string, laws: string): { dir: string; util: string; lawsFile: string } => {
    const dir = workCopy(name);
    const [util, lawsFile] = [join(dir, "src", "util.ts"), join(dir, "src", "util.laws.ts")];
    writeFileSync(util, `import type { Nat } from "@bend-bridge/ts";\nimport type { PaymentState } from "./types.ts";\n${functions}`);
    writeFileSync(lawsFile, LAWS + laws);
    return { dir, util, lawsFile };
  };
  const idsOf = (list: Frontend["targets"]): string[] => list.map((t) => t.id).filter((id) => id.startsWith("src/util.ts"));
  const STRING: K = { k: "string" };
  const NAT: K = { k: "num", bend: "Nat" };
  const maybe = (inner: K): K => ({ k: "maybe", inner, style: "undefined" });
  const signatureOf = (f: Frontend, name: string) => { const fn = f.fns.find((x) => x.name === name); return fn && [fn.params.map((p) => p.k), fn.ret]; };

  test("is read once for each type a law uses it at, inferred or written, under a name of its own", async () => {
    const { dir } = withUtil(
      "generic-laws",
      FIRST,
      'import { first } from "./util.ts";\nexport const none = law(() => eq(first<string>([]), undefined));\nexport const names = law((a: string, more: string[]) => eq(first([a, ...more]), a));\nexport const counts = law((n: Nat) => eq(first([n]), n));\n',
    );
    const f = await readProject(dir);
    expect(f.problems).toEqual([]);
    expect(names(f)).toEqual(["step", "first<string>", "first<Nat>"]);
    expect(idsOf(f.targets)).toEqual(["src/util.ts#first<string>", "src/util.ts#first<Nat>"]);
    expect(f.helpers).toEqual([]);
    expect(signatureOf(f, "first<string>")).toEqual([[{ k: "array", item: STRING }], maybe(STRING)]);
    expect(signatureOf(f, "first<Nat>")).toEqual([[{ k: "array", item: NAT }], maybe(NAT)]);
    expect(f.laws.filter((l) => l.at.startsWith("src/util")).map((l) => [l.name, l.lhs])).toMatchObject([
      ["none", { v: "call", fn: "src/util.ts#first<string>" }],
      ["names", { v: "call", fn: "src/util.ts#first<string>" }],
      ["counts", { v: "call", fn: "src/util.ts#first<Nat>" }],
    ]);
  }, T);

  test("a generic helper is read for the type a translated function calls it with, and one generic function calls another", async () => {
    const { dir } = withUtil(
      "generic-helper",
      `${FIRST}const keep = <T,>(item: T): T => item;\nconst last = <T,>(items: T[]): T | undefined => first(items.map((item) => keep(item)));\n/** @bend-ts */\nexport const opening = (states: PaymentState[], names: string[]): PaymentState | undefined => (first(names) === undefined ? undefined : last(states));\n`,
      'import { opening } from "./util.ts";\nexport const nothing = law((states: PaymentState[]) => eq(opening(states, []), undefined));\n',
    );
    const f = await readProject(dir);
    expect(f.problems).toEqual([]);
    // No law is about `first`, which is selected, so it stands as itself, and translating refuses it. The instances a function uses are helpers.
    expect(idsOf(f.targets)).toEqual(["src/util.ts#first", "src/util.ts#opening"]);
    expect(idsOf(f.helpers).toSorted()).toEqual(["src/util.ts#first<PaymentState>", "src/util.ts#first<string>", "src/util.ts#keep<PaymentState>", "src/util.ts#last<PaymentState>"]);
    const state: K = { k: "ref", name: "PaymentState" };
    expect(signatureOf(f, "last<PaymentState>")).toEqual([[{ k: "array", item: state }], maybe(state)]);
  }, T);

  test("one that no law uses is itself, with no law, whether or not a translated function uses it", async () => {
    const HAS = "/** @bend-ts */\nexport const has_first = (names: string[]): boolean => first(names) !== undefined;\n";
    const HAS_LAW = 'import { has_first } from "./util.ts";\nexport const none = law(() => eq(has_first([]), false));\n';
    for (const [name, more, laws, read] of [["generic-unused", "", "", ["step"]], ["generic-used", HAS, HAS_LAW, ["step", "has_first", "first<string>"]]] as const) {
      const { dir } = withUtil(name, FIRST + more, laws);
      const f = await readProject(dir);
      expect(f.problems).toEqual([]);
      expect(idsOf(f.targets)).toContain("src/util.ts#first");
      expect(f.fns.map((x) => x.name)).toEqual([...read]);
      const set = await typesOf(join(dir, "src", "types.ts"), new Set());
      const translated = translate(f, set);
      expect(translated.ok ? [] : translated.problems).toEqual([
        { where: "src/util.ts#first", problem: "first has no law, so nothing about it would be proven", fix: "write one in a laws file: `export const first_law = law((...) => eq(first(...), ...))`" },
      ]);
    }
  }, T);

  test("each instance has a def name no other function has", async () => {
    const { dir } = withUtil(
      "generic-names",
      `${FIRST}/** @bend-ts */\nexport const first_string = (a: string): string => a;\n`,
      'import { first, first_string } from "./util.ts";\nexport const plain = law((a: string) => eq(first_string(a), a));\nexport const one = law((a: string) => eq(first([a]), a));\nexport const lists = law((a: string[]) => eq(first([a]), a));\n',
    );
    const f = await readProject(dir);
    expect(f.problems).toEqual([]);
    const translated = translate({ ...f, targets: f.targets.filter((t) => t.name !== "step"), fns: f.fns.filter((x) => x.name !== "step"), laws: f.laws.filter((l) => l.at.startsWith("src/util")) }, await typesOf(join(dir, "src", "types.ts"), new Set()));
    if (!translated.ok) throw new Error(JSON.stringify(translated.problems));
    expect(translated.translation.selected.map(({ fn, def }) => [fn.name, def])).toEqual([["first_string", "first_string"], ["first<string>", "first_string2"], ["first<string[]>", "first_string_array"]]);
  }, T);

  test("a use at a type the reader doesn't take, or at none, is refused where it is", async () => {
    const { dir, util, lawsFile } = withUtil(
      "generic-refused",
      `${FIRST}/** @bend-ts */\nexport const sum = (on: boolean): boolean => first([1, 2]) === undefined || on;\n/** @bend-ts */\nexport const empty = (on: boolean): boolean => first([]) === undefined || on;\n/** @bend-ts */\nexport const deeper = <T,>(item: T, n: Nat): Nat => (n > 9 ? n : deeper([item], n));\n`,
      'import { deeper, first } from "./util.ts";\nexport const unknown_item = law(() => eq(first<unknown>([]), undefined));\nexport const generic = law(<T,>(items: T[]) => eq(first(items), first(items)));\nexport const endless = law((n: Nat) => eq(deeper("a", n), n));\n',
    );
    const at = (file: string, text: string): string => `src/${file === util ? "util" : "util.laws"}.ts:${lineOf(file, text)}`;
    const f = await readProject(dir);
    const [unread, ...others] = f.problems;
    expect([unread?.where, unread?.problem]).toEqual([`${at(util, "const sum")} T in \`first([1, 2])\``, "plain `number` doesn't say which Bend number it is"]);
    expect(others.map((p) => [p.where, p.problem, p.fix])).toEqual([
      [at(util, "const empty"), "nothing says what T of first is in `first([])`", "write the type, e.g. first<string>(...)"],
      [at(lawsFile, "const unknown_item"), "nothing says what T of first is in `first<unknown>([])`", "state the law for a concrete type, e.g. first<string>(...)"],
      [at(lawsFile, "const generic"), "law generic is generic, and a proof is about concrete types", "state the law for a concrete type, e.g. first<string>(...)"],
      [at(util, "const deeper"), "`deeper([item], n)` calls deeper again with a type made from its own T, so there is no end to the types it is used with", "call it with the type it has, or write the inner call as a function of its own"],
    ]);
  }, T);
});

describe("which laws are accepted", () => {
  const LAW = '\nexport const settle_keeps = law((s: PaymentState) => eq(settle(s), s));\n';

  test("a law outside a .laws.ts file fails", async () => {
    const { dir, payments } = withSettle("law-place");
    edit(payments, "\nexport function settle", "\n/** @bend-ts */\nexport function settle");
    appendFileSync(payments, `import { eq, law } from "@bend-bridge/ts";${LAW}`);
    const f = await readProject(dir);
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
    const f = await readProject(dir);
    expect(f.problems.map((p) => [p.where, p.problem])).toEqual([["src/orphan.laws.ts:3", "law orphan is declared in src/orphan.laws.ts; laws live in orphan.laws.ts beside orphan.ts"]]);
  }, T);

  test("a law that calls an unselected function fails, naming the function and its file", async () => {
    const { dir } = withSettle("law-unselected");
    const laws = join(dir, "src", "payments.laws.ts");
    appendFileSync(laws, `import { settle } from "./payments.ts";\nimport type { PaymentState } from "./types.ts";${LAW}`);
    const f = await readProject(dir);
    expect(f.problems).toEqual([
      {
        where: `src/payments.laws.ts:${lineOf(laws, "export const settle_keeps")}`,
        problem: "law settle_keeps calls settle, which isn't selected for proving",
        fix: 'add @bend-ts above settle in src/payments.ts, or list src/payments.ts under "prove" in bend-ts.json',
      },
    ]);
  }, T);
});

describe("laws in every form", () => {
  const IMPORTS = 'import { eq, implies, law, throws, type Nat } from "@bend-bridge/ts";\nimport { twice } from "./num.ts";\n';
  /** What a laws file that ends in `text` gives, beside the function it is about. */
  const lawsOf = async (name: string, text: string, imports = IMPORTS): Promise<Frontend> => {
    const { dir } = withSettle(name);
    writeFileSync(join(dir, "src", "num.ts"), 'import type { Nat } from "@bend-bridge/ts";\n/** @bend-ts */\nexport function twice(n: Nat): Nat { return n * 2; }\n');
    writeFileSync(join(dir, "src", "kit.ts"), 'export { law as claim } from "@bend-bridge/ts";\n');
    writeFileSync(join(dir, "src", "num.laws.ts"), `${imports}${text}\n`);
    return readProject(dir);
  };

  test("in parentheses, through the package's namespace, by another name, and through another module", async () => {
    const forms: readonly (readonly [text: string, imports?: string])[] = [
      ["export const found = (law(((n: Nat) => (eq(twice(n), n * 2)))));"],
      ["export const found = B.law((n: B.Nat) => B.implies(n > 1, () => B.eq(twice(n), n * 2)));", 'import * as B from "@bend-bridge/ts";\nimport { twice } from "./num.ts";\n'],
      ["const claim = law;\nconst same = eq;\nexport const found = claim((n: Nat) => same(twice(n), n * 2));"],
      ["export const found = claim((n: Nat) => eq(twice(n), n * 2));", 'import { eq, type Nat } from "@bend-bridge/ts";\nimport { claim } from "./kit.ts";\nimport { twice } from "./num.ts";\n'],
    ];
    for (const [i, [text, imports]] of forms.entries()) {
      const f = await lawsOf(`law-form-${i}`, text, imports);
      expect(f.problems).toEqual([]);
      expect(f.laws.map((l) => l.name)).toContain("found");
    }
  }, T);

  test("any other call that makes a law is refused where it is, and so is any other use of `law`", async () => {
    const UNNAMED = ["a law must be exported under its own name", "write `export const law_name = law(...)`"];
    const FIX = "write `export const law_name = law((a: Nat) => eq(lhs, rhs))`";
    const asValue = (text: string) => [`\`${text}\` is used here as a value, and bend-ts reads a law only where \`law\` itself is called`, FIX];
    const MAPPED = "export const all = [(n: Nat) => eq(twice(n), n)]";
    const forms: readonly (readonly [text: string, ...at: (readonly [text: string, advice: readonly string[]])[]])[] = [
      ["export default law((n: Nat) => eq(twice(n), n));", ["export default", UNNAMED]],
      ["export const all = { wrong: law((n: Nat) => eq(twice(n), n)) };", ["wrong:", UNNAMED]],
      ["export const all = [law((n: Nat) => eq(twice(n), n))];", ["all = [", UNNAMED]],
      [`${MAPPED}.map(law);`, ["all = [", asValue("law")]],
      [`const claim = law;\n${MAPPED}.map(claim);`, ["all = [", asValue("claim")]],
      [`import * as B from "@bend-bridge/ts";\n${MAPPED}.map(B["law"]);`, ["all = [", asValue('B["law"]')]],
      [`const make = (by: typeof law): unknown => by;\nexport const made = make(law);`, ["made = make", asValue("law")]],
      ["const held = { law };\nexport const wrong = held.law((n: Nat) => eq(twice(n), n));", ["export const wrong", ["`held.law` makes a law, and bend-ts reads a law only where `law` itself is called", "write `export const law_name = law((a: Nat) => eq(lhs, rhs))`"]], ["const held", asValue("law")]],
    ];
    for (const [i, [text, ...found]] of forms.entries()) {
      const f = await lawsOf(`law-other-${i}`, text);
      const lineOfPart = (at: string): number => `${IMPORTS}${text}`.split(at)[0]!.split("\n").length;
      expect(f.problems.map((p) => [p.where, p.problem, p.fix])).toEqual(found.map(([at, advice]) => [`src/num.laws.ts:${lineOfPart(at)}`, ...advice]));
    }
  }, T);

  test("two laws of one name, in two files, are refused with both places", async () => {
    const { dir } = withSettle("law-twice");
    for (const file of ["one", "two"]) {
      writeFileSync(join(dir, "src", `${file}.ts`), `/** @bend-ts */\nexport const ${file} = (on: boolean): boolean => on;\n`);
      writeFileSync(join(dir, "src", `${file}.laws.ts`), `import { eq, law } from "@bend-bridge/ts";\nimport { ${file} } from "./${file}.ts";\nexport const keeps_true = law(() => eq(${file}(true), true));\n`);
    }
    expect((await readProject(dir)).problems).toEqual([
      { where: "src/two.laws.ts:3", problem: "law keeps_true is declared in src/one.laws.ts:3 too", fix: "give each law a name of its own: all of them go in one Bend file" },
    ]);
  }, T);
});

test("eq of values that hold something that can be null or undefined is refused, at any depth", async () => {
  const { dir } = withSettle("law-both-absent");
  const types = [["string | null | undefined", "undefined"], ["Note", "{}"], ["(string | null | undefined)[]", "[null]"], ["Record<string, string | null | undefined>", "{ a: null }"], ["Pair", '["a", null]'], ["Tree", "{ under: [] }"]] as const;
  writeFileSync(
    join(dir, "src", "notes.ts"),
    `import type { Nat } from "@bend-bridge/ts";\nexport interface Note { text?: string | null }\nexport type Pair = [string, string | null | undefined];\nexport interface Tree { note?: Note; under: Tree[] }\n${types.map(([type, value], i) => `/** @bend-ts */\nexport function f${i}(n: Nat): ${type} { return ${value}; }\n`).join("")}`,
  );
  writeFileSync(join(dir, "src", "notes.laws.ts"), `import { eq, law, type Nat } from "@bend-bridge/ts";\nimport { ${types.map((_, i) => `f${i}`).join(", ")} } from "./notes.ts";\n${types.map((_, i) => `export const same_${i} = law((n: Nat) => eq(f${i}(n), f${i}(0)));\n`).join("")}`);
  const { problems } = await readProject(dir);
  expect(problems.map((p) => p.where)).toEqual(types.map((_, i) => `src/notes.laws.ts:${i + 3}`));
  for (const { problem, fix } of problems) {
    expect(problem).toMatch(/^eq compares a .*, and Bend has one absent value for null and undefined$/);
    expect(fix).toBe("let the type have only one of null and undefined, or compare the parts that are never absent");
  }
}, T);

/** What `readProject` asks TypeScript: how many messages, and how many whole files. TypeScript's client writes its counts to the folder this names as it closes. */
const asked = async (dir: string): Promise<{ readonly messages: number; readonly files: number }> => {
  const into = join(dir, "timing");
  rmSync(into, { recursive: true, force: true });
  mkdirSync(into);
  process.env.TS_API_TIMING_DIR = into;
  try {
    await readProject(dir);
  } finally {
    delete process.env.TS_API_TIMING_DIR;
  }
  const [dump, ...more] = readdirSync(into);
  if (dump === undefined || more.length) throw new Error(`expected one session's counts, found ${more.length + (dump ? 1 : 0)}`);
  const { timing } = JSON.parse(readFileSync(join(into, dump), "utf8")) as { timing: { totals: { requestCount: number; sourceFilesFetched: number } } };
  return { messages: timing.totals.requestCount, files: timing.totals.sourceFilesFetched };
};

test("files with nothing to prove cost no questions, and a function with a law costs few", async () => {
  const { dir, payments } = withSettle("select-asked");
  const before = await asked(dir);
  for (let i = 0; i < 60; i++) writeFileSync(join(dir, "src", `other${i}.ts`), `export function other${i}(n: number): number { return n + ${i}; }\n`);
  expect(await asked(dir)).toEqual(before);
  const more = Array.from({ length: 10 }, (_, i) => i);
  appendFileSync(payments, more.map((i) => `\n/** @bend-ts */\nexport function more${i}(on: boolean): boolean { return !on; }\n`).join(""));
  appendFileSync(join(dir, "src", "payments.laws.ts"), `\nimport { ${more.map((i) => `more${i}`).join(", ")} } from "./payments.ts";\n${more.map((i) => `export const flips${i} = law((on: boolean) => eq(more${i}(on), !on));\n`).join("")}`);
  expect((await asked(dir)).messages - before.messages).toBeLessThan(20);
}, T);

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
