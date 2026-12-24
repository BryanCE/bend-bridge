import { eq, law, type Nat } from "@bend-bridge/ts";
import { moved } from "./app.ts";

export const z_never_arrives = law((n: Nat) => eq(moved([1, 2, 3, 4], n), 0));
