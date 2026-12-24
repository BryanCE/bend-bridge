import { eq, law, type Nat } from "@bend-bridge/ts";
import { swapped } from "./app.ts";

export const p_stays_paid = law((n: Nat) => eq(swapped({ status: "paid", cents: 1 }, { status: "refunded", back: 2 }, n), 0));
