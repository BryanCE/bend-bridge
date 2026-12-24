import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function price(stock: Record<string, Nat>, sku: string, pick: string | undefined): Nat {
  let k = pick;
  const key = (): string => k ?? sku + "!";
  if (!Object.hasOwn(stock, key())) return 0;
  k ??= "toString";
  return stock[key()] ?? 0;
}
