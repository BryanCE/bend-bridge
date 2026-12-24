// Rounds: the open laws have their turns one after another, in order, so what is found never depends on how long a check takes.
import { expect, test } from "bun:test";
import { findProofs, type BendLaw } from "../../src/index.ts";
import { amountIsKept, decls, firstPayWins, gate, LIMIT, madeUp, NO_EARLIER, PROVEN, refundedIsFinal, refundOfPaid, refundReturns, search, T } from "./fixtures.ts";

const laws = [firstPayWins, refundReturns, amountIsKept, refundedIsFinal];

/** What a search finds when Bend accepts `closing` for each law it has one for, and each check takes as long as `delay` says of its law. */
const searchWith = async (closing: ReadonlyMap<BendLaw, string>, delay: (law: BendLaw) => number) => {
  const answered: string[] = [];
  const real = madeUp((law, body, proven) => (body.join("\n") === closing.get(law) && proven.every((p) => p.law !== law) ? undefined : { kind: "other", text: `no, after ${proven.map((p) => p.law.name).join(" ")}` }));
  /** `ask`, whose answer comes late. */
  const late = <Answer>(ask: (...asked: Parameters<typeof real.check>) => Promise<Answer>) => async (...asked: Parameters<typeof real.check>): Promise<Answer> => {
    await new Promise((done) => { setTimeout(done, delay(asked[0])); });
    answered.push(asked[0].name);
    return ask(...asked);
  };
  const checker = { ...real, check: late(real.check), goals: late(real.goals) };
  const result = await findProofs({ laws, decls, lemmas: [], earlier: NO_EARLIER, limit: 3, checker, roles: new Map() });
  return { result, answered };
};

test("the first law's checks may be the quickest or the slowest: the questions, the proofs, their order and the laws left open are the same", async () => {
  const closing = new Map([[refundReturns, "  {==}"], [refundedIsFinal, "  {==}"]]);
  const place = (law: BendLaw): number => laws.indexOf(law);
  const forward = await searchWith(closing, (law) => 2 + 6 * place(law));
  const backward = await searchWith(closing, (law) => 2 + 6 * (laws.length - place(law)));
  expect(backward.answered).toEqual(forward.answered);
  expect(backward.result).toEqual(forward.result);
  expect(forward.result.found.map((f) => f.law)).toEqual([refundReturns, refundedIsFinal]);
  expect(forward.result.open.map((o) => o.law)).toEqual([firstPayWins, amountIsKept]);
});

test("a law has its turn with the proof found just before it in hand", async () => {
  const { found, open } = await search([refundedIsFinal, amountIsKept], LIMIT);
  expect(open).toEqual([]);
  expect(found.map((f) => f.law.name)).toEqual(["refunded_is_final", "amount_is_kept"]);
  expect(found[1]!.how.uses).toEqual(["L.refunded_is_final"]);
  expect(await gate([refundedIsFinal, amountIsKept], found)).toBe(PROVEN);
}, T);

test("the laws of a small app take a known number of questions", async () => {
  const { open, attempts } = await search([firstPayWins, refundReturns, refundOfPaid, refundedIsFinal, amountIsKept], LIMIT);
  expect(open).toEqual([]);
  // Each question is a check by Bend, so a search that starts to ask many more shows here.
  expect(attempts).toBeLessThanOrEqual(26);
}, T);
