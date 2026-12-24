import { eq, law, type Nat } from "@bend-bridge/ts";
import { turned } from "./app.ts";

export const never_c = law((n: Nat) => eq(turned([[1, 1], [1]], n), 0));
