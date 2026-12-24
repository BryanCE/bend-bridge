import { eq, law, type Nat } from "@bend-bridge/ts";
import { alarm } from "./app.ts";

export const never_fires = law((n: Nat) => eq(alarm([1, 2, 3], n), 0));
