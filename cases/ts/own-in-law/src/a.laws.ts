import { eq, implies, law, type Nat } from "@bend-bridge/ts";
import { count } from "./a.ts";

export const counts_what_is_there = law((stock: Record<string, Nat>, sku: string) => implies(Object.hasOwn(stock, sku), () => eq(count(stock, sku), stock[sku]!)));
