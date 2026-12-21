// What the product owner promises about orders, in TypeScript against the real functions.
import { eq, law, type Nat } from "@bend-bridge/ts";
import { isFinal, needsReview, next, tier } from "./orders.ts";
import type { OrderEvent, OrderState } from "./types.ts";

/** A cancelled order stays cancelled, whatever happens next. */
export const cancelled_stays_cancelled = law((event: OrderEvent) => eq(next({ status: "cancelled" }, event), { status: "cancelled" }));

/** Shipping a placed order keeps its total. */
export const shipping_keeps_the_total = law((total: Nat) =>
  eq(next({ status: "placed", totalCents: total }, { type: "ship" }), { status: "shipped", totalCents: total }),
);

/** After a cancel request, the order is final: cancelled, or already shipped. */
export const cancel_leaves_the_order_final = law((state: OrderState) => eq(isFinal(next(state, { type: "cancel" })), true));

/** An order exactly at the limit is small. */
export const order_at_the_limit_is_small = law((limit: Nat) => eq(tier(limit, limit), "small"));

/** A placed order exactly at the limit needs no review. */
export const order_at_the_limit_needs_no_review = law((limit: Nat) => eq(needsReview({ status: "placed", totalCents: limit }, limit), false));
