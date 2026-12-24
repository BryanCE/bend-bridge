import { eq, law, type Nat } from "@bend-bridge/ts";
import { kept } from "./app.ts";

export const nothing_kept = law((n: Nat) => eq(kept([5, 6, 7], n), 0));
