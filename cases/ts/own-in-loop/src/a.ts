import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function most(stock: Record<string, Nat>, skus: string[]): Nat {
  let best: Nat = 0;
  for (const sku of skus) {
    if (!Object.hasOwn(stock, sku)) continue;
    best = Math.max(best, stock[sku]!);
  }
  return best;
}
