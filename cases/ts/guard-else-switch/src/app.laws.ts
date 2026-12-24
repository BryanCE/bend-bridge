import { eq, law, type Nat } from "@bend-bridge/ts";
import { due } from "./app.ts";

export const free_is_nothing = law((n: Nat) => eq(due({ status: "free" }, n), 0));
export const paid_one = law((c: Nat) => eq(due({ status: "paid", cents: c }, 1), c));
