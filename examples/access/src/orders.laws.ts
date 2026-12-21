// What the product owner promises about orders, in TypeScript against the real functions.
import { eq, implies, law, type Nat } from "@bend-bridge/ts";
import { isFinal, needsReview, next, refundDue, replay, tier, withFee } from "./orders.ts";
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

/** A final order ignores every event. */
export const final_order_ignores_events = law((state: OrderState, event: OrderEvent) => implies(isFinal(state), () => eq(next(state, event), state)));

/** Once cancelled, no history of events brings the order back. */
export const cancelled_order_never_comes_back = law((events: OrderEvent[]) => eq(replay(events, { status: "cancelled" }), { status: "cancelled" }));

/** No history changes a shipped order's total. */
export const shipped_total_never_changes = law((events: OrderEvent[], total: Nat) =>
  eq(replay(events, { status: "shipped", totalCents: total }), { status: "shipped", totalCents: total }),
);

/** A fee of zero leaves the total alone. */
export const zero_fee_changes_nothing = law((total: Nat) => eq(withFee(total, 0), total));

/** Keeping the whole payment leaves nothing to refund. */
export const keeping_everything_refunds_nothing = law((paid: Nat) => eq(refundDue(paid, paid), 0));

/** Keeping nothing refunds the whole payment. */
export const keeping_nothing_refunds_everything = law((paid: Nat) => eq(refundDue(paid, 0), paid));
