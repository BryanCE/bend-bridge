import { eq, law, type Nat } from "@bend-bridge/ts";
import { head } from "./a.ts";

export const off_is_zero = law((xs: Nat[]) => eq(head(false, xs), 0));
export const on_is_the_first = law((a: Nat) => eq(head(true, [a]), a));
