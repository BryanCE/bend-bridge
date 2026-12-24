// Laws with conditions: an arm where a condition is false is closed by refuting that hypothesis.
import { expect, test } from "bun:test";
import { printExpr } from "../../src/bend-term.ts";
import type { BendLaw } from "../../src/index.ts";
import { gate, isLive, isPaid, isRefunded, law, make, of, pending, PROVEN, refundedAmount, refundOf, refundOfPaid, search, STATE, T, v } from "./fixtures.ts";

const one = { state: STATE };
const refundOfLivePaid = law("refund_of_live_paid", one, refundOf, refundedAmount, [of(isLive, v("state")), of(isPaid, v("state"))]);
const never = law("never", one, make(STATE, "failed"), pending, [of(isPaid, v("state")), of(isRefunded, v("state"))]);
/** The arm of `pattern` in a split of `state`, closed by refuting hypothesis `h`. */
const refuted = (pattern: string, h: string, l: BendLaw): string[] => {
  const [lhs, rhs] = [printExpr(l.lhs), printExpr(l.rhs)];
  return [`    case ${pattern}:`, `      %${h} : {Bool.pick(T.PaymentState, _, ${lhs}, ${rhs}) == ${rhs} : T.PaymentState}`, "      {==}"];
};
const only = async (l: BendLaw): Promise<readonly string[]> => {
  const { found, open } = await search([l]);
  expect(open).toEqual([]);
  return found[0]!.body;
};

test.concurrent("for a paid payment, a refund returns the amount: the other states are refuted", async () => {
  expect(await only(refundOfPaid)).toEqual(["  match state:", ...refuted("T.Pending{}", "h1", refundOfPaid), "    case T.Paid{state_amountCents}: {==}", ...refuted("T.Refunded{state_amountCents}", "h1", refundOfPaid), ...refuted("T.Failed{}", "h1", refundOfPaid)]);
}, T);

test.concurrent("an arm where only the second condition is false is refuted with it", async () => {
  expect(await only(refundOfLivePaid)).toEqual(["  match state:", ...refuted("T.Pending{}", "h2", refundOfLivePaid), "    case T.Paid{state_amountCents}: {==}", ...refuted("T.Refunded{state_amountCents}", "h1", refundOfLivePaid), ...refuted("T.Failed{}", "h1", refundOfLivePaid)]);
}, T);

test.concurrent("a law whose conditions are never true together is found, however false its claim: every arm is refuted", async () => {
  expect(await only(never)).toEqual(["  match state:", ...refuted("T.Pending{}", "h1", never), ...refuted("T.Paid{state_amountCents}", "h2", never), ...refuted("T.Refunded{state_amountCents}", "h1", never), ...refuted("T.Failed{}", "h1", never)]);
}, T);

test.concurrent("the proofs check in the files the gate reads, also with --verdict", async () => {
  const laws = [refundOfPaid, refundOfLivePaid, never];
  const { found } = await search(laws);
  expect(await gate(laws, found)).toBe(PROVEN);
}, T);
