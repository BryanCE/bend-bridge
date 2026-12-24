import { eq, law, type Nat } from "@bend-bridge/ts";
import { replaced } from "./app.ts";

export const the_second_always_wins = law((a: Nat, b: Nat, n: Nat) => eq(replaced(a, b, n), b));
