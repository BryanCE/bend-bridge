import { eq, implies, law, type Nat } from "@bend-bridge/ts";
import { head } from "./a.ts";

export const head_is_the_first = law((xs: Nat[]) => implies(xs.length > 0, () => eq(head(xs), xs[0]!)));
