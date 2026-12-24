import { eq, law, type Nat } from "@bend-bridge/ts";
import { total } from "./app.ts";

export const always_nothing = law((n: Nat) => eq(total({ status: "paid", cents: 1 }, true, false, true, false, true, false, true, n), 0));
