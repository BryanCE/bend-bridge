// Every marked line must fail tsc. Each is a way the app types and the
// Bend types drift apart; the bridge has to catch all of them at compile time.
import * as Core from "../../03-laws-project/dist/payment.mjs";
import type { Payment, Txn } from "../../03-laws-project/dist/payment.mjs";
import { array, bind, nat, string, u32, union } from "../src/bridge.ts";
import { PaymentEvent, PaymentState, payments } from "../example/payments.ts";

// N1: the app adds a state Bend does not have.
type Disputed = PaymentState | { status: "disputed" };
union<Disputed, Payment>()("status", {
  pending: { ctor: "Pending" },
  paid: { ctor: "Paid", fields: { amountCents: ["amount", nat()] } },
  refunded: { ctor: "Refunded", fields: { amountCents: ["amount", nat()] } },
  failed: { ctor: "Failed" },
});

// N2: Bend has a constructor (Failed) the app never maps.
type NoFailed = { status: "pending" } | { status: "paid"; amountCents: number } | { status: "refunded"; amountCents: number };
union<NoFailed, Payment>()("status", {
  pending: { ctor: "Pending" },
  paid: { ctor: "Paid", fields: { amountCents: ["amount", nat()] } },
  refunded: { ctor: "Refunded", fields: { amountCents: ["amount", nat()] } },
});

// N3: a typo in the Bend field name.
union<PaymentEvent, Txn>()("type", {
  pay: { ctor: "Pay", fields: { amountCents: ["amont", nat()] } },
  refund: { ctor: "Refund" },
  decline: { ctor: "Decline" },
});

// N4: a typo in the Bend constructor name.
union<PaymentEvent, Txn>()("type", {
  pay: { ctor: "Pya", fields: { amountCents: ["amount", nat()] } },
  refund: { ctor: "Refund" },
  decline: { ctor: "Decline" },
});

// N5: wrong codec for the field (string for a number).
union<PaymentEvent, Txn>()("type", {
  pay: { ctor: "Pay", fields: { amountCents: ["amount", string()] } },
  refund: { ctor: "Refund" },
  decline: { ctor: "Decline" },
});

// N6: a TS field that is never mapped (the app adds currency to pay).
type WithCurrency = { type: "pay"; amountCents: number; currency: string } | { type: "refund" } | { type: "decline" };
union<WithCurrency, Txn>()("type", {
  pay: { ctor: "Pay", fields: { amountCents: ["amount", nat()] } },
  refund: { ctor: "Refund" },
  decline: { ctor: "Decline" },
});

// N7: bind with the codecs in the wrong order.
bind("replay", Core.replay, [PaymentState, array(PaymentEvent)], PaymentState);

// N8: bind with a missing argument codec.
bind("replay", Core.replay, [array(PaymentEvent)], PaymentState);

// N9: bind with the wrong return mapping.
bind("refundable", Core.refundable, [PaymentState], PaymentState);

// N10: calling with Bend shapes instead of app types.
payments.replay({ $: "Nil" }, { $: "Pending" });

// N11: calling with a typo'd app tag.
payments.step({ status: "pending" }, { type: "refnud" });

// N12: forgetting the result is the app's union, not a number.
const n: number = payments.replay([], { status: "pending" });

// N13: two TS tags pointing at the same Bend constructor.
union<PaymentEvent, Txn>()("type", {
  pay: { ctor: "Pay", fields: { amountCents: ["amount", nat()] } },
  refund: { ctor: "Refund" },
  decline: { ctor: "Refund" },
});

// N14 (expected NOT caught by types): Nat vs U32 are both `number`.
union<PaymentEvent, Txn>()("type", {
  pay: { ctor: "Pay", fields: { amountCents: ["amount", u32()] } },
  refund: { ctor: "Refund" },
  decline: { ctor: "Decline" },
});
