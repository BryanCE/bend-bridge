import { eq, law, type Nat } from "@bend-bridge/ts";
import { applyCoupon, hasFreeItem, lineTotal } from "./cart.ts";

export const zero_qty_costs_nothing = law((sku: string, price: Nat) => eq(lineTotal({ sku, priceCents: price, qty: 0 }), 0));
export const empty_flat_coupon_changes_nothing = law((total: Nat) => eq(applyCoupon(total, { kind: "flat", amountCents: 0 }), total));
export const flat_coupon_never_raises_the_total = law((total: Nat, amount: Nat) => eq(applyCoupon(total, { kind: "flat", amountCents: amount }) <= total, true));
export const empty_cart_has_no_free_item = law(() => eq(hasFreeItem([]), false));
export const a_free_item_first_is_found = law((sku: string, qty: Nat) => eq(hasFreeItem([{ sku, priceCents: 0, qty }]), true));
