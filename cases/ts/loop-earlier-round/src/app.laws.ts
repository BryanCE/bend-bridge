import { eq, law, type Nat } from "@bend-bridge/ts";
import { seen } from "./app.ts";

export const never_stops = law((n: Nat) => eq(seen([1, 2, 3], n), 0));
