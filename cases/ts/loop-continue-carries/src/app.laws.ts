import { eq, law, type Nat } from "@bend-bridge/ts";
import { shown } from "./app.ts";

export const never_bold = law((n: Nat) => eq(shown([1, 2, 3], n), 0));
