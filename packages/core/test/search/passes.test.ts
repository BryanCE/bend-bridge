// Passes: the open laws have their turns side by side, and what is found never depends on which check ends first.
import { expect, test } from "bun:test";
import { findProofs, type BendLaw } from "../../src/index.ts";
import { amountIsKept, decls, firstPayWins, gate, LIMIT, NO_EARLIER, PROVEN, refundedIsFinal, refundReturns, search, T } from "./fixtures.ts";

const laws = [firstPayWins, refundReturns, amountIsKept, refundedIsFinal];

/** What a search finds when Bend accepts `closing` for each law it has one for, and each check takes as long as `delay` says of its law. */
const searchWith = async (closing: ReadonlyMap<BendLaw, string>, delay: (law: BendLaw) => number) => {
  const answered: string[] = [];
  const result = await findProofs({
    laws, decls, lemmas: [], earlier: NO_EARLIER, limit: 3,
    accepts: async (law, body, proven) => {
      await new Promise((done) => { setTimeout(done, delay(law)); });
      answered.push(law.name);
      return body.join("\n") === closing.get(law) && proven.every((p) => p.law !== law) ? undefined : `no, after ${proven.map((p) => p.law.name).join(" ")}`;
    },
  });
  return { result, answered };
};

test("the first law's checks may end first or last: the proofs, their order and the laws left open are the same", async () => {
  const closing = new Map([[refundReturns, "  {==}"], [refundedIsFinal, "  {==}"]]);
  const place = (law: BendLaw): number => laws.indexOf(law);
  const forward = await searchWith(closing, (law) => 2 + 6 * place(law));
  const backward = await searchWith(closing, (law) => 2 + 6 * (laws.length - place(law)));
  expect(forward.answered).not.toEqual(backward.answered);
  expect(backward.result).toEqual(forward.result);
  expect(forward.result.found.map((f) => f.law)).toEqual([refundReturns, refundedIsFinal]);
  expect(forward.result.open.map((o) => o.law)).toEqual([firstPayWins, amountIsKept]);
});

test("a law whose turn was dropped has it again, with the proof found before it in hand", async () => {
  const { found, open } = await search([refundedIsFinal, amountIsKept], LIMIT);
  expect(open).toEqual([]);
  expect(found.map((f) => f.law.name)).toEqual(["refunded_is_final", "amount_is_kept"]);
  expect(found[1]!.how.uses).toEqual(["L.refunded_is_final"]);
  expect(await gate([refundedIsFinal, amountIsKept], found)).toBe(PROVEN);
}, T);
