// The build report: exactly what was shown, as printed lines and as stable JSON.
import { describe, expect, test } from "bun:test";
import type { How } from "@bend-bridge/core";
import { reportJson, reportLines, type BuildReport, type FunctionReport, type LawReport } from "../src/generator/report.ts";

const firstPayWins: LawReport = {
  name: "first_pay_wins",
  at: "src/payments.laws.ts:8",
  about: ["step"],
  proof: { by: "bend-ts", how: { method: "computation", on: [], uses: [] }, helpers: 0 },
  limits: [],
  sampled: { cases: 200, applied: 200, beyondExact: 0, pairs: { covered: 9, of: 9 } },
};
const refundReturns: LawReport = {
  name: "refund_returns_the_amount",
  at: "src/payments.laws.ts:13",
  about: ["step"],
  proof: { by: "you", file: "bend/proofs.bend" },
  limits: [],
  sampled: { cases: 200, applied: 200, beyondExact: 0, pairs: { covered: 3, of: 3 } },
};
const step: FunctionReport = {
  name: "step",
  at: "src/payments.ts:10",
  laws: ["first_pay_wins", "refund_returns_the_amount"],
  compared: { cases: 200, reading: 200, agreed: 200, beyondBend: 0, beyondStack: 0, beyondExact: 0, pairs: { covered: 12, of: 12 }, small: [] },
  uncaught: [`returns state where it returned { status: "failed" }`, "takes the other side of the if"],
};
const report: BuildReport = { bend: "2.0.41", bendTs: "0.1.0", verdict: true, laws: [firstPayWins, refundReturns], functions: [step] };

/** The line of a law bend-ts proved this way, with this many helper laws. */
const proven = (how: How, helpers: number) => reportLines({ ...report, laws: [{ ...firstPayWins, proof: { by: "bend-ts", how, helpers } }] }).find((l) => l.includes("first_pay_wins"));

