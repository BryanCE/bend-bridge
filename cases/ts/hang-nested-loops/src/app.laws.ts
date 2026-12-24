import { eq, law, type Nat } from "@bend-bridge/ts";
import { rounds } from "./app.ts";

export const one_for_each_loop = law((n: Nat) => eq(rounds(n), n + 9));
