import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function count(stock: Record<string, Nat>, sku: string): Nat { return Object.hasOwn(stock, sku) ? stock[sku]! : 0; }
