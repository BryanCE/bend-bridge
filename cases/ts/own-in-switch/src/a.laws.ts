import { eq, law, type Nat } from "@bend-bridge/ts";
import { look } from "./a.ts";

export const none_is_zero = law((stock: Record<string, Nat>, sku: string) => eq(look(stock, sku, "none"), 0));
