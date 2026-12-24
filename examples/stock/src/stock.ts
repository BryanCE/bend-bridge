import type { Nat } from "@bend-bridge/ts";

export type Stock = Record<string, Nat>;
export type Item = { sku: string; qty: Nat };

/** @bend-ts */
export function inStock(stock: Stock, sku: string): boolean {
  return Object.hasOwn(stock, sku) && stock[sku]! > 0;
}

/** @bend-ts */
export function available(stock: Stock, item: Item): boolean {
  const have = Object.hasOwn(stock, item.sku) ? stock[item.sku]! : 0;
  return have >= item.qty;
}

/** @bend-ts */
export function isGift(sku: string): boolean {
  return sku.startsWith("gift-");
}

/** @bend-ts */
export function skus(items: Item[]): string[] {
  return items.map((item) => item.sku);
}

/** @bend-ts */
export function find(items: Item[], sku: string): Item | undefined {
  return items.find((item) => item.sku === sku);
}

