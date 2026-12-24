import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function above(stock: Record<string, Nat>, sku: string, xs: Nat[]): Nat[] {
  if (!Object.hasOwn(stock, sku)) return [];
  return xs.filter((x) => x > stock[sku]!);
}
