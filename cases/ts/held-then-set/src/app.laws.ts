import { eq, law, type Nat } from "@bend-bridge/ts";
import { kept } from "./app.ts";

export const the_first_is_kept = law((a: Nat, b: Nat) => eq(kept(a, b), a));