describe("reportLines", () => {
  test("says what was shown for each law and function, then what is trusted", () => {
    expect(reportLines(report)).toEqual([
      "step (src/payments.ts:10)",
      "  runs: your original TypeScript",
      "  proven for its Bend translation: 2 laws",
      "    first_pay_wins (src/payments.laws.ts:8): proven by bend-ts, by computation; held on 200 sampled inputs, 9 of 9 case pairs",
      "    refund_returns_the_amount (src/payments.laws.ts:13): proven by your proof in bend/proofs.bend; held on 200 sampled inputs, 3 of 3 case pairs",
      "  compared with bend-ts's reading: agreed on 200 of 200 inputs",
      "  compared with the translation: agreed on 200 of 200 inputs, 12 of 12 case pairs",
      "  changes no law catches: 2",
      `    returns state where it returned { status: "failed" }`,
      "    takes the other side of the if",
      "trusted, not proven: bend-ts's reading of your TypeScript, Bend 2.0.41 and its kernel check (--verdict)",
    ]);
  });

  test("says how bend-ts proved a law, and which laws and lemmas the proof uses, by their own names", () => {
    const cases: readonly (readonly [how: How, text: string])[] = [
      [{ method: "computation", on: [], uses: [] }, "by computation"],
      [{ method: "computation", on: [], uses: ["N.Nat.lemma.sub_self"] }, "by computation, using Nat.lemma.sub_self"],
      [{ method: "cases", on: ["state", "event"], uses: [] }, "by cases on state and event"],
      [{ method: "cases", on: ["a", "b", "c"], uses: ["N.Nat.lemma.ge_self", "N.Nat.lemma.sub_self"] }, "by cases on a, b and c, using Nat.lemma.ge_self and Nat.lemma.sub_self"],
      [{ method: "induction", on: ["events"], uses: ["L.refunded_is_final"] }, "by induction on events, using refunded_is_final"],
    ];
    for (const [how, text] of cases) expect(proven(how, 0)).toContain(`: proven by bend-ts, ${text}; held on 200 sampled inputs`);
  });

  test("says when the proof uses helper laws bend-ts stated itself", () => {
    const onEvents: How = { method: "induction", on: ["events"], uses: [] };
    expect(proven(onEvents, 1)).toContain(": proven by bend-ts, by induction on events, with a helper law it stated itself; held on 200 sampled inputs");
    expect(proven(onEvents, 2)).toContain(": proven by bend-ts, by induction on events, with 2 helper laws it stated itself; held on 200 sampled inputs");
    expect(proven({ ...onEvents, uses: ["L.refunded_is_final"] }, 1)).toContain(", using refunded_is_final, with a helper law it stated itself;");
  });

  test("a law with a condition counts only the inputs it applied to", () => {
    const held = (applied: number) => reportLines({ ...report, laws: [{ ...firstPayWins, sampled: { ...firstPayWins.sampled, applied } }] }).find((l) => l.includes("first_pay_wins"));
    expect(held(200)).toEndWith("; held on 200 sampled inputs, 9 of 9 case pairs");
    expect(held(150)).toEndWith("; held on the 150 of 200 sampled inputs its condition applied to, 9 of 9 case pairs");
  });

  test("counts the inputs past compiled Bend's limit apart from the agreed ones", () => {
    const line = (agreed: number, beyondBend: number) => reportLines({ ...report, functions: [{ ...step, compared: { ...step.compared, agreed, beyondBend } }] }).find((l) => l.includes("compared with the translation"));
    const limit = "past the whole numbers compiled Bend can hold (2^48 - 1)";
    expect(line(200, 0)).toBe("  compared with the translation: agreed on 200 of 200 inputs, 12 of 12 case pairs");
    expect(line(180, 20)).toBe(`  compared with the translation: agreed on 180 of 200 inputs, 12 of 12 case pairs; 20 inputs were ${limit} and were not compared`);
    expect(line(199, 1)).toBe(`  compared with the translation: agreed on 199 of 200 inputs, 12 of 12 case pairs; 1 input was ${limit} and was not compared`);
  });

  test("counts the inputs compiled Bend ran out of call stack on in words of their own", () => {
    const line = (beyondBend: number, beyondStack: number) => reportLines({ ...report, functions: [{ ...step, compared: { ...step.compared, agreed: 200 - beyondBend - beyondStack, beyondBend, beyondStack } }] }).find((l) => l.includes("compared with the translation"));
    const stack = "too large for the call stack compiled Bend runs on";
    expect(line(0, 1)).toBe(`  compared with the translation: agreed on 199 of 200 inputs, 12 of 12 case pairs; 1 input was ${stack} and was not compared`);
    expect(line(3, 7)).toBe(`  compared with the translation: agreed on 190 of 200 inputs, 12 of 12 case pairs; 3 inputs were past the whole numbers compiled Bend can hold (2^48 - 1) and were not compared; 7 inputs were ${stack} and were not compared`);
  });

  test("says what a law needs to stay exact in JavaScript, and counts the inputs past that apart", () => {
    const past = "past the whole numbers JavaScript holds exactly (2^53 - 1)";
    const total = { what: "price * qty", at: "src/cart.ts:7" };
    const linesOf = (limits: LawReport["limits"], beyondExact: number) => {
      const lines = reportLines({ ...report, laws: [{ ...firstPayWins, limits, sampled: { ...firstPayWins.sampled, applied: 200 - beyondExact, beyondExact } }] });
      return lines.slice(3, 3 + 1 + (limits.length === 0 ? 0 : limits.length + 1));
    };
    const LAW = "    first_pay_wins (src/payments.laws.ts:8): proven by bend-ts, by computation;";
    expect(linesOf([], 0)).toEqual([`${LAW} held on 200 sampled inputs, 9 of 9 case pairs`]);
    expect(linesOf([total], 19)).toEqual([
      `${LAW} held on 181 sampled inputs, 9 of 9 case pairs; 19 inputs were ${past} and were left out`,
      "      for every input where JavaScript holds this exactly, up to 2^53 - 1 (9007199254740991) on either side of 0:",
      "        price * qty (src/cart.ts:7)",
    ]);
    expect(linesOf([total, { what: "sum + n", at: "src/cart.ts:9" }], 1)).toEqual([
      `${LAW} held on 199 sampled inputs, 9 of 9 case pairs; 1 input was ${past} and was left out`,
      "      for every input where JavaScript holds each of these exactly, up to 2^53 - 1 (9007199254740991) on either side of 0:",
      "        price * qty (src/cart.ts:7)",
      "        sum + n (src/cart.ts:9)",
    ]);
    const compared = reportLines({ ...report, functions: [{ ...step, compared: { ...step.compared, reading: 170, agreed: 170, beyondExact: 30 } }] });
    expect(compared).toContain(`  compared with bend-ts's reading: agreed on 170 of 170 inputs; 30 inputs were ${past} and were left out`);
    expect(compared).toContain("  compared with the translation: agreed on 170 of 170 inputs, 12 of 12 case pairs");
  });

  test("names the parameters that were drawn small because they bound a loop", () => {
    const line = (beyondBend: number, ...small: string[]) => reportLines({ ...report, functions: [{ ...step, compared: { ...step.compared, beyondBend, small } }] }).find((l) => l.includes("compared with the translation"));
    expect(line(0, "maxTries")).toEndWith("12 of 12 case pairs; maxTries was drawn from 0 to 64, since it bounds a loop");
    expect(line(0, "from", "to")).toEndWith("12 of 12 case pairs; from and to were drawn from 0 to 64, since they bound a loop");
    expect(line(1, "maxTries")).toEndWith("and was not compared; maxTries was drawn from 0 to 64, since it bounds a loop");
  });

  test("claims no kernel check when --verdict is off", () => {
    expect(reportLines({ ...report, verdict: false }).at(-1)).toBe("trusted, not proven: bend-ts's reading of your TypeScript, Bend 2.0.41 (its checker only: --verdict is off)");
  });

  test("says every change was caught only when the check ran", () => {
    const caught = reportLines({ ...report, functions: [{ ...step, uncaught: [] }] });
    expect(caught).toContain("  every deliberate change was caught by a law");
    const unchecked = reportLines({ ...report, functions: [{ ...step, uncaught: undefined }] });
    expect(unchecked.filter((l) => l.includes("change"))).toEqual([]);
  });

  test("lists a law about two functions under each", () => {
    const shared: LawReport = { ...firstPayWins, about: ["step", "replay"], sampled: { cases: 1, applied: 1, beyondExact: 0, pairs: { covered: 1, of: 1 } } };
    const one = { cases: 1, reading: 1, agreed: 1, beyondBend: 0, beyondStack: 0, beyondExact: 0, pairs: { covered: 1, of: 1 }, small: [] };
    const fn = (name: string): FunctionReport => ({ name, at: "src/payments.ts:10", laws: [shared.name], compared: one, uncaught: undefined });
    const block = (name: string): string[] => [
      `${name} (src/payments.ts:10)`,
      "  runs: your original TypeScript",
      "  proven for its Bend translation: 1 law",
      "    first_pay_wins (src/payments.laws.ts:8): proven by bend-ts, by computation; held on 1 sampled input, 1 of 1 case pair",
      "  compared with bend-ts's reading: agreed on 1 of 1 input",
      "  compared with the translation: agreed on 1 of 1 input, 1 of 1 case pair",
    ];
    expect(reportLines({ ...report, laws: [shared], functions: [fn("step"), fn("replay")] }).slice(0, -1)).toEqual([...block("step"), ...block("replay")]);
  });
});

describe("reportJson", () => {
  test("parses back to the report, inputs past Bend's limits and parameters drawn small included", () => {
    const limited: BuildReport = { ...report, functions: [{ ...step, compared: { ...step.compared, agreed: 175, beyondBend: 20, beyondStack: 5, small: ["maxTries"] } }] };
    expect(JSON.parse(reportJson(limited))).toEqual(limited);
  });

  test("gives the same text whatever order the keys were filled in", () => {
    const { bend, bendTs, verdict, laws, functions } = report;
    const text = reportJson(report);
    expect(reportJson(report)).toBe(text);
    expect(reportJson({ functions, laws, verdict, bendTs, bend })).toBe(text);
    expect(text).toStartWith(`{\n  "bend": "2.0.41",\n`);
    expect(text).toEndWith("}\n");
  });
});
