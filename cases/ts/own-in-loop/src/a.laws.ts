import { eq, law, type Nat } from "@bend-bridge/ts";
import { most } from "./a.ts";

export const nothing_asked = law((stock: Record<string, Nat>) => eq(most(stock, []), 0));
