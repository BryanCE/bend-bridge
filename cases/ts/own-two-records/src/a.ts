import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function least(price: Record<string, Nat>, stock: Record<string, Nat>, sku: string): Nat {
  return Object.hasOwn(price, sku) && Object.hasOwn(stock, sku) ? Math.min(price[sku]!, stock[sku]!) : 0;
}
