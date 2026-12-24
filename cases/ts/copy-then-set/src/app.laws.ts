import { eq, law, type Nat } from "@bend-bridge/ts";
import { held } from "./app.ts";

export const q_is_paid = law((n: Nat) => eq(held({ status: "paid", cents: 1 }, { status: "refunded", back: 2 }, n), 0));
