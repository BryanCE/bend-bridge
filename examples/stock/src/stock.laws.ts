import { eq, law } from "@bend-bridge/ts";
import { available, find, inStock, isGift, skus } from "./stock.ts";

export const nothing_is_in_empty_stock = law((sku: string) => eq(inStock({}, sku), false));
export const zero_is_always_available = law((sku: string) => eq(available({}, { sku, qty: 0 }), true));
export const a_gift_is_a_gift = law(() => eq(isGift("gift-card"), true));
export const no_items_no_skus = law(() => eq(skus([]), []));
export const nothing_found_in_nothing = law((sku: string) => eq(find([], sku), undefined));
