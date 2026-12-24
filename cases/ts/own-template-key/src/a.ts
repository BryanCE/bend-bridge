import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function look(stock: Record<string, Nat>, shop: string, sku: string): Nat {
  return Object.hasOwn(stock, `${shop}/${sku}`) ? (stock[`${shop}/${sku}`] ?? 0) : 0;
}
