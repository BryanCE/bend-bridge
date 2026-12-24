// False laws: the case that refutes one, and that a law no case refutes stays open.
import { describe, expect, test } from "bun:test";
import { ACCOUNT, ACTION, after, BOOL, field, isPaid, isRefunded, law, lawWithDefs, LIMIT, lit, make, NAT, of, op, ownOf, paid, pay, pending, reduce, refundOf, refundOfPaid, search, seatLimit, STATE, T, twoNats, v } from "./fixtures.ts";

test.concurrent("a law that is false with no split is refuted at the first attempt, with no case to name", async () => {
  const l = law("pay_fails", { a: NAT }, after(pending, pay(v("a"))), make(STATE, "failed"));
  expect(await search([l])).toEqual({ found: [], reused: 0, refuted: [{ law: l, when: [], left: "T.Paid{a}", right: "T.Failed{}", body: ["  {==}"], proven: [] }], open: [], attempts: 1, printed: [] });
}, T);

test.concurrent("a law that is false only for unequal numbers stays open, with Bend's output", async () => {
  const l = law("last_pay_wins", twoNats, after(paid(v("a")), pay(v("b"))), paid(v("b")));
  const r = await search([l], 3);
  expect(ownOf(r.found)).toEqual([]);
  expect(r.refuted).toEqual([]);
  expect(r.open.map((x) => x.law)).toEqual([l]);
  expect(r.open[0]!.output).toContain("expected");
  expect(r.open[0]!.output).toContain("observed");
  // One a try, and one more to have Bend print the last refusal, which the goal of an arm had shown.
  expect(r.attempts).toBeLessThanOrEqual(4);
}, T);

describe("with conditions", () => {
  const one = { state: STATE };

  test.concurrent("a refund of a paid payment gives back a pending payment: refuted at the paid case, and not tried again", async () => {
    const l = law("refund_gives_pending", one, refundOf, pending, [of(isPaid, v("state"))]);
    const { found, refuted, open, attempts } = await search([l, refundOfPaid]);
    expect(refuted).toEqual([{
      law: l, when: [{ param: "state", value: "T.Paid{state_amountCents}" }], left: "T.Refunded{state_amountCents}", right: "T.Pending{}", proven: [],
      body: ["  match state:", "    case T.Pending{}: ?TODO", "    case T.Paid{state_amountCents}: {==}", "    case T.Refunded{state_amountCents}: ?TODO", "    case T.Failed{}: ?TODO"],
    }]);
    expect(open).toEqual([]);
    expect(found.map((f) => f.law)).toEqual([refundOfPaid]);
    expect(attempts).toBe((await search([l])).attempts + (await search([refundOfPaid])).attempts);
  }, T);

  test.concurrent("a case the condition rules out doesn't refute a law: the first one it allows does", async () => {
    // A paid payment breaks the claim too, and comes first, but this law isn't about one.
    const l = law("refund_of_refunded_gives_pending", one, refundOf, pending, [of(isRefunded, v("state"))]);
    const { found, refuted, open } = await search([l]);
    expect(found).toEqual([]);
    expect(open).toEqual([]);
    expect(refuted.map((r) => r.when)).toEqual([[{ param: "state", value: "T.Refunded{state_amountCents}" }]]);
  }, T);

  test.concurrent("a condition Bend can't settle refutes nothing", async () => {
    const l = law("over_limit_fails", twoNats, pending, make(STATE, "failed"), [op("nat.gt", v("a"), v("b"))]);
    const { found, refuted, open } = await search([l], 3);
    expect(ownOf(found)).toEqual([]);
    expect(refuted).toEqual([]);
    expect(open.map((r) => r.law)).toEqual([l]);
  }, T);
});

describe("stuck on a field of a record", () => {
  test.concurrent("a false law is refuted by a side of the split, with the field's value in its case", async () => {
    const { l, module } = lawWithDefs("many_seats", { account: ACCOUNT }, op("nat.ge", of(seatLimit, field("account", "plan")), lit(NAT, 20)), lit(BOOL, true), [], BOOL);
    const { found, refuted, open } = await search([l], LIMIT, module);
    expect(found).toEqual([]);
    expect(open).toEqual([]);
    expect(refuted.map((r) => r.when)).toEqual([[{ param: "account", value: "T.Account{account_id, T.Free{}, account_seats, account_suspended}" }]]);
  }, T);

  test.concurrent("a false law is refuted by a split on the field and on the other parameter, inside the limit", async () => {
    const { l, module } = lawWithDefs("nothing_changes", { account: ACCOUNT, action: ACTION }, of(reduce, v("account"), v("action")), v("account"), [], ACCOUNT);
    const { found, refuted, open, attempts } = await search([l], LIMIT, module);
    expect(found).toEqual([]);
    expect(open).toEqual([]);
    expect(refuted.map((r) => [r.when, r.left, r.right])).toEqual([[
      [{ param: "account", value: "T.Account{account_id, account_plan, account_seats, False{}}" }, { param: "action", value: "T.Suspend{}" }],
      "T.Account{account_id, account_plan, account_seats, True{}}", "T.Account{account_id, account_plan, account_seats, False{}}",
    ]]);
    expect(attempts).toBeLessThanOrEqual(LIMIT);
  }, T);
});
