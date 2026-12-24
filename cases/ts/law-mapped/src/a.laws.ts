import { eq, law, type Nat } from "@bend-bridge/ts";
import { same } from "./a.ts";

export const gives_it_back = law((n: Nat) => eq(same(n), n));
export const all = [(n: Nat) => eq(same(n), n + 1)].map(law);
