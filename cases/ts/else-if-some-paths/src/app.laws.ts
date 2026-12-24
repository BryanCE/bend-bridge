import { eq, law, type Nat } from "@bend-bridge/ts";
import { fee } from "./app.ts";

export const big_paid = law((c: Nat) => eq(fee({ status: "paid", cents: c }, true), 10 + c));
export const big_free = law(() => eq(fee({ status: "free" }, true), 1));
export const small_paid = law((c: Nat) => eq(fee({ status: "paid", cents: c }, false), 3));
export const any_refund = law((c: Nat, big: boolean) => eq(fee({ status: "refunded", back: c }, big), 20 + c));
export const small_free = law(() => eq(fee({ status: "free" }, false), 30));
export const small_pending = law(() => eq(fee({ status: "pending" }, false), 40));
