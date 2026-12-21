// The changes no law catches, on the host IR of the payments `step` and its two laws.
import { describe, expect, test } from "bun:test";
import type { Decl, HostFn, HostLaw, K, Stmt, Value } from "@bend-bridge/core";
import { weakLaws } from "../src/generator/weak-laws.ts";

const NAT: K = { k: "num", bend: "Nat" };
const BOOL: K = { k: "bool" };
const STATE: K = { k: "ref", name: "PaymentState" };
const EVENT: K = { k: "ref", name: "PaymentEvent" };
const decls: readonly Decl[] = [
  {
    kind: "union", name: "PaymentState", bendName: "PaymentState", tsExpr: "App.PaymentState", tagKey: "status",
    cases: [
      { tag: "pending", ctor: "Pending", fields: [] },
      { tag: "paid", ctor: "Paid", fields: [{ ts: "amountCents", bend: "amountCents", type: NAT }] },
      { tag: "refunded", ctor: "Refunded", fields: [{ ts: "amountCents", bend: "amountCents", type: NAT }] },
      { tag: "failed", ctor: "Failed", fields: [] },
    ],
  },
  {
    kind: "union", name: "PaymentEvent", bendName: "PaymentEvent", tsExpr: "App.PaymentEvent", tagKey: "type",
    cases: [
      { tag: "pay", ctor: "Pay", fields: [{ ts: "amountCents", bend: "amountCents", type: NAT }] },
      { tag: "refund", ctor: "Refund", fields: [] },
      { tag: "decline", ctor: "Decline", fields: [] },
    ],
  },
];
const at = "payments.ts";
const v = (name: string): Value => ({ v: "var", name, at });
const make = (type: K, tag: string, fields: Record<string, Value> = {}): Value => ({ v: "make", type, tag, fields: new Map(Object.entries(fields)), at });
const ret = (value: Value): Stmt => ({ s: "return", value, at });

const step: HostFn = {
  id: "payments.ts#step", name: "step", doc: [], at,
  params: [{ name: "state", k: STATE }, { name: "event", k: EVENT }], ret: STATE,
  body: [{
    s: "branch", on: "state", at, otherwise: [],
    arms: [
      { tags: ["pending"], body: [{ s: "branch", on: "event", at, otherwise: [], arms: [
        { tags: ["pay"], body: [ret(make(STATE, "paid", { amountCents: { v: "field", of: "event", field: "amountCents", at } }))] },
        { tags: ["refund"], body: [ret(v("state"))] },
        { tags: ["decline"], body: [ret(make(STATE, "failed"))] },
      ] }] },
      { tags: ["paid"], body: [
        { s: "branch", on: "event", at, otherwise: [], arms: [{ tags: ["refund"], body: [ret(make(STATE, "refunded", { amountCents: { v: "field", of: "state", field: "amountCents", at } }))] }] },
        ret(v("state")),
      ] },
      { tags: ["refunded", "failed"], body: [ret(v("state"))] },
    ],
  }],
};

const call = (...args: Value[]): Value => ({ v: "call", fn: step.id, args, at });
const law = (name: string, params: readonly string[], lhs: Value, rhs: Value): HostLaw => ({ name, doc: [], at, k: STATE, params: params.map((n) => ({ name: n, k: NAT })), lhs, rhs });
const firstPayWins = law("first_pay_wins", ["a", "b"],
  call(call(make(STATE, "pending"), make(EVENT, "pay", { amountCents: v("a") })), make(EVENT, "pay", { amountCents: v("b") })),
  make(STATE, "paid", { amountCents: v("a") }),
);
const refundReturnsTheAmount = law("refund_returns_the_amount", ["a"],
  call(make(STATE, "paid", { amountCents: v("a") }), make(EVENT, "refund")),
  make(STATE, "refunded", { amountCents: v("a") }),
);
const declineFails = law("decline_fails", [], call(make(STATE, "pending"), make(EVENT, "decline")), make(STATE, "failed"));

const run = (laws: readonly HostLaw[], fns: readonly HostFn[] = [step]) => weakLaws({ fns, laws, decls, seed: 7, runs: 50 });
const DECLINE_CHANGE = 'returns state where it returned { status: "failed" }';

describe("weakLaws", () => {
  test("a change to what `decline` does passes both payment laws, until a law pins it", () => {
    const weak = run([firstPayWins, refundReturnsTheAmount]);
    expect(weak.misread).toEqual([]);
    expect(weak.uncaught.get(step.id)).toContain(DECLINE_CHANGE);

    const pinned = run([firstPayWins, refundReturnsTheAmount, declineFails]);
    expect(pinned.misread).toEqual([]);
    expect(pinned.uncaught.get(step.id)).not.toContain(DECLINE_CHANGE);
  });

  test("a law false for the functions as they are is misread, and what it calls is not mutated", () => {
    const refundKeepsNothing = law("refund_keeps_nothing", ["a"],
      call(make(STATE, "paid", { amountCents: v("a") }), make(EVENT, "refund")),
      make(STATE, "refunded", { amountCents: { v: "lit", k: NAT, value: 0, at } }),
    );
    const weak = run([refundKeepsNothing]);
    expect(weak.misread).toEqual([{ law: "refund_keeps_nothing", args: "1", why: 'left side { "status": "refunded", "amountCents": 1 } isn\'t the right side { "status": "refunded", "amountCents": 0 }' }]);
    expect(weak.uncaught).toEqual(new Map([[step.id, []]]));
  });

  test("a mutant equal to the original on every input is not reported", () => {
    // No Nat is below 0, so no input reaches the `return true`.
    const lit = (value: boolean): Value => ({ v: "lit", k: BOOL, value, at });
    const never: HostFn = {
      id: "payments.ts#never", name: "never", doc: [], at, params: [{ name: "n", k: NAT }], ret: BOOL,
      body: [
        { s: "let", name: "below", k: BOOL, value: { v: "op", op: "nat.lt", args: [v("n"), { v: "lit", k: NAT, value: 0, at }], at }, at },
        { s: "branch", on: "below", at, otherwise: [], arms: [{ tags: ["true"], body: [ret(lit(true))] }] },
        ret(lit(false)),
      ],
    };
    expect(run([], [never]).uncaught.get(never.id)).toEqual(["returns true where it returned false"]);
  });

  test("the same seed gives the same result", () => {
    expect(run([firstPayWins, refundReturnsTheAmount])).toEqual(run([firstPayWins, refundReturnsTheAmount]));
  });
});
