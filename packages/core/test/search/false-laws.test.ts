// False laws: the case that refutes one, and that a law no case refutes stays open.
import { describe, expect, test } from "bun:test";
import { ACCOUNT, ACTION, after, BOOL, field, isPaid, isRefunded, law, lawWithDefs, LIMIT, lit, make, NAT, of, op, paid, pay, pending, reduce, refundOf, refundOfPaid, search, seatLimit, STATE, T, twoNats, v } from "./fixtures.ts";

test("a law that is false with no split is refuted at the first attempt, with no case to name", () => {
  const l = law("pay_fails", { a: NAT }, after(pending, pay(v("a"))), make(STATE, "failed"));
  expect(search([l])).toEqual({ found: [], reused: 0, refuted: [{ law: l, when: [], left: "T.Paid{a}", right: "T.Failed{}" }], open: [], attempts: 1, printed: [] });
}, T);

test("a law that is false only for unequal numbers stays open, with Bend's output", () => {
  const l = law("last_pay_wins", twoNats, after(paid(v("a")), pay(v("b"))), paid(v("b")));
  const r = search([l], 3);
  expect(r.found).toEqual([]);
  expect(r.refuted).toEqual([]);
  expect(r.open.map((x) => x.law)).toEqual([l]);
  expect(r.open[0]!.output).toContain("expected");
  expect(r.open[0]!.output).toContain("observed");
  expect(r.attempts).toBeLessThanOrEqual(3);
}, T);

describe("with conditions", () => {
  const one = { state: STATE };

  test("a refund of a paid payment gives back a pending payment: refuted at the paid case, and not tried again", () => {
    const l = law("refund_gives_pending", one, refundOf, pending, [of(isPaid, v("state"))]);
    const { found, refuted, open, attempts } = search([l, refundOfPaid]);
    expect(refuted).toEqual([{ law: l, when: [{ param: "state", value: "T.Paid{state_amountCents}" }], left: "T.Refunded{state_amountCents}", right: "T.Pending{}" }]);
    expect(open).toEqual([]);
    expect(found.map((f) => f.law)).toEqual([refundOfPaid]);
    expect(attempts).toBe(search([l]).attempts + search([refundOfPaid]).attempts);
  }, T);

  test("a case the condition rules out doesn't refute a law: the first one it allows does", () => {
    // A paid payment breaks the claim too, and comes first, but this law isn't about one.
    const l = law("refund_of_refunded_gives_pending", one, refundOf, pending, [of(isRefunded, v("state"))]);
    const { found, refuted, open } = search([l]);
    expect(found).toEqual([]);
    expect(open).toEqual([]);
    expect(refuted.map((r) => r.when)).toEqual([[{ param: "state", value: "T.Refunded{state_amountCents}" }]]);
  }, T);

  test("a condition Bend can't settle refutes nothing", () => {
    const l = law("over_limit_fails", twoNats, pending, make(STATE, "failed"), [op("nat.gt", v("a"), v("b"))]);
    const { found, refuted, open } = search([l], 3);
    expect(found).toEqual([]);
    expect(refuted).toEqual([]);
    expect(open.map((r) => r.law)).toEqual([l]);
  }, T);
});

describe("stuck on a field of a record", () => {
  test("a false law is refuted by a side of the split, with the field's value in its case", () => {
    const { l, module } = lawWithDefs("many_seats", { account: ACCOUNT }, op("nat.ge", of(seatLimit, field("account", "plan")), lit(NAT, 20)), lit(BOOL, true), [], BOOL);
    const { found, refuted, open } = search([l], LIMIT, module);
    expect(found).toEqual([]);
    expect(open).toEqual([]);
    expect(refuted.map((r) => r.when)).toEqual([[{ param: "account", value: "T.Account{account_id, T.Free{}, account_seats, account_suspended}" }]]);
  }, T);

  test("a false law no case refutes stays open, inside the limit", () => {
    const { l, module } = lawWithDefs("nothing_changes", { account: ACCOUNT, action: ACTION }, of(reduce, v("account"), v("action")), v("account"), [], ACCOUNT);
    const { found, refuted, open, attempts } = search([l], LIMIT, module);
    expect(found).toEqual([]);
    expect(refuted).toEqual([]);
    expect(open.map((x) => x.law)).toEqual([l]);
    expect(attempts).toBeLessThanOrEqual(LIMIT);
  }, T);
});
