// End to end: an existing TS function marked @bend-ts is translated, its TS laws are run and
// proven, the app calls the proven version, and every way the bridge must stop does stop.
import { describe, expect, test } from "bun:test";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, cli, edit, generated, importGenerated, tsc, workCopy } from "./helpers.ts";

const T = { timeout: 180_000 };
type Step = (state: unknown, event: unknown) => unknown;

describe("an existing TS function, proven end to end", () => {
  const dir = workCopy("translate");
  const b = build(dir);

  test("the build finds step by its tag, runs its TS laws, proves them, and compares the translation", () => {
    expect(b.out).toContain("@bend-ts: src/payments.ts#step");
    expect(b.out).toContain("[2] running 2 law(s) against your TS, 200 cases each");
    expect(b.out).toContain("[4] proving bend/laws-ts.bend with Bend");
    expect(b.out).toContain("step: agrees on 200 of 200 inputs");
    expect(b.code).toBe(0);
  }, T);

  test("the translation is the Bend of the TS, and the laws are about it", () => {
    const bend = readFileSync(join(dir, "bend/proven-ts.bend"), "utf8");
    expect(bend).toContain("def step(state: T.PaymentState, event: T.PaymentEvent) -> T.PaymentState:\n  match state:");
    expect(bend).toContain("        case T.Pay{event_amountCents}: T.Paid{state_amountCents}");
    const laws = readFileSync(join(dir, "bend/laws-ts.bend"), "utf8");
    expect(laws).toContain("  {P.step(P.step(T.Pending{}, T.Pay{a}), T.Pay{b}) == T.Paid{a} : T.PaymentState}\n\n# Both sides compute to T.Paid{a}.\ndef first_pay_wins(a, b):\n  {==}");
  }, T);

  test("the proven entry has the original's exact type and runs the Bend translation", async () => {
    const entry = readFileSync(join(dir, "src/payments.proven.ts"), "utf8");
    expect(entry).toContain("export const step: typeof $Original.step = $Proven[\"step\"];");
    expect(entry).toContain("$Assert<$Same<typeof $Original.step, typeof $Proven[\"step\"]>>");
    const r = tsc(dir);
    expect(r.out).toBe("");
    const { step } = await importGenerated<{ step: Step }>(join(dir, "src/payments.proven.ts"));
    expect(step({ status: "pending" }, { type: "pay", amountCents: 7 })).toEqual({ status: "paid", amountCents: 7 });
    expect(step({ status: "paid", amountCents: 7 }, { type: "pay", amountCents: 9 })).toEqual({ status: "paid", amountCents: 7 });
  }, T);

  test("hand-written Bend calls the translated step (one owner): replay runs it", async () => {
    const { payment } = await importGenerated<{ payment: { replay: (e: unknown[], s: unknown) => unknown } }>(join(dir, "src/bend/payment.gen.ts"));
    expect(payment.replay([{ type: "pay", amountCents: 5 }, { type: "refund" }], { status: "pending" })).toEqual({ status: "refunded", amountCents: 5 });
  }, T);

  test("bend-ts check passes on the build, and fails once a source moves on", () => {
    const ok = cli(["check"], dir);
    expect(ok.out).toContain("bend-ts: the build is current.");
    expect(ok.code).toBe(0);
    appendFileSync(join(dir, "src/payments.ts"), "\n// edited after the build\n");
    const stale = cli(["check"], dir);
    expect(stale.out).toContain("input changed: src/payments.ts");
    expect(stale.code).toBe(1);
  }, T);
});

