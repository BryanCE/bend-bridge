// What an app author writes. Their own types stay as they are; the only
// Bend-specific code is the mapping below, and tsc checks it both ways.
import * as Core from "../../03-laws-project/dist/payment.mjs";
import type { Payment, Txn } from "../../03-laws-project/dist/payment.mjs";
import { array, bind, nat, union } from "../src/bridge.ts";

// --- The app's own types, as any TS codebase would write them -------------

export type PaymentState =
  | { status: "pending" }
  | { status: "paid"; amountCents: number }
  | { status: "refunded"; amountCents: number }
  | { status: "failed" };

export type PaymentEvent =
  | { type: "pay"; amountCents: number }
  | { type: "refund" }
  | { type: "decline" };

// --- The mapping: app type <-> Bend type -----------------------------------

export const PaymentState = union<PaymentState, Payment>()("status", {
  pending: { ctor: "Pending" },
  paid: { ctor: "Paid", fields: { amountCents: ["amount", nat()] } },
  refunded: { ctor: "Refunded", fields: { amountCents: ["amount", nat()] } },
  failed: { ctor: "Failed" },
});

export const PaymentEvent = union<PaymentEvent, Txn>()("type", {
  pay: { ctor: "Pay", fields: { amountCents: ["amount", nat()] } },
  refund: { ctor: "Refund" },
  decline: { ctor: "Decline" },
});

// --- The proven functions, in the app's types -------------------------------

export const payments = {
  /** Proven: refunded and failed are final; a second pay never wins. */
  step: bind("step", Core.step, [PaymentState, PaymentEvent], PaymentState),
  replay: bind("replay", Core.replay, [array(PaymentEvent), PaymentState], PaymentState),
  /** Proven: 0 after any refund, whatever happens next. */
  refundable: bind("refundable", Core.refundable, [PaymentState], nat()),
};
