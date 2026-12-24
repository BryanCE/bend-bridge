// The changes no law catches, on the host IR of the payments `step` and its two laws.
import { describe, expect, test } from "bun:test";
import { loopBounds, type Decl, type HostFn, type HostLaw, type K, type Stmt, type Value } from "@bend-bridge/core";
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
        { tags: ["pay"], body: [ret(make(STATE, "paid", { amountCents: { v: "field", of: v("event"), field: "amountCents", at } }))] },
        { tags: ["refund"], body: [ret(v("state"))] },
        { tags: ["decline"], body: [ret(make(STATE, "failed"))] },
      ] }] },
      { tags: ["paid"], body: [
        { s: "branch", on: "event", at, otherwise: [], arms: [{ tags: ["refund"], body: [ret(make(STATE, "refunded", { amountCents: { v: "field", of: v("state"), field: "amountCents", at } }))] }] },
        ret(v("state")),
      ] },
      { tags: ["refunded", "failed"], body: [ret(v("state"))] },
    ],
  }],
};

const call = (...args: Value[]): Value => ({ v: "call", fn: step.id, args, at });
const law = (name: string, params: readonly string[], lhs: Value, rhs: Value): HostLaw => ({ name, doc: [], at, k: STATE, params: params.map((n) => ({ name: n, k: NAT })), given: [], lhs, rhs });
const firstPayWins = law("first_pay_wins", ["a", "b"],
  call(call(make(STATE, "pending"), make(EVENT, "pay", { amountCents: v("a") })), make(EVENT, "pay", { amountCents: v("b") })),
  make(STATE, "paid", { amountCents: v("a") }),
);
const refundReturnsTheAmount = law("refund_returns_the_amount", ["a"],
  call(make(STATE, "paid", { amountCents: v("a") }), make(EVENT, "refund")),
  make(STATE, "refunded", { amountCents: v("a") }),
);
const declineFails = law("decline_fails", [], call(make(STATE, "pending"), make(EVENT, "decline")), make(STATE, "failed"));

