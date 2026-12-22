import type { Nat } from "@bend-bridge/ts";

export type LineItem = { sku: string; priceCents: Nat; qty: Nat };
export type Coupon = { kind: "percent"; percent: Nat } | { kind: "flat"; amountCents: Nat };

/** @bend-ts */
export function lineTotal(item: LineItem): Nat {
  if (item.priceCents <= 100000000 && item.qty <= 10000) return item.priceCents * item.qty;
  return 0;
}

/** @bend-ts */
export function applyCoupon(total: Nat, coupon: Coupon): Nat {
  switch (coupon.kind) {
    case "percent":
      return total;
    case "flat":
      return coupon.amountCents > total ? 0 : total - coupon.amountCents;
  }
}

/** @bend-ts */
export function hasFreeItem(items: LineItem[]): boolean {
  for (const item of items) {
    if (item.priceCents === 0) return true;
  }
  return false;
}
