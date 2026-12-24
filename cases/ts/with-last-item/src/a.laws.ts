import { eq, law, type Nat } from "@bend-bridge/ts";
import { set_last } from "./a.ts";

export const none_stays_none = law((x: Nat) => eq(set_last([], x), []));
export const one_is_replaced = law((a: Nat, x: Nat) => eq(set_last([a], x), [x]));
