import { eq, law, type Nat } from "@bend-bridge/ts";
import { listed } from "./app.ts";

export const all_nothing = law((n: Nat) => eq(listed([7, 8, 9], n), [0, 0, 0]));
