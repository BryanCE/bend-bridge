import { eq, law, type Nat } from "@bend-bridge/ts";
import { rank } from "./app.ts";

export const paid = law((c: Nat) => eq(rank({ status: "paid", cents: c }), 1 + c));
export const refunded = law((c: Nat) => eq(rank({ status: "refunded", back: c }), 2 + c));
export const free = law(() => eq(rank({ status: "free" }), 3));
