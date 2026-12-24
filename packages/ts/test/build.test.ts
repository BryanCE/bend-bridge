// End to end, on fresh copies of the example: the build proves, compiles and
// generates; tsc accepts the result; the generated functions run real Bend.
// And every way the build must STOP does stop, without touching the TS side.
import { describe, expect, test } from "bun:test";
import { appendFileSync, chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Same module instance as the generated code (it imports the package by name).
import { BendRuntimeError, BridgeError } from "@bend-bridge/ts";
import { buildProject } from "../dist/generator/index.js";
import type { BuildReport } from "../src/generator/report.ts";
import { build, cli, cliWithoutTypescript, copyExample, edit, generated, importGenerated, onlyTypesConfig, tsc, workCopy } from "./helpers.ts";

const T = { timeout: 600_000 };
const MAX = 2 ** 48 - 1;

/** The parts of the example's generated `payment` module these tests call. */
type Payment = {
  readonly replay: (events: readonly unknown[], state: unknown) => unknown;
  readonly order_total: (order: unknown) => number;
  readonly net: (deltas: readonly number[]) => number;
  readonly apply_adjustment: (ledger: unknown, adjustment: readonly [string, number]) => { balances: Record<string, number>; limits: Map<string, number> };
  readonly balance_of: (ledger: unknown, account: string) => number;
};
/** A generated codec, as the tests round-trip it. */
type GeneratedCodec = { readonly toBend: (v: unknown) => unknown; readonly fromBend: (b: unknown) => unknown };

/** The TS side of the generated output (everything under src/bend). */
const tsSide = (dir: string) => Object.fromEntries(Object.entries(generated(dir)).filter(([k]) => k.startsWith("src/")));

describe("the example builds and runs", () => {
  const dir = workCopy("example");
  const b = build(dir);

  test("build proves every law (also --verdict) and writes everything", () => {
    expect(b.code).toBe(0);
    expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
    for (const f of ["bend/types.bend", "bend/int.bend", "src/bend/types.gen.ts", "src/bend/payment.mjs", "src/bend/payment.d.mts", "src/bend/payment.gen.ts", "bend-ts.lock.json", "bend-ts.report.json"])
      expect(existsSync(join(dir, f))).toBe(true);
  }, T);

  test("the report says bend-ts's reading agreed with the original on every input", () => {
    const { functions } = JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as { functions: { compared: { cases: number; reading: number } }[] };
    expect(functions.map((f) => f.compared.reading)).toEqual(functions.map((f) => f.compared.cases));
    expect(functions.length).toBeGreaterThan(0);
  });

  test("tsc (TypeScript 7) accepts the app, including the @ts-expect-error misuse checks", () => {
    const r = tsc(dir);
    expect(r.out).toBe("");
    expect(r.code).toBe(0);
  }, T);

  test("each binding carries the laws proven about it", () => {
    const gen = readFileSync(join(dir, "src/bend/payment.gen.ts"), "utf8");
    expect(b.out).toContain("replay (3 laws), refundable (1 law), subtotal (2 laws), order_total, net (2 laws), balance_of, apply_adjustment");
    expect(b.out).toContain("-> src/bend/proven.gen.ts: step (2 laws)");
    expect(gen).toContain("law refunded_is_final:");
    expect(gen).toContain("law charge_and_reversal_cancel:");
    expect(gen).toContain("// Proof status at build time: ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");
  }, T);

  test("calls run the compiled Bend with the app's own types", async () => {
    const { payment } = await importGenerated<{ payment: Payment }>(join(dir, "src/bend/payment.gen.ts"));
    // state machine
    const paid = payment.replay([{ type: "pay", amountCents: 1999 }, { type: "pay", amountCents: 1 }], { status: "pending" });
    expect(paid).toEqual({ status: "paid", amountCents: 1999 });
    expect(payment.replay([{ type: "refund" }, { type: "pay", amountCents: 7 }], paid)).toEqual({ status: "refunded", amountCents: 1999 });
    // nested objects, enum, optional, null, Date
    const order = {
      id: "o", currency: "usd", giftNote: null, createdAt: new Date("2026-12-20"), expedited: true,
      items: [{ sku: "tee", priceCents: 2500, qty: 2 }, { sku: "mug", priceCents: 1200, qty: 1 }],
    };
    expect(payment.order_total(order)).toBe(6200);
    expect(payment.order_total({ ...order, coupon: { code: "X", percentOff: 10 } })).toBe(6200);
    // Int, tuple, Record and Map, through Bend's real Map
    expect(payment.net([300, -500, -1])).toBe(-201);
    expect(payment.net([-MAX, MAX])).toBe(0);
    const ledger = { balances: { alice: 500, bob: -200 }, limits: new Map([["bob", 1000]]) };
    const after = payment.apply_adjustment(ledger, ["alice", -750]);
    expect(after.balances).toEqual({ alice: -250, bob: -200 });
    expect(after.limits).toEqual(new Map([["bob", 1000]]));
    expect(payment.balance_of(after, "nobody")).toBe(0);
    expect(Object.keys(payment.apply_adjustment(after, ["carol", 42]).balances).sort()).toEqual(["alice", "bob", "carol"]);
    // the caller's value is never changed
    expect(ledger.balances).toEqual({ alice: 500, bob: -200 });
  }, T);

  test("bad input is a BridgeError with the path; overflow is a BendRuntimeError", async () => {
    const { payment } = await importGenerated<{ payment: Payment }>(join(dir, "src/bend/payment.gen.ts"));
    const thrown = (f: () => unknown) => { try { f(); } catch (e) { return e as Error; } throw new Error("did not throw"); };
    const e1 = thrown(() => payment.replay([{ type: "refnud" }], { status: "pending" }));
    expect(e1).toBeInstanceOf(BridgeError);
    expect(e1.message).toBe('replay(arg 0)[0].type: expected one of "pay", "refund", "decline", got string "refnud"');
    const e2 = thrown(() => payment.balance_of({ balances: { alice: 1.5 }, limits: new Map() }, "alice"));
    expect(e2.message).toBe('balance_of(arg 0).balances["alice"]: expected a whole number for Int, got 1.5');
    const e3 = thrown(() => payment.net([MAX, 1]));
    expect(e3).toBeInstanceOf(BendRuntimeError);
    expect(e3.message).toBe("net: Bend stopped: a Nat past the largest immediate 2^48-1");
  }, T);
});

describe("laws about Int", () => {
  test("bend-ts proves that adding 0 to an Int changes nothing, with a lemma of int.bend", () => {
    const dir = workCopy("int-lemmas");
    onlyTypesConfig(dir);
    writeFileSync(join(dir, "src/sums.ts"), 'import type { Int } from "@bend-bridge/ts";\n\n/** @bend-ts */\nexport function add(a: Int, b: Int): Int {\n  return a + b;\n}\n');
    writeFileSync(join(dir, "src/sums.laws.ts"), 'import { eq, law, type Int } from "@bend-bridge/ts";\nimport { add } from "./sums.ts";\n\nexport const adding_zero_changes_nothing = law((a: Int) => eq(add(a, 0), a));\n');
    const b = build(dir);
    expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
    expect(b.code).toBe(0);
    const { laws } = JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as BuildReport;
    expect(laws.find((l) => l.name === "adding_zero_changes_nothing")?.proof).toMatchObject({ by: "bend-ts", how: { uses: ["BendBridgeInt.Int.lemma.add_zero_right"] } });
    expect(b.out).toContain(", using Int.lemma.add_zero_right;");
  }, T);
});

describe("a config that leaves fields out", () => {
  test("with only \"types\", everything generated goes under bend-ts/, which git ignores", () => {
    const dir = workCopy("only-types");
    onlyTypesConfig(dir);
    const first = build(dir);
    expect(first.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
    expect(first.code).toBe(0);
    const files = Object.keys(generated(dir));
    for (const f of ["types.bend", "int.bend", "nat.bend", "string.bend", "list.bend", "types.gen.ts", "proven-ts.bend", "laws-ts.bend", "proofs-ts.bend", "check-ts.bend", "proven.mjs", "proven.gen.ts"]) expect(files).toContain(`bend-ts/${f}`);
    expect(files.filter((f) => !f.startsWith("bend-ts/")).sort()).toEqual(["bend-ts.lock.json", "bend-ts.report.json"]);
    expect(readFileSync(join(dir, "bend-ts/.gitignore"), "utf8")).toBe("*\n");
    expect(cli(["check"], dir)).toEqual({ code: 0, out: "bend-ts: the build is current.\n" });

    // Deleting the .gitignore, to commit the generated files, sticks.
    rmSync(join(dir, "bend-ts/.gitignore"));
    expect(build(dir).code).toBe(0);
    expect(existsSync(join(dir, "bend-ts/.gitignore"))).toBe(false);
  }, T);

  test("a bend-ts/ folder that holds a file of the developer's gets no .gitignore", () => {
    const dir = workCopy("own-in-folder");
    writeFileSync(join(dir, "bend-ts.json"), '{ "types": "src/types.ts", "proofs": "bend-ts/mine.bend" }\n');
    expect(build(dir).code).toBe(0);
    expect(existsSync(join(dir, "bend-ts/types.bend"))).toBe(true);
    expect(existsSync(join(dir, "bend-ts/.gitignore"))).toBe(false);
  }, T);

  test("with only \"prove\", the listed file's functions are proven and every other field has its default", () => {
    const dir = workCopy("only-prove");
    writeFileSync(join(dir, "bend-ts.json"), '{ "prove": ["src/payments.ts"] }\n');
    edit(join(dir, "src/payments.ts"), " * @bend-ts\n", "");
    const b = build(dir);
    expect(b.out).toContain("@bend-ts: src/payments.ts#step");
    expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
    expect(b.code).toBe(0);
    expect(cli(["check"], dir)).toEqual({ code: 0, out: "bend-ts: the build is current.\n" });
  }, T);

  test("with no config file, the types come from the tagged function's signature and the comparison runs", () => {
    const dir = workCopy("no-config");
    rmSync(join(dir, "bend-ts.json"));
    // One of the signature's types lives beside the function, the other in another file.
    edit(join(dir, "src/payments.ts"), 'import type { PaymentEvent, PaymentState } from "./types.ts";', 'import type { PaymentState } from "./types.ts";\nimport type { Nat } from "@bend-bridge/ts";\n\nexport type PaymentEvent =\n  | { type: "pay"; amountCents: Nat }\n  | { type: "refund" }\n  | { type: "decline" };');
    const b = build(dir);
    expect(b.out).toContain("[6] comparing the translation with your TS");
    expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
    expect(b.code).toBe(0);
    const codecs = readFileSync(join(dir, "bend-ts/types.gen.ts"), "utf8");
    expect(codecs).toContain('$rt.Codec<import("../src/payments.js").PaymentEvent, B_PaymentEvent>');
    expect(codecs).toContain('$rt.Codec<import("../src/types.js").PaymentState, B_PaymentState>');
    expect(codecs).not.toContain("LineItem");
    // The types' files are inputs of the build, so a change in one makes it stale.
    expect(cli(["check"], dir)).toEqual({ code: 0, out: "bend-ts: the build is current.\n" });
    appendFileSync(join(dir, "src/types.ts"), "\n// a change\n");
    expect(cli(["check"], dir).out).toContain("input changed: src/types.ts");
  }, T);

  test("a change in a file that only declares or re-exports a type's alias makes the build stale", () => {
    const dir = workCopy("aliases-elsewhere");
    onlyTypesConfig(dir);
    const src = (name: string) => join(dir, "src", name);
    // Cents reaches a type's field through two `export *` files, and a law's parameter through a file of its own.
    writeFileSync(src("money.ts"), 'import type { Nat } from "@bend-bridge/ts";\n\nexport type Cents = Nat;\n');
    writeFileSync(src("units.ts"), 'export * from "./money.ts";\n');
    writeFileSync(src("shared.ts"), 'export * from "./units.ts";\nexport * from "./unrelated.ts";\n');
    writeFileSync(src("amounts.ts"), 'export type { Cents as Amount } from "./money.ts";\n');
    writeFileSync(src("unrelated.ts"), "export type Unrelated = string;\n");
    edit(src("types.ts"), 'import type { Int, Nat } from "@bend-bridge/ts";', 'import type { Int, Nat } from "@bend-bridge/ts";\nimport type { Cents } from "./shared.ts";');
    edit(src("types.ts"), '{ type: "pay"; amountCents: Nat }', '{ type: "pay"; amountCents: Cents }');
    edit(src("payments.laws.ts"), 'import { step } from "./payments.ts";', 'import type { Amount } from "./amounts.ts";\nimport { step } from "./payments.ts";');
    edit(src("payments.laws.ts"), "refund_returns_the_amount = law((a: Nat)", "refund_returns_the_amount = law((a: Amount)");
    const b = build(dir);
    expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK");
    expect(b.code).toBe(0);
    expect(cli(["check"], dir)).toEqual({ code: 0, out: "bend-ts: the build is current.\n" });

    edit(src("money.ts"), "Cents = Nat;", "Cents = Nat | null;");
    const changed = cli(["check"], dir);
    expect(changed.code).toBe(1);
    expect(changed.out).toContain("input changed: src/money.ts");
    expect(changed.out).toContain("a build stops at src/payments.ts:");
    edit(src("money.ts"), "Cents = Nat | null;", "Cents = Nat;");

    for (const name of ["units.ts", "shared.ts", "amounts.ts"]) {
      appendFileSync(src(name), "// a change\n");
      expect(cli(["check"], dir).out).toContain(`input changed: src/${name}`);
    }
    appendFileSync(src("unrelated.ts"), "// a change\n");
    const { out } = cli(["check"], dir);
    expect(out).toContain("3 change(s) since the last build");
    expect(out).not.toContain("unrelated.ts");
  }, T);

  test("with no types file and nothing selected, the build names both ways to select a function", () => {
    const dir = workCopy("nothing-selected");
    rmSync(join(dir, "bend-ts.json"));
    rmSync(join(dir, "src/payments.laws.ts"));
    edit(join(dir, "src/payments.ts"), " * @bend-ts\n", "");
    const b = build(dir);
    expect(b.code).toBe(1);
    expect(b.out).toContain("bend-ts: there is nothing to prove: no function is selected (nothing was written)");
    expect(b.out).toContain("put @bend-ts in the doc comment above an exported function");
    expect(b.out).toContain('{ "prove": ["src/payments.ts"] }');
    expect(generated(dir)).toEqual({});
  }, T);
});

describe("a rebuild", () => {
  test("tries the last build's proofs first, also after a change that keeps the laws true", () => {
    const dir = workCopy("rebuild");
    const first = build(dir);
    expect(first.code).toBe(0);
    expect(first.out).toContain(": 2 found by bend-ts, 0 from bend/proofs.bend");
    const again = cli(["build", "--force"], dir);
    expect(again.code).toBe(0);
    expect(again.out).toContain(": 2 found by bend-ts (2 from the last build), 0 from bend/proofs.bend");

    // No law is about a refund before the payment.
    edit(join(dir, "src/payments.ts"), '        case "refund":\n          return state;', '        case "refund":\n          return { status: "failed" };');
    const changed = build(dir);
    expect(changed.out).toContain("(2 from the last build)");
    expect(changed.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
    expect(changed.code).toBe(0);
  }, T);
});

describe("a generic function with laws at two types", () => {
  test("is proven, compared and reported once for each", () => {
    const dir = workCopy("generic-build", "access");
    edit(join(dir, "bend-ts.json"), '"prove": [', '"prove": ["src/util.ts", ');
    writeFileSync(join(dir, "src", "util.ts"), "/** The item at the front. */\n\nexport function first<T>(items: T[]): T | undefined {\n  return items[0];\n}\n");
    writeFileSync(join(dir, "src", "util.laws.ts"), 'import { eq, law, type Nat } from "@bend-bridge/ts";\nimport { first } from "./util.ts";\nexport const first_name = law((a: string, more: string[]) => eq(first([a, ...more]), a));\nexport const first_count = law((n: Nat, more: Nat[]) => eq(first([n, ...more]), n));\n');
    const b = build(dir);
    expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
    expect(b.code).toBe(0);
    for (const line of ["first<string> (src/util.ts:3)", "first<Nat> (src/util.ts:3)"]) expect(b.out).toContain(line);
    const { functions } = JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as BuildReport;
    const own = functions.filter((f) => f.name.startsWith("first<"));
    expect(own.map((f) => [f.name, f.laws])).toEqual([["first<string>", ["first_name"]], ["first<Nat>", ["first_count"]]]);
    for (const { compared } of own) expect([compared.reading, compared.agreed]).toEqual([compared.cases, compared.cases]);
    const gen = readFileSync(join(dir, "bend-ts", "proven.gen.ts"), "utf8");
    for (const def of ["first_string", "first_Nat"]) expect(gen).toContain(`["${def}"]: $rt.bind(`);
    expect(tsc(dir)).toEqual({ code: 0, out: "" });
    expect(cli(["check"], dir)).toEqual({ code: 0, out: "bend-ts: the build is current.\n" });
  }, 600_000);
});

describe("a function that returns a generic result", () => {
  test("is proven, compared and bound for the type it is used with", () => {
    const dir = workCopy("generic-result", "access");
    edit(join(dir, "bend-ts.json"), '"prove": [', '"prove": ["src/seats.ts", ');
    writeFileSync(join(dir, "src", "result.ts"), "export type Result<T> = { ok: true; value: T } | { ok: false; reason: string };\n");
    writeFileSync(join(dir, "src", "seats.ts"), 'import type { Nat } from "@bend-bridge/ts";\nimport type { Result } from "./result.ts";\n\nexport function seats(asked: Nat): Result<Nat> {\n  if (asked === 0) return { ok: false, reason: "none asked" };\n  return { ok: true, value: asked };\n}\n');
    writeFileSync(join(dir, "src", "seats.laws.ts"), 'import { eq, law } from "@bend-bridge/ts";\nimport { seats } from "./seats.ts";\nexport const none_refused = law(() => eq(seats(0), { ok: false, reason: "none asked" }));\n');
    const b = build(dir);
    expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
    expect(b.code).toBe(0);
    const { functions } = JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as BuildReport;
    const own = functions.find((f) => f.name === "seats");
    expect([own?.laws, own?.compared.agreed]).toEqual([["none_refused"], own?.compared.cases]);
    expect(readFileSync(join(dir, "bend-ts", "proven.gen.ts"), "utf8")).toContain("(asked: Nat) => Result<Nat>");
    expect(tsc(dir)).toEqual({ code: 0, out: "" });
    expect(cli(["check"], dir)).toEqual({ code: 0, out: "bend-ts: the build is current.\n" });
  }, 600_000);
});

describe("a parameter that is a string or a number", () => {
  test("is told apart by typeof: its laws are proven, and both cases are compared", async () => {
    const dir = workCopy("plain-union-build", "access");
    edit(join(dir, "bend-ts.json"), '"prove": [', '"prove": ["src/label.ts", ');
    writeFileSync(join(dir, "src", "label.ts"), 'import type { Nat } from "@bend-bridge/ts";\n\nexport function describe(value: string | Nat): string {\n  if (typeof value === "string") return value;\n  return `#${value}`;\n}\n');
    writeFileSync(join(dir, "src", "label.laws.ts"), 'import { eq, law } from "@bend-bridge/ts";\nimport { describe } from "./label.ts";\nexport const text_is_itself = law(() => eq(describe("a"), "a"));\nexport const number_is_marked = law(() => eq(describe(7), "#7"));\n');
    const b = build(dir);
    expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
    expect(b.code).toBe(0);
    const { functions, laws } = JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as BuildReport;
    const own = functions.find((f) => f.name === "describe");
    expect(own?.laws).toEqual(["text_is_itself", "number_is_marked"]);
    expect([own?.compared.reading, own?.compared.agreed, own?.compared.pairs]).toEqual([own?.compared.cases, own?.compared.cases, { covered: 2, of: 2 }]);
    for (const name of ["text_is_itself", "number_is_marked"]) expect(laws.find((l) => l.name === name)?.proof).toMatchObject({ by: "bend-ts" });
    expect(tsc(dir)).toEqual({ code: 0, out: "" });
    const { proven } = await importGenerated<{ proven: { readonly describe: (value: unknown) => string } }>(join(dir, "bend-ts", "proven.gen.ts"));
    expect([proven.describe("a"), proven.describe(7)]).toEqual(["a", "#7"]);
    expect(() => proven.describe(true)).toThrow("describe(arg 0): expected a string or number, got boolean true");
  }, 600_000);
});

describe("exported aliases and self-referencing types", () => {
  const dir = workCopy("aliases");
  appendFileSync(
    join(dir, "src/types.ts"),
    `
export type Balances = Record<string, Nat>;
export type Tags = string[];
export type MaybeCents = Nat | null;
export interface Wallet {
  balances: Balances;
  tags: Tags;
  cents: MaybeCents;
}
export interface TreeNode {
  label: string;
  children: TreeNode[];
}
`,
  );
  const b = build(dir);

  test("aliases of maps, arrays and nullable numbers are used inline, not as Bend types", () => {
    expect(b.code).toBe(0);
    const types = readFileSync(join(dir, "bend/types.bend"), "utf8");
    expect(types).toContain("type Wallet is Data:\n  Wallet{balances: Map<&2, Nat>, tags: List<&2, String>, cents: Maybe<&2, Nat>}");
    expect(types).toContain("type TreeNode is Data:\n  TreeNode{label: String, children: List<&2, TreeNode>}");
    for (const alias of ["Balances", "Tags", "MaybeCents"]) expect(types).not.toContain(`type ${alias} is Data:`);
    const r = tsc(dir);
    expect(r.out).toBe("");
    expect(r.code).toBe(0);
  }, T);

  test("a self-referencing type's codec imports and round-trips", async () => {
    const T = await importGenerated<{ TreeNode: GeneratedCodec }>(join(dir, "src/bend/types.gen.ts"));
    const tree = { label: "a", children: [{ label: "b", children: [] }] };
    expect(T.TreeNode.fromBend(T.TreeNode.toBend(tree))).toEqual(tree);
  }, T);
});

describe("the build stops", () => {
  const addDisputed = (dir: string) => edit(join(dir, "src/types.ts"), '  | { status: "failed" };', '  | { status: "failed" }\n  | { status: "disputed" };');

  test("TS types changed but not rebuilt: tsc fails in the generated codecs", () => {
    const dir = workCopy("drift-no-rebuild");
    expect(build(dir).code).toBe(0);
    addDisputed(dir);
    const r = tsc(dir);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("src/bend/types.gen.ts");
    expect(r.out).toContain("Property 'disputed' is missing");
  }, T);

  test("TS values, cases or fields removed but not rebuilt: tsc names the stale ones", () => {
    const dir = workCopy("drift-removed");
    expect(build(dir).code).toBe(0);
    edit(join(dir, "src/types.ts"), 'currency: "usd" | "eur" | "gbp";', 'currency: "usd" | "eur";');
    edit(join(dir, "src/types.ts"), '  | { type: "refund" }\n  | { type: "decline" };', '  | { type: "refund" };');
    edit(join(dir, "src/types.ts"), "  expedited: boolean;\n", "");
    const r = tsc(dir);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("src/bend/types.gen.ts");
    for (const what of ["values", "tags", "fields"]) expect(r.out).toContain(`ERROR: these ${what} are not in the TS type (rebuild)`);
  }, T);

  test("TS types changed and rebuilt: the build refuses until the code handles the new case", () => {
    const dir = workCopy("drift-rebuild");
    expect(build(dir).code).toBe(0);
    const before = tsSide(dir);
    addDisputed(dir);
    const r = build(dir);
    expect(r.code).toBe(1);
    // The TS step's switch doesn't handle "disputed", so TypeScript finds a path with no result.
    expect(r.out).toContain("Function lacks ending return statement and return type does not include 'undefined'.");
    expect(tsSide(dir)).toEqual(before);
  }, T);

  test("a code change breaks a law: the failing proof is shown, the TS side is untouched", () => {
    const dir = workCopy("broken-law");
    expect(build(dir).code).toBe(0);
    const before = tsSide(dir);
    // A refunded payment can now be refunded again, which breaks nothing_left_after_refund.
    edit(join(dir, "bend/payment.bend"), "    case T.Refunded{amt}: 0n", "    case T.Refunded{amt}: amt");
    const r = build(dir);
    expect(r.code).toBe(1);
    expect(r.out).toContain("SOME PROOFS FAIL");
    expect(r.out).toContain("nothing_left_after_refund");
    expect(tsSide(dir)).toEqual(before);
  }, T);

  test("a law that doesn't hold for the TS is named with its file and line", () => {
    const dir = workCopy("law-place-in-failure");
    edit(join(dir, "src/payments.ts"), '    case "paid":\n', '    case "paid":\n      if (event.type === "pay") return { status: "paid", amountCents: event.amountCents };\n');
    const r = build(dir);
    expect(r.code).toBe(1);
    expect(r.out).toContain("  - first_pay_wins (src/payments.laws.ts:8): left side ");
  }, T);

  test("first run, before any Bend code exists: writes the Bend types and says what to write next", () => {
    const dir = workCopy("first-run");
    rmSync(join(dir, "bend/payment.bend"));
    rmSync(join(dir, "bend/LAWS.bend"));
    const r = build(dir);
    expect(r.code).toBe(1);
    expect(r.out).toContain("bend-ts: your Bend types are ready in bend/types.bend; now write bend/LAWS.bend and bend/payment.bend");
    expect(r.out).toContain("import ./types.bend as T");
    expect(existsSync(join(dir, "bend/types.bend"))).toBe(true);
    expect(existsSync(join(dir, "src/bend"))).toBe(false);
  }, T);

  test("a law with no proof stops the build", () => {
    const dir = workCopy("missing-proof");
    edit(join(dir, "bend/LAWS.bend"), "def empty_cart_is_free():\n  {==}\n", "");
    const r = build(dir);
    expect(r.code).toBe(1);
    expect(r.out).toContain("this law has no proof: empty_cart_is_free");
    expect(existsSync(join(dir, "src/bend/payment.gen.ts"))).toBe(false);
  }, T);
});

describe("the CLI", () => {
  const dir = workCopy("cli");
  const pkg = JSON.parse(readFileSync(join(import.meta.dir, "..", "package.json"), "utf8")) as { version: string };

  test("--version and --help", () => {
    expect(cli(["--version"], dir)).toEqual({ code: 0, out: `${pkg.version}\n` });
    const h = cli(["--help"], dir);
    expect(h.code).toBe(0);
    expect(h.out).toContain("bend-ts build [config]");
  });

  test("without TypeScript installed, --help and --version work and build says what to install", () => {
    expect(cliWithoutTypescript(["--version"], dir)).toEqual({ code: 0, out: `${pkg.version}\n` });
    expect(cliWithoutTypescript(["--help"], dir).code).toBe(0);
    const r = cliWithoutTypescript(["build"], dir);
    expect(r.code).toBe(1);
    expect(r.out).toContain("bend-ts: `bend-ts build` needs TypeScript 7.1 or newer in your project: npm i -D typescript@^7.1");
  });

  test("TypeScript installed only in a parent folder is found", () => {
    // Outside the repo, so no other TypeScript is above the project.
    const parent = mkdtempSync(join(tmpdir(), "bend-ts-"));
    try {
      const app = join(parent, "app");
      copyExample("payments", app, parent);
      expect(existsSync(join(app, "node_modules"))).toBe(false);
      const b = build(app);
      expect(b.out).toContain("bend-ts: done. ALL PROOFS CHECK");
      expect(b.code).toBe(0);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  }, T);

  test("with no TypeScript in the project or above it, the error lists the folders tried, nearest first", () => {
    const parent = realpathSync(mkdtempSync(join(tmpdir(), "bend-ts-")));
    try {
      const app = join(parent, "app");
      mkdirSync(app);
      const r = cli(["build"], app);
      expect(r.code).toBe(1);
      expect(r.out).toContain(`  typescript isn't in any of:\n    ${join(app, "node_modules")}\n    ${join(parent, "node_modules")}\n`);
      expect(r.out).toContain("bend-ts: `bend-ts build` needs TypeScript 7.1 or newer in your project: npm i -D typescript@^7.1");
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  test("your functions run under bun from PATH, else under Node, and never under bend-ts's own executable", () => {
    if (process.platform === "win32") return; // the stand-ins are shell scripts
    const app = workCopy("runner");
    onlyTypesConfig(app);
    const ran = join(app, "ran.txt");
    // Stand-ins that note the file they are given, then run it for real.
    const install = (folder: string, name: string, real: string) => {
      const file = join(app, folder, name);
      mkdirSync(join(app, folder), { recursive: true });
      writeFileSync(file, `#!/bin/sh\necho "${name} $1" >> "${ran}"\nexec "${real}" "$@"\n`);
      chmodSync(file, 0o755);
      return join(app, folder);
    };
    const node = Bun.which("node");
    if (node === null) throw new Error("this test needs node on PATH");
    const both = install("both", "bun", process.execPath);
    install("both", "node", node);
    const onlyNode = install("only-node", "node", node);
    const runners = (exe: string): readonly string[] => readFileSync(ran, "utf8").split("\n").filter((line) => line.startsWith(`${exe} ${join(app, ".bend-ts-")}`) && line.endsWith("-check.ts"));

    expect(cli(["build"], app, both).out).toContain("bend-ts: done. ALL PROOFS CHECK");
    expect(runners("bun")).not.toEqual([]);
    expect(readFileSync(ran, "utf8")).not.toContain("node ");

    rmSync(ran);
    writeFileSync(join(app, "bend-ts.json"), '{ "types": "src/types.ts", "importExtension": ".ts" }\n');
    expect(cli(["build"], app, onlyNode).out).toContain("bend-ts: done. ALL PROOFS CHECK");
    expect(runners("node")).not.toEqual([]);
  }, T);

  test("unknown arguments exit 2 with the usage", () => {
    const r = cli(["biuld"], dir);
    expect(r.code).toBe(2);
    expect(r.out).toContain("bend-ts: unknown arguments: biuld");
  });

  test("a missing config says what's missing", () => {
    const r = cli(["build", "nope.json"], dir);
    expect(r.code).toBe(1);
    expect(r.out).toContain("bend-ts: no config at nope.json");
  });

  test("a \"prove\" that isn't a list says what it must be", () => {
    const wrong = workCopy("prove-not-a-list");
    edit(join(wrong, "bend-ts.json"), '"verdict": true,', '"verdict": true,\n  "prove": "src",');
    const r = build(wrong);
    expect(r.code).toBe(1);
    expect(r.out).toContain('bend-ts.json: "prove" must be a list of paths, e.g. ["src/payments.ts", "src/billing/**"] (see the @bend-bridge/ts README for bend-ts.json)');
    expect(generated(wrong)).toEqual({});
  }, T);

  test("generated code imports the runtime by package name, relative files with .js", () => {
    expect(build(dir).code).toBe(0);
    const codecs = readFileSync(join(dir, "src/bend/types.gen.ts"), "utf8");
    const bindings = readFileSync(join(dir, "src/bend/payment.gen.ts"), "utf8");
    expect(codecs).toContain('import * as $rt from "@bend-bridge/ts";');
    expect(codecs).toContain('import type * as $App from "../types.js";');
    expect(codecs).toContain('import $Builders from "./types.mjs";');
    expect(bindings).toContain('import * as $T from "./types.gen.js";');
    expect(bindings).toContain('import $Core from "./payment.mjs";');
    expect(bindings).not.toContain("moduleCtx");
    expect(bindings).toMatch(/Proof status at build time: .*; Bend \d+\.\d+\.\d+/);
  }, T);
});

describe("output paths and optional nullable fields", () => {
  test("an output that would overwrite another stops the build before anything is written", () => {
    const dir = workCopy("collision");
    edit(join(dir, "bend-ts.json"), '"out": "src/bend/payment"', '"out": "src/bend/types"');
    const b = build(dir);
    expect(b.code).toBe(1);
    expect(b.out).toContain("the Map builders (beside codecs) and bend/payment.bend's compiled module (out) would both be written to src/bend/types.mjs; give them different paths in bend-ts.json (nothing was written)");
    expect(generated(dir)).toEqual({});
  }, T);

  test("`x?: T | null` builds, passes strict tsc, and both absences cross", async () => {
    const dir = workCopy("nullish");
    appendFileSync(join(dir, "src/types.ts"), "\nexport type Memo = { text?: string | null };\n");
    const b = build(dir);
    expect(b.code).toBe(0);
    const t = tsc(dir);
    expect(t.out).toBe("");
    expect(t.code).toBe(0);
    const { Memo } = await importGenerated<{ Memo: GeneratedCodec }>(join(dir, "src/bend/types.gen.ts"));
    expect(Memo.fromBend(Memo.toBend({}))).toEqual({ text: null });
    expect(Memo.fromBend(Memo.toBend({ text: null }))).toEqual({ text: null });
    expect(Memo.fromBend(Memo.toBend({ text: "hi" }))).toEqual({ text: "hi" });
  }, T);
});

describe("R3: paths and generated code", () => {
  test("the config, a symlinked input and a case-folded input are never overwritten (#23, #1)", () => {
    const dir = workCopy("protect");
    edit(join(dir, "bend-ts.json"), '"bendTypes": "bend/types.bend"', '"bendTypes": "bend-ts.json"');
    const b = build(dir);
    expect(b.code).toBe(1);
    expect(b.out).toContain("bend-ts.json would be written as the Bend types (bendTypes), but it is the config (bend-ts.json); give them different paths in bend-ts.json (nothing was written)");
    edit(join(dir, "bend-ts.json"), '"bendTypes": "bend-ts.json"', '"bendTypes": "bend/types.bend"');
    if (process.platform === "linux") {
      symlinkSync(join(dir, "src/types.ts"), join(dir, "src/alias.ts"));
      edit(join(dir, "bend-ts.json"), '"codecs": "src/bend/types.gen.ts"', '"codecs": "src/alias.ts"');
      expect(build(dir).out).toContain("src/alias.ts would be written as the codecs (codecs), but it is your TS types (types)");
    } else {
      edit(join(dir, "bend-ts.json"), '"codecs": "src/bend/types.gen.ts"', '"codecs": "src/Types.ts"');
      expect(build(dir).out).toContain("src/Types.ts would be written as the codecs (codecs), but it is your TS types (types)");
    }
  }, T);

  test("R4: a hard link, a dangling symlink and a handwritten int.bend are never overwritten (#1, #2, #3)", () => {
    const dir = workCopy("r4-protect");
    const mine = "# my own Int library\n";
    writeFileSync(join(dir, "bend/int.bend"), mine);
    const own = build(dir);
    expect(own.code).toBe(1);
    expect(own.out).toContain("your types use Int, so bend-ts puts its int.bend at bend/int.bend, but a file of your own is there");
    expect(readFileSync(join(dir, "bend/int.bend"), "utf8")).toBe(mine);
    rmSync(join(dir, "bend/int.bend"));
    if (process.platform !== "linux") return;
    const types = readFileSync(join(dir, "src/types.ts"), "utf8");
    mkdirSync(join(dir, "src/bend"), { recursive: true });
    linkSync(join(dir, "src/types.ts"), join(dir, "src/bend/types.gen.ts"));
    expect(build(dir).out).toContain("src/bend/types.gen.ts would be written as the codecs (codecs), but it is your TS types (types)");
    expect(readFileSync(join(dir, "src/types.ts"), "utf8")).toBe(types);
    rmSync(join(dir, "src/bend/types.gen.ts"));
    rmSync(join(dir, "bend/payment.bend"));
    symlinkSync("payment.bend", join(dir, "bend/types.bend"));
    expect(build(dir).out).toContain("bend/types.bend would be written as the Bend types (bendTypes), but it is the Bend module bend/payment.bend");
    expect(existsSync(join(dir, "bend/payment.bend"))).toBe(false);
  }, T);

  test("first run: a module in a subfolder is told its own import path (#22)", () => {
    const dir = workCopy("subfolder");
    edit(join(dir, "bend-ts.json"), '"bend": "bend/payment.bend"', '"bend": "bend/payments/replay.bend"');
    const b = build(dir);
    expect(b.code).toBe(1);
    expect(b.out).toContain("bend/payments/replay.bend   (the functions to prove and call from TS; `import ../types.bend as T`)");
  }, T);

  test("the build API lists int.bend among the written files (#25)", async () => {
    const dir = workCopy("api");
    const r = await buildProject(join(dir, "bend-ts.json"));
    expect(r.written).toContain(join(dir, "bend", "int.bend"));
  }, T);

  test("a module named core, a hidden codecs folder, __proto__, readonly and */ in a law all build and pass strict tsc (#11, #20, #14, #16, #18)", async () => {
    const dir = workCopy("names");
    edit(join(dir, "bend-ts.json"), '"codecs": "src/bend/types.gen.ts"', '"codecs": "src/bend/.generated/types.gen.ts"');
    edit(join(dir, "bend-ts.json"), '"out": "src/bend/payment"', '"out": "src/bend/core"');
    appendFileSync(join(dir, "src/types.ts"), '\nexport type Mode = "__proto__" | "cash";\nexport type Basket = { items: readonly string[]; mode: Mode };\n');
    edit(join(dir, "bend/LAWS.bend"), "# Once refunded, no later event of any kind changes the payment.\n", "# Once refunded, no later event of any kind changes the payment.\n# Applies to paths matching */orders\n");
    for (const file of ["server.ts", "neg-ledger.ts"]) {
      const source = join(dir, "src", file);
      const updated = readFileSync(source, "utf8").replace('./bend/payment.gen.ts', './bend/core.gen.ts').replaceAll(/\bpayment\b/g, "core");
      writeFileSync(source, updated);
    }
    const b = build(dir);
    expect(b.out).toContain("bend-ts: done.");
    const t = tsc(dir);
    expect(t.out).toBe("");
    expect(t.code).toBe(0);
    expect(readFileSync(join(dir, "src/bend/core.gen.ts"), "utf8")).toContain("*\\/orders");
    const C = await importGenerated<{ Mode: GeneratedCodec; Basket: GeneratedCodec }>(join(dir, "src/bend/.generated/types.gen.ts"));
    expect(C.Mode.fromBend(C.Mode.toBend("__proto__"))).toBe("__proto__");
    expect(C.Basket.fromBend(C.Basket.toBend({ items: ["a"], mode: "cash" }))).toEqual({ items: ["a"], mode: "cash" });
    const { core } = await importGenerated<{ core: Pick<Payment, "net"> }>(join(dir, "src/bend/core.gen.ts"));
    expect(core.net([1, -2])).toBe(-1);
  }, T);
});
