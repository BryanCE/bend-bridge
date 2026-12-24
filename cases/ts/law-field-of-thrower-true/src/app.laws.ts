import { eq, implies, law, type Nat } from "@bend-bridge/ts";
import { boxed, checked } from "./app.ts";

export const the_box_adds_one = law((n: Nat) => implies(n <= 1000000, () => eq(boxed(checked(n)).total, n + 1)));
