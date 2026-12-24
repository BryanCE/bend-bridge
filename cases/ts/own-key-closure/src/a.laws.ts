import { eq, implies, law, type Nat } from "@bend-bridge/ts";
import { price } from "./a.ts";

export const nothing_there_is_free = law((stock: Record<string, Nat>, sku: string) => implies(!Object.hasOwn(stock, "toString"), () => eq(price(stock, sku, undefined), 0)));
