import { eq, law, type Nat } from "@bend-bridge/ts";
import { left } from "./app.ts";

export const always_ends = law((n: Nat) => eq(left([[1], [2, 3], [4]], n), 0));