const run = (laws: readonly HostLaw[], fns: readonly HostFn[] = [step]) => weakLaws({ fns, laws, bounds: loopBounds(fns, laws), decls, seed: 7, runs: 50 });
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

  const lit = (k: K, value: number | boolean): Value => ({ v: "lit", k, value, at });
  const under = (limit: number): Value => ({ v: "op", op: "nat.lt", args: [v("n"), lit(NAT, limit)], at });
  /** `n < 5`, with no arm of its own past 5: a mutant of either return shows on one side only. */
  const small: HostFn = {
    id: "payments.ts#small", name: "small", doc: [], at, params: [{ name: "n", k: NAT }], ret: BOOL,
    body: [{ s: "if", cond: under(5), yes: [ret(lit(BOOL, true))], no: [ret(lit(BOOL, false))], at }],
  };
  const smallUnder = (name: string, given: readonly Value[], value: boolean): HostLaw => ({
    name, doc: [], at, k: BOOL, params: [{ name: "n", k: NAT }], given,
    lhs: { v: "call", fn: small.id, args: [v("n")], at }, rhs: lit(BOOL, value),
  });

  test("a law with a condition catches a mutant only in the cases its condition covers", () => {
    const uncaught = (laws: readonly HostLaw[]) => run(laws, [small]).uncaught.get(small.id);
    const below = smallUnder("small_below_5", [under(5)], true);
    const rest = smallUnder("big_from_5", [{ v: "op", op: "bool.not", args: [under(5)], at }], false);
    expect(run([below, rest], [small]).misread).toEqual([]);
    const ignoredBelow = uncaught([below]);
    expect(ignoredBelow).toContain("returns true where it returned false");
    expect(ignoredBelow).not.toContain("returns false where it returned true");
    expect(uncaught([below, rest])).not.toContain("returns true where it returned false");
  });

  test("a law whose condition is false on every row catches nothing", () => {
    const never = smallUnder("never_applies", [under(0)], true);
    const weak = run([never], [small]);
    expect(weak.misread).toEqual([]);
    expect(weak.uncaught).toEqual(run([], [small]).uncaught);
    expect(weak.uncaught.get(small.id)).not.toEqual([]);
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

  test("a change that shows only at a number or string the function is written with is a change, and not one it already made", () => {
    const TEXT: K = { k: "string" };
    const text = (value: string): Value => ({ v: "lit", k: TEXT, value, at });
    // Only an input with an "@" reaches the first side.
    const host: HostFn = {
      id: "payments.ts#host", name: "host", doc: [], at, params: [{ name: "email", k: TEXT }], ret: TEXT,
      body: [{ s: "if", cond: { v: "op", op: "string.includes", args: [v("email"), text("@")], at }, yes: [ret(text("there"))], no: [ret(text("gone"))], at }],
    };
    expect(run([], [host]).uncaught.get(host.id)).toEqual(["takes the other side of the if", "returns email where it returned \"there\"", "returns email where it returned \"gone\""]);
    const exact: HostFn = { ...small, body: [{ s: "if", cond: { v: "op", op: "nat.eq", args: [v("n"), lit(NAT, 77_777)], at }, yes: [ret(lit(BOOL, true))], no: [ret(lit(BOOL, false))], at }] };
    expect(run([], [exact]).uncaught.get(exact.id)).toContain("returns false where it returned true");
  });

  test("a law that reaches a function only through another one judges its changes", () => {
    const twice: HostFn = { ...small, id: "payments.ts#twice", name: "twice", body: [ret({ v: "op", op: "bool.not", args: [{ v: "call", fn: small.id, args: [v("n")], at }], at })] };
    const large: HostLaw = { ...smallUnder("large_from_5", [{ v: "op", op: "bool.not", args: [under(5)], at }], true), lhs: { v: "call", fn: twice.id, args: [v("n")], at } };
    const uncaught = run([large], [small, twice]).uncaught;
    expect(uncaught.get(small.id)).not.toContain("returns true where it returned false");
    expect(uncaught.get(small.id)).toContain("returns false where it returned true");
  });

  test("a change behind a number that a helper is written with, or that shows on one input in a hundred, is found by every seed", () => {
    const isRare: HostFn = { ...small, id: "payments.ts#isRare", name: "isRare", body: [ret({ v: "op", op: "nat.eq", args: [v("n"), lit(NAT, 77_123)], at })] };
    const guarded: HostFn = { ...small, id: "payments.ts#guarded", name: "guarded", body: [{ s: "if", cond: { v: "call", fn: isRare.id, args: [v("n")], at }, yes: [ret(lit(BOOL, true))], no: [ret(lit(BOOL, false))], at }] };
    const NAMES = ["a", "b", "c", "d"];
    const both = (x: Value, y: Value): Value => ({ v: "op", op: "bool.and", args: [x, y], at });
    const equal = (x: string, y: string): Value => ({ v: "op", op: "nat.eq", args: [v(x), v(y)], at });
    const alike: HostFn = {
      ...small, id: "payments.ts#alike", name: "alike", params: [...NAMES.map((name) => ({ name, k: NAT })), { name: "state", k: STATE }],
      body: [{ s: "if", cond: both(both(equal("a", "b"), equal("b", "c")), both(equal("c", "d"), { v: "is", of: v("state"), type: STATE, tags: ["failed"], at })), yes: [ret(lit(BOOL, true))], no: [ret(lit(BOOL, false))], at }],
    };
    for (let seed = 1; seed <= 20; seed++) {
      const fns = [isRare, guarded, alike];
      const { uncaught } = weakLaws({ fns, laws: [], bounds: loopBounds(fns, []), decls, seed, runs: 200 });
      for (const f of [guarded, alike]) expect(uncaught.get(f.id)).toContain("returns false where it returned true");
    }
  });

  test("the same seed gives the same result", () => {
    expect(run([firstPayWins, refundReturnsTheAmount])).toEqual(run([firstPayWins, refundReturnsTheAmount]));
  });
});
