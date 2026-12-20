// The app's own types. Nothing Bend-specific here except the number kinds:
// Nat / U32 / F32 are plain numbers to your code (no casts), but they tell the
// generator which Bend number to use.
import type { Int, Nat } from "../../bend-ts/runtime.ts";

export type PaymentState =
  | { status: "pending" }
  | { status: "paid"; amountCents: Nat }
  | { status: "refunded"; amountCents: Nat }
  | { status: "failed" };

export type PaymentEvent =
  | { type: "pay"; amountCents: Nat }
  | { type: "refund" }
  | { type: "decline" };

// A richer type, to exercise the generator: nested objects, enums, optional
// fields, arrays, Date and booleans.
export interface LineItem {
  sku: string;
  priceCents: Nat;
  qty: Nat;
}

export interface Order {
  id: string;
  currency: "usd" | "eur" | "gbp";
  items: LineItem[];
  coupon?: { code: string; percentOff: Nat };
  giftNote: string | null;
  createdAt: Date;
  expedited: boolean;
}

// Signed numbers, maps and tuples: a ledger of account balances.
// Int is a whole number that can be negative (an overdrawn balance).
export type Adjustment = [account: string, deltaCents: Int];

export interface Ledger {
  balances: Record<string, Int>;
  limits: Map<string, Nat>; // how far below zero each account may go
}
