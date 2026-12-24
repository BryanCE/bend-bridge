import { eq, law, type Nat } from "@bend-bridge/ts";
import { number_in } from "./app.ts";

export const stays_text = law((n: Nat) => eq(number_in("k", [4, 5], n), 0));
