// End to end: an existing TS function marked @bend-ts is translated, its TS laws are run and
// proven, the app keeps calling the original, and every way the bridge must stop does stop.
import { describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, cli, edit, generated, importGenerated, onlyTypesConfig, tsc, workCopy } from "./helpers.ts";

const T = { timeout: 180_000 };

describe("an existing TS function, proven end to end", () => {
  const dir = workCopy("translate");
  const b = build(dir);

  test("the build finds step by its tag, runs its TS laws, proves them, and compares the translation", () => {
    expect(b.out).toContain("@bend-ts: src/payments.ts#step");
    expect(b.out).toContain("[2] running 2 law(s) against your TS, 200 cases each");
    expect(b.out).toContain("[4] proving 2 law(s) with Bend");
    expect(b.out).toContain(": 2 found by bend-ts, 0 from bend/proofs.bend");
    expect(b.code).toBe(0);
  }, T);

  test("the build reports what it showed about step, in its output and as JSON", () => {
    expect(b.out).toContain([
      "step (src/payments.ts:10)",
      "  runs: your original TypeScript",
      "  proven for its Bend translation: 2 laws",
      "    first_pay_wins (src/payments.laws.ts:8): proven by bend-ts, by computation; held on 200 sampled inputs, 9 of 9 case pairs",
      "    refund_returns_the_amount (src/payments.laws.ts:13): proven by bend-ts, by computation; held on 200 sampled inputs, 3 of 3 case pairs",
      "  compared with bend-ts's reading: agreed on 200 of 200 inputs",
      "  compared with the translation: agreed on 200 of 200 inputs, 12 of 12 case pairs",
      "  changes no law catches: ",
    ].join("\n"));
    expect(b.out).toContain("\ntrusted, not proven: ");
    expect(JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8"))).toMatchObject({
      verdict: true,
      laws: [{ name: "first_pay_wins", about: ["step"] }, { name: "refund_returns_the_amount", about: ["step"] }],
      functions: [{ name: "step", laws: ["first_pay_wins", "refund_returns_the_amount"] }],
    });
    expect(readFileSync(join(dir, "bend-ts.lock.json"), "utf8")).toContain('"bend-ts.report.json": ');
  }, T);

  test("the translation is the Bend of the TS, and the laws are about it", () => {
    const bend = readFileSync(join(dir, "bend/proven-ts.bend"), "utf8");
    expect(bend).toContain("def step(state: T.PaymentState, event: T.PaymentEvent) -> T.PaymentState:\n  match state:");
    expect(bend).toContain("        case T.Pay{event_amountCents}: T.Paid{state_amountCents}");
    const laws = readFileSync(join(dir, "bend/laws-ts.bend"), "utf8");
    expect(laws).toContain("  {P.step(P.step(T.Pending{}, T.Pay{a}), T.Pay{b}) == T.Paid{a} : T.PaymentState}\n");
    expect(laws).not.toContain("def ");
    const found = readFileSync(join(dir, "bend/proofs-ts.bend"), "utf8");
    expect(found).toContain("def L.first_pay_wins(a, b):\n  {==}");
    expect(found).toContain("def L.refund_returns_the_amount(a):\n  {==}");
    expect(existsSync(join(dir, "bend/proofs.bend"))).toBe(false);
    expect(readdirSync(join(dir, "bend")).filter((name) => name.includes("attempt"))).toEqual([]);
  }, T);

  test("the app imports the original step, and the build writes no *.proven.ts beside it", () => {
    expect(b.code).toBe(0);
    expect(readFileSync(join(dir, "src/server.ts"), "utf8")).toContain('import { step } from "./payments.ts";');
    expect(readdirSync(join(dir, "src"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".proven.ts"))).toEqual([]);
    expect(tsc(dir)).toEqual({ code: 0, out: "" });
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

describe("a helper the selected function calls", () => {
  test("an untagged, unexported helper is translated with it, and only the tagged function is compared and reported", () => {
    const dir = workCopy("helper");
    appendFileSync(join(dir, "src/payments.ts"), [
      "",
      "const isOpen = (state: PaymentState): boolean => {",
      '  if (state.status === "pending") return true;',
      "  return false;",
      "};",
      "",
      "/** @bend-ts */",
      "export function cancel(state: PaymentState): PaymentState {",
      '  if (isOpen(state)) return { status: "failed" };',
      "  return state;",
      "}",
      "",
    ].join("\n"));
    const laws = join(dir, "src/payments.laws.ts");
    edit(laws, 'import { step } from "./payments.ts";\n', 'import { cancel, step } from "./payments.ts";\n');
    appendFileSync(laws, '\nexport const cancel_closes = law(() => eq(cancel({ status: "pending" }), { status: "failed" }));\n');
    const r = build(dir);
    expect(r.out).toContain("[3] translating 3 function(s) to Bend");
    expect(r.out).toContain("bend-ts: done.");
    expect(r.code).toBe(0);
    expect(readFileSync(join(dir, "bend/proven-ts.bend"), "utf8")).toContain("def isOpen(");
    expect(readFileSync(join(dir, "src/bend/proven.gen.ts"), "utf8")).not.toContain("isOpen:");
    const report = JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as { functions: { name: string }[] };
    expect(report.functions.map((f) => f.name).sort()).toEqual(["cancel", "step"]);
  }, T);
});

/** A function to append to payments.ts: what a list of events does to a payment. */
const REPLAY = [
  "/** @bend-ts */",
  "export function replay(events: PaymentEvent[], start: PaymentState): PaymentState {",
  "  let state = start;",
  "  for (const e of events) state = step(state, e);",
  "  return state;",
  "}",
  "",
];

describe("a law that needs a helper law", () => {
  test("the helper bend-ts stated is proven with the laws, and only the report of the law it helps mentions it", () => {
    const dir = workCopy("helper-law");
    const file = join(dir, "src/payments.ts");
    edit(file, 'import type { PaymentEvent, PaymentState } from "./types.ts";', 'import type { Nat } from "@bend-bridge/ts";\nimport type { PaymentEvent, PaymentState } from "./types.ts";');
    appendFileSync(file, [
      "",
      ...REPLAY,
      "/** @bend-ts */",
      "export function amountKept(state: PaymentState): Nat {",
      '  if (state.status === "paid") return state.amountCents;',
      '  if (state.status === "refunded") return state.amountCents;',
      "  return 0;",
      "}",
      "",
    ].join("\n"));
    const laws = join(dir, "src/payments.laws.ts");
    edit(laws, 'import { step } from "./payments.ts";\n', 'import { amountKept, replay, step } from "./payments.ts";\nimport type { PaymentEvent } from "./types.ts";\n');
    appendFileSync(laws, '\nexport const amount_is_kept = law((events: PaymentEvent[], n: Nat) => eq(amountKept(replay(events, { status: "paid", amountCents: n })), n));\n');
    const r = build(dir);
    expect(r.out).toContain("[4] proving 3 law(s) with Bend");
    expect(r.out).toContain(": 3 found by bend-ts, 0 from bend/proofs.bend");
    expect(r.out).toMatch(/ {2}proven for its Bend translation: 1 law\n {4}amount_is_kept \(src\/payments\.laws\.ts:\d+\): proven by bend-ts, by induction on events, with a helper law it stated itself; held on /);
    expect(r.out).not.toContain("amount_is_kept.helper1");
    expect(r.code).toBe(0);
    expect(readFileSync(join(dir, "bend/laws-ts.bend"), "utf8")).toContain("law amount_is_kept.helper1:");
    const report = JSON.parse(readFileSync(join(dir, "bend-ts.report.json"), "utf8")) as { laws: { name: string }[] };
    expect(report.laws.map((l) => l.name)).toEqual(["first_pay_wins", "refund_returns_the_amount", "amount_is_kept"]);
    expect(cli(["check"], dir)).toEqual({ code: 0, out: "bend-ts: the build is current.\n" });
  }, T);
});

/** What a proofs file of the example imports, with the generated files in `folder`. */
const importsFrom = (folder: string): string[] => ["import Base", `import ${folder}/types.bend as T`, `import ${folder}/int.bend as BendBridgeInt`, `import ${folder}/proven-ts.bend as P`, `import ${folder}/nat.bend as N`, `import ${folder}/string.bend as S`, `import ${folder}/list.bend as E`, `import ${folder}/laws-ts.bend as L`];
const IMPORTS = importsFrom(".");

/** The generated files under src/. */
const srcSide = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).filter(([k]) => k.startsWith("src/")));

/** Add replay and a law about it that is true and that the proof search leaves open: it follows from the law for two different lists, which the search does not state. */
const addOpenLaw = (dir: string): void => {
  appendFileSync(join(dir, "src/payments.ts"), ["", ...REPLAY].join("\n"));
  const laws = join(dir, "src/payments.laws.ts");
  edit(laws, 'import { step } from "./payments.ts";\n', 'import { replay, step } from "./payments.ts";\nimport type { PaymentEvent, PaymentState } from "./types.ts";\n');
  appendFileSync(laws, [
    "",
    "export const replay_twice = law((events: PaymentEvent[], start: PaymentState) =>",
    "  eq(replay([...events, ...events], start), replay(events, replay(events, start))),",
    ");",
    "",
  ].join("\n"));
};
/** The hand proof of that law: its own helper law for two lists, by induction on the first, used with the same list twice. */
const HAND_PROOF = [
  "law replay_in_two_parts:",
  "  for +first: List<&2, T.PaymentEvent>",
  "  for +second: List<&2, T.PaymentEvent>",
  "  for +start: T.PaymentState",
  "  {P.replay(List.append(&2, T.PaymentEvent, first, second), start) == P.replay(second, P.replay(first, start)) : T.PaymentState}",
  "",
  "def replay_in_two_parts(first, second, start):",
  "  match first:",
  "    case Nil{}: {==}",
  "    case Con{e, rest}: replay_in_two_parts(rest, second, P.step(start, e))",
  "",
  "def L.replay_twice(events, start):",
  "  replay_in_two_parts(events, events, start)",
];

describe("the default folders", () => {
  test("a hand proof in bend/proofs.bend is found, with the generated files under bend-ts/", () => {
    const dir = workCopy("default-proofs");
    onlyTypesConfig(dir);
    addOpenLaw(dir);
    const imports = importsFrom("../bend-ts");
    const open = build(dir);
    expect(open.out).toContain(`  bend/proofs.bend doesn't exist yet; start it with:\n${imports.map((l) => `    ${l}`).join("\n")}`);
    expect(open.code).toBe(1);
    writeFileSync(join(dir, "bend/proofs.bend"), [...imports, "", ...HAND_PROOF, ""].join("\n"));
    const proven = build(dir);
    expect(proven.out).toContain(": 2 found by bend-ts, 1 from bend/proofs.bend");
    expect(proven.out).toContain("proven by your proof in bend/proofs.bend");
    expect(proven.code).toBe(0);
    expect(existsSync(join(dir, "bend-ts/check-ts.bend"))).toBe(true);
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
    expect(r.out).toMatch(/- first_pay_wins \(src\/payments\.laws\.ts:8\): left side \{ "status": "paid", "amountCents": \d+ \} isn't the right side \{ "status": "paid", "amountCents": \d+ \}\n {6}on: \d+, \d+/);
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

  test("a construct the translator doesn't keep is refused with where, why and the fix", () => {
    const { dir } = built("refused");
    edit(join(dir, "src/payments.ts"), "  switch (state.status) {", "  while (false) {}\n  switch (state.status) {");
    const r = build(dir);
    expect(r.out).toMatch(/- src\/payments\.ts:\d+\n {6}this `while` has no counter that goes up or down by one to a fixed bound\n {6}fix: write `for \(let i = 0; i < n; i\+\+\)`, or loop over an array with for\.\.\.of/);
    expect(r.code).toBe(1);
  }, T);

  test("a target with no law fails the build", () => {
    const { dir } = built("no-law");
    appendFileSync(join(dir, "src/payments.ts"), '\n/** @bend-ts */\nexport function settle(state: PaymentState): PaymentState {\n  return state;\n}\n');
    const r = build(dir);
    expect(r.out).toContain("settle has no law, so nothing about it would be proven");
    expect(r.code).toBe(1);
  }, T);

  test("a target that laws name only in their conditions fails the build, and says so", () => {
    const { dir } = built("condition-only");
    appendFileSync(join(dir, "src/payments.ts"), '\n/** @bend-ts */\nexport function isPaid(state: PaymentState): boolean {\n  return state.status === "paid";\n}\n');
    const laws = join(dir, "src/payments.laws.ts");
    edit(laws, 'import { eq, law, type Nat } from "@bend-bridge/ts";', 'import { eq, implies, law, type Nat } from "@bend-bridge/ts";');
    edit(laws, 'import { step } from "./payments.ts";', 'import { isPaid, step } from "./payments.ts";\nimport type { PaymentState } from "./types.ts";');
    appendFileSync(laws, '\nexport const paid_stays_paid = law((state: PaymentState, a: Nat) => implies(isPaid(state), () => eq(step(state, { type: "pay", amountCents: a }), state)));\n');
    const r = build(dir);
    expect(r.out).toContain("isPaid is only in the conditions of laws, and no law claims anything of it");
    expect(r.code).toBe(1);
  }, T);

  test("a law the search can't prove prints its statement and stub, and a hand proof of it builds", () => {
    const { dir, before } = built("hand-proof");
    addOpenLaw(dir);
    const open = build(dir);
    expect(open.out).toContain("[4] proving 3 law(s) with Bend");
    expect(open.out).toContain(": 2 found by bend-ts (2 from the last build), 0 from bend/proofs.bend");
    expect(open.out).toContain("bend-ts couldn't find a proof for: replay_twice");
    expect(open.out).toContain("    # law replay_twice:\n    #   for +events: List<&2, T.PaymentEvent>\n");
    expect(open.out).toContain("  prove it by hand: add it to bend/proofs.bend\n    def L.replay_twice(events, start):\n      {==}");
    expect(open.out).toContain(`  bend/proofs.bend doesn't exist yet; start it with:\n${IMPORTS.map((l) => `    ${l}`).join("\n")}`);
    expect(open.code).toBe(1);
    expect(srcSide(generated(dir))).toEqual(srcSide(before));

    writeFileSync(join(dir, "bend/proofs.bend"), [...IMPORTS, "", ...HAND_PROOF, ""].join("\n"));
    const proven = build(dir);
    expect(proven.out).toContain(": 2 found by bend-ts (2 from the last build), 1 from bend/proofs.bend");
    expect(proven.out).toMatch(/ {4}replay_twice \(src\/payments\.laws\.ts:\d+\): proven by your proof in bend\/proofs\.bend; held on 200 sampled inputs/);
    expect(proven.out).toContain("bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).");
    expect(proven.code).toBe(0);
  }, T);

  test("a law the search leaves open is found once the wider law it follows from is written above it", () => {
    const { dir } = built("wider-law");
    addOpenLaw(dir);
    edit(join(dir, "src/payments.laws.ts"), "export const replay_twice = law(", [
      "export const replay_in_two_parts = law((first: PaymentEvent[], second: PaymentEvent[], start: PaymentState) =>",
      "  eq(replay([...first, ...second], start), replay(second, replay(first, start))),",
      ");",
      "export const replay_twice = law(",
    ].join("\n"));
    const r = build(dir);
    expect(r.out).toContain("[4] proving 4 law(s) with Bend");
    expect(r.out).toMatch(/ {4}replay_twice \(src\/payments\.laws\.ts:\d+\): proven by bend-ts, by computation, using replay_in_two_parts; held on 200 sampled inputs/);
    expect(r.code).toBe(0);
  }, T);

  test("a law that is false only in a case the generated inputs miss is reported as false, with the case", () => {
    const dir = workCopy("false-law");
    const zones = ["north", "south", "east", "west", "coast", "island", "desert", "alpine"];
    writeFileSync(join(dir, "src/shipping.ts"), [
      'import type { Nat } from "@bend-bridge/ts";',
      "",
      `export type Zone = ${zones.map((z) => JSON.stringify(z)).join(" | ")};`,
      'export type Parcel = { status: "sent"; grams: Nat; fragile: boolean } | { status: "refused" };',
      "",
      "/** @bend-ts */",
      "export function ship(from: Zone, to: Zone, grams: Nat, fragile: boolean): Parcel {",
      '  if (from === "north") {',
      '    if (to === "east") return { status: "refused" };',
      "  }",
      '  return { status: "sent", grams, fragile };',
      "}",
      "",
    ].join("\n"));
    writeFileSync(join(dir, "src/shipping.laws.ts"), [
      'import { eq, law, type Nat } from "@bend-bridge/ts";',
      'import { ship, type Zone } from "./shipping.ts";',
      "",
      "export const every_parcel_is_sent = law((from: Zone, to: Zone, grams: Nat, fragile: boolean) =>",
      '  eq(ship(from, to, grams, fragile), { status: "sent", grams, fragile }),',
      ");",
      "",
    ].join("\n"));
    // The parameters have 384 combinations of cases, more than the 200 runs, so the rows are random. Seed 2 never pairs "north" with "east".
    process.env.BEND_TS_SEED = "2";
    const r = build(dir);
    delete process.env.BEND_TS_SEED;
    // Step [4] runs only after every law held on its generated inputs.
    expect(r.out).toContain("[4] proving 3 law(s) with Bend");
    expect(r.out).toContain(": 2 found by bend-ts, 0 from bend/proofs.bend");
    expect(r.out).toContain([
      "bend-ts: this law is false: every_parcel_is_sent (src/shipping.laws.ts:4)",
      "  when from is T.North{}",
      "  when to is T.East{}",
      "  the left side is T.Refused{}",
      "  the right side is T.Sent{grams, fragile}",
      "  fix the function or the law",
    ].join("\n"));
    expect(r.out).not.toContain("couldn't find a proof");
    expect(r.out).not.toContain("prove it by hand");
    expect(r.code).toBe(1);
    expect(srcSide(generated(dir))).toEqual({});
  }, T);

  test("a property runner that breaks during the comparison leaves the TS side as it was", () => {
    const dir = workCopy("runner-breaks");
    // The compiled bindings exist only once step [6] has put them in place.
    appendFileSync(join(dir, "src/payments.laws.ts"), '\nimport { existsSync } from "node:fs";\nif (existsSync("src/bend/proven.gen.ts")) throw new Error("the runner broke here");\n');
    const r = build(dir);
    expect(r.out).toContain("[6] comparing the translation with your TS");
    expect(r.out).toContain("the property runner failed");
    expect(r.out).toContain("the runner broke here");
    expect(r.code).toBe(1);
    expect(srcSide(generated(dir))).toEqual({});
  }, T);

  test("a wrong hand proof stops the build at the gate, before any TS is written", () => {
    const { dir, before } = built("bad-proof");
    addOpenLaw(dir);
    writeFileSync(join(dir, "bend/proofs.bend"), [...IMPORTS, "", "def L.replay_twice(events, start):", "  L.first_pay_wins(0n, 0n)", ""].join("\n"));
    const r = build(dir);
    expect(r.out).toContain(": 2 found by bend-ts (2 from the last build), 1 from bend/proofs.bend");
    expect(r.out).toContain("some laws in bend/check-ts.bend are not proven; the build stops here");
    expect(r.code).toBe(1);
    expect(srcSide(generated(dir))).toEqual(srcSide(before));
  }, T);
});
