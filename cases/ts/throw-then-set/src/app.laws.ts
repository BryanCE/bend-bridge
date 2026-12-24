import { eq, law, type Nat } from "@bend-bridge/ts";
import { amount } from "./app.ts";

export const always_nothing = law((n: Nat) => eq(amount({ status: "paid", cents: 1 }, n), 0));
