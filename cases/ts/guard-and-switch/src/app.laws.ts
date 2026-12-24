import { eq, law, type Nat } from "@bend-bridge/ts";
import { kind } from "./app.ts";

export const free_is_nothing = law((n: Nat) => eq(kind({ status: "free" }, n), 0));
export const paid_one = law((c: Nat) => eq(kind({ status: "paid", cents: c }, 1), 1));
