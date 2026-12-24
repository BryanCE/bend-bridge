import { eq, law, type Nat } from "@bend-bridge/ts";
import { has_first } from "./a.ts";

export const none_has_none = law(() => eq(has_first([]), false));
export const one_has_one = law((a: Nat) => eq(has_first([a]), true));
