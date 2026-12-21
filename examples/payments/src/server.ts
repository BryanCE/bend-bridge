// App code: only the app's own types and the generated `payment` module.
// Run: bun src/server.ts
import { BridgeError } from "@bend-bridge/ts";
import { payment } from "./bend/payment.gen.ts";
// The app's own TS `step` (src/payments.ts), translated to Bend and proven; same type as the original.
import { step } from "./payments.proven.ts";
import type { Adjustment, Ledger, Order, PaymentEvent, PaymentState } from "./types.ts";

// --- your TS function, proven: step runs the Bend translation of src/payments.ts -----
console.log("step pay:", step({ status: "pending" }, { type: "pay", amountCents: 1999 }), "(law first_pay_wins)");
console.log("step refund:", step({ status: "paid", amountCents: 1999 }, { type: "refund" }), "(law refund_returns_the_amount)\n");

// --- compile-time: the bindings take and return exactly the app's types ----
type Equal<A, B> = (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;
type _BindingsUseAppTypes = [
  Expect<Equal<Parameters<typeof payment.replay>, [PaymentEvent[], PaymentState]>>,
  Expect<Equal<ReturnType<typeof payment.replay>, PaymentState>>,
  Expect<Equal<Parameters<typeof payment.order_total>, [Order]>>,
];

// --- a request handler, the usual unchecked JSON cast ------------------------
function handle(raw: string): { code: number; body: unknown } {
  const body = JSON.parse(raw) as { state: PaymentState; events: PaymentEvent[] };
  try {
    const next = payment.replay(body.events, body.state);
    return { code: 200, body: { state: next, refundable: payment.refundable(next) } };
  } catch (e) {
    if (e instanceof BridgeError) return { code: 400, body: { error: e.message } };
    throw e;
  }
}

const requests: [string, string][] = [
  ["pay", `{"state":{"status":"pending"},"events":[{"type":"pay","amountCents":1999}]}`],
  ["second pay ignored", `{"state":{"status":"pending"},"events":[{"type":"pay","amountCents":1999},{"type":"pay","amountCents":5}]}`],
  ["refund is final", `{"state":{"status":"paid","amountCents":1999},"events":[{"type":"refund"},{"type":"pay","amountCents":7}]}`],
  ["typo in tag", `{"state":{"status":"pending"},"events":[{"type":"refnud"}]}`],
  ["negative amount", `{"state":{"status":"pending"},"events":[{"type":"pay","amountCents":-5}]}`],
  ["fractional amount", `{"state":{"status":"pending"},"events":[{"type":"pay","amountCents":19.99}]}`],
  ["string amount", `{"state":{"status":"pending"},"events":[{"type":"pay","amountCents":"1999"}]}`],
  ["missing field deep", `{"state":{"status":"pending"},"events":[{"type":"refund"},{"type":"pay"}]}`],
];
for (const [label, raw] of requests) {
  const r = handle(raw);
  console.log(`${label.padEnd(20)} ${r.code}  ${JSON.stringify(r.body)}`);
}

// --- richer types: nested objects, enum, optional, null, Date, boolean -------
const order: Order = {
  id: "ord_1",
  currency: "usd",
  items: [
    { sku: "tee", priceCents: 2500, qty: 2 },
    { sku: "mug", priceCents: 1200, qty: 1 },
  ],
  giftNote: null,
  createdAt: new Date("2026-12-20T10:00:00Z"),
  expedited: true,
};
console.log("\norder_total:", payment.order_total(order), "(expect 6200)");
console.log("subtotal([]):", payment.subtotal([]), "(law: 0)");
console.log("with coupon:", payment.order_total({ ...order, coupon: { code: "X", percentOff: 10 } }));
for (const [label, bad] of [
  ["bad currency", { ...order, currency: "jpy" }],
  ["date before 1970", { ...order, createdAt: new Date("1960-01-01") }],
  ["qty as string", { ...order, items: [{ sku: "tee", priceCents: 1, qty: "2" }] }],
  ["note is number", { ...order, giftNote: 5 }],
] as const) {
  try {
    payment.order_total(bad as unknown as Order);
    console.log(`${label.padEnd(20)} accepted?!`);
  } catch (e) {
    console.log(`${label.padEnd(20)} rejected: ${(e as Error).message}`);
  }
}

// --- Int, tuples, maps: a ledger -------------------------------------------
const ledger: Ledger = { balances: { alice: 500, bob: -200 }, limits: new Map([["bob", 1000]]) };
const charge: Adjustment = ["alice", -750];
console.log("\nnet([+300, -500, -1]):", payment.net([300, -500, -1]), "(expect -201)");
console.log("net([]):", payment.net([]), "(law: 0)");
const MAX = 2 ** 48 - 1;
console.log("net([-MAX, MAX]):", payment.net([-MAX, MAX]), "(law charge_and_reversal_cancel: 0)");
try { payment.net([MAX, 1]); console.log("overflow accepted?!"); } catch (e) { console.log("net([MAX, 1]) stops:", (e as Error).message); }
const after = payment.apply_adjustment(ledger, charge);
console.log("after charge:", after.balances, "limits:", after.limits);
console.log("balance_of alice:", payment.balance_of(after, "alice"), "(expect -250)");
console.log("balance_of nobody:", payment.balance_of(after, "carol"), "(expect 0)");
const added = payment.apply_adjustment(after, ["carol", 42]);
console.log("new account carol:", payment.balance_of(added, "carol"), "keys:", Object.keys(added.balances).sort().join(","));
const tricky = payment.apply_adjustment({ balances: { __proto__: 1 }, limits: new Map() }, ["__proto__", 1]);
console.log("key __proto__ survives:", Object.keys(tricky.balances), tricky.balances.__proto__);
// Compile-time: the TS shapes are exactly the app's
const _l: Ledger = after;
const _n: number = payment.balance_of(after, "x");
void _l; void _n;
for (const [label, call] of [
  ["Int fractional", () => payment.net([1.5])],
  ["Int too small", () => payment.net([-(2 ** 48)])],
  ["tuple too short", () => payment.apply_adjustment(ledger, ["alice"] as never)],
  ["tuple too long", () => payment.apply_adjustment(ledger, ["alice", 1, 2] as never)],
  ["tuple wrong item", () => payment.apply_adjustment(ledger, [7, 1] as never)],
  ["tuple as object", () => payment.apply_adjustment(ledger, { account: "a", deltaCents: 1 } as never)],
  ["record value bad", () => payment.balance_of({ ...ledger, balances: { alice: "5" } as never }, "alice")],
  ["record given a Map", () => payment.balance_of({ ...ledger, balances: new Map() as never }, "alice")],
  ["Map given object", () => payment.balance_of({ ...ledger, limits: { bob: 1 } as never }, "alice")],
  ["Map key not string", () => payment.balance_of({ ...ledger, limits: new Map([[1, 1]]) as never }, "alice")],
  ["Map value negative", () => payment.balance_of({ ...ledger, limits: new Map([["bob", -1]]) }, "alice")],
] as const) {
  try {
    call();
    console.log(`${label.padEnd(20)} accepted?!`);
  } catch (e) {
    console.log(`${label.padEnd(20)} rejected: ${(e as Error).message}`);
  }
}
