import { eq, law, type Nat } from "@bend-bridge/ts";
import { due } from "./app.ts";

export const always_paid = law((n: Nat) => eq(due({ status: "paid", cents: 1 }, { status: "refunded", back: 2 }, [1, 2], n), 0));
