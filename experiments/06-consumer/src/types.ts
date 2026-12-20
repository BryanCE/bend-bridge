import type { Int, Nat } from "@bend-bridge/ts";

export type PaymentState =
  | { status: "pending" }
  | { status: "paid"; amountCents: Nat }
  | { status: "refunded"; amountCents: Nat };

export type PaymentEvent = { type: "pay"; amountCents: Nat } | { type: "refund" };