describe("the bridge stops", () => {
  /** A fresh copy built once, so each case changes one thing after a good build. */
  const built = (name: string) => {
    const dir = workCopy(name);
    expect(build(dir).code).toBe(0);
    return { dir, before: generated(dir) };
  };
  const unchanged = (dir: string, before: Record<string, string>) => expect(generated(dir)).toEqual(before);

  test("a broken transition fails its TS law with a shrunk counterexample, and nothing is written", () => {
    const { dir, before } = built("broken-transition");
    edit(join(dir, "src/payments.ts"), "    case \"paid\":\n", "    case \"paid\":\n      if (event.type === \"pay\") return { status: \"paid\", amountCents: event.amountCents };\n");
    const r = build(dir);
    expect(r.out).toContain("1 law(s) don't hold for your TS, so they can't be proven (nothing was written; replay with BEND_TS_SEED=");
    expect(r.out).toMatch(/- first_pay_wins: left side \{ "status": "paid", "amountCents": \d+ \} isn't the right side \{ "status": "paid", "amountCents": \d+ \}\n {6}on: \d+, \d+/);
    expect(r.code).toBe(1);
    unchanged(dir, before);
  }, T);

  test("a step that returns its input unchanged is rejected", () => {
    const { dir, before } = built("identity-step");
    const file = join(dir, "src/payments.ts");
    const src = readFileSync(file, "utf8");
    writeFileSync(file, src.slice(0, src.indexOf("  switch (state.status)")) + "  return state;\n}\n");
    const r = build(dir);
    expect(r.code).toBe(1);
    expect(r.out).toContain("don't hold for your TS");
    unchanged(dir, before);
  }, T);

  test("app code that still calls the original is a bypass, named by file and line", () => {
    const { dir, before } = built("bypass");
    appendFileSync(join(dir, "src/server.ts"), '\nimport { step as rawStep } from "./payments.ts";\nconsole.log(rawStep({ status: "pending" }, { type: "decline" }));\n');
    const r = build(dir);
    expect(r.out).toMatch(/- src\/server\.ts:\d+\n {6}this reaches the original step, not the proven one\n {6}fix: import step from \.\/payments\.proven\.js/);
    expect(r.code).toBe(1);
    unchanged(dir, before);
  }, T);

  test("a construct the translator doesn't keep is refused with where, why and the fix", () => {
    const { dir } = built("refused");
    edit(join(dir, "src/payments.ts"), "  switch (state.status) {", "  const seen = 1;\n  void seen;\n  switch (state.status) {");
    const r = build(dir);
    expect(r.out).toMatch(/- src\/payments\.ts:\d+\n {6}a local variable \(`const` or `let`\) isn't translated yet\n {6}fix: write the value where it is used, or move the work into another @bend-ts function/);
    expect(r.code).toBe(1);
  }, T);

  test("a target with no law fails the build", () => {
    const { dir } = built("no-law");
    appendFileSync(join(dir, "src/payments.ts"), '\n/** @bend-ts */\nexport function settle(state: PaymentState): PaymentState {\n  return state;\n}\n');
    const r = build(dir);
    expect(r.out).toContain("settle has no law, so nothing about it would be proven");
    expect(r.code).toBe(1);
  }, T);

  test("a law with no proof prints its statement and the stub to paste", () => {
    const { dir } = built("no-proof");
    writeFileSync(join(dir, "bend/proofs.bend"), "def first_pay_wins(a, b):\n  {==}\n");
    const r = build(dir);
    expect(r.out).toContain("this law needs a proof in bend/proofs.bend: refund_returns_the_amount");
    expect(r.out).toContain("    # law refund_returns_the_amount:\n    #   for +a: Nat\n    #   {P.step(T.Paid{a}, T.Refund{}) == T.Refunded{a} : T.PaymentState}\n    def refund_returns_the_amount(a):\n      {==}");
    expect(r.code).toBe(1);
  }, T);

  test("a proof Bend rejects stops the build before any TS is written", () => {
    const { dir, before } = built("bad-proof");
    edit(join(dir, "bend/proofs.bend"), "def refund_returns_the_amount(a):\n  {==}", "def refund_returns_the_amount(a):\n  first_pay_wins(a, a)");
    const r = build(dir);
    expect(r.out).toContain("some laws in bend/laws-ts.bend are not proven; the build stops here");
    expect(r.code).toBe(1);
    expect(Object.fromEntries(Object.entries(generated(dir)).filter(([k]) => k.startsWith("src/")))).toEqual(Object.fromEntries(Object.entries(before).filter(([k]) => k.startsWith("src/"))));
  }, T);
});
