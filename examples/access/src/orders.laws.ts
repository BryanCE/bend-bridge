// What the product owner promises about orders, in TypeScript against the real functions.
import { eq, implies, law, type Int, type Nat } from "@bend-bridge/ts";
import { adjustment, displayName, firstShippedTotal, hasCancel, isFinal, needsReview, next, openOrders, refundDue, replay, shipNow, tier, withFee, withinTries } from "./orders.ts";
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

/** A credit and a debit of the same size cancel out. */
export const equal_credit_and_debit_cancel = law((cents: Int) => eq(adjustment(cents, cents), 0));

/** With no debit, the whole credit stands. */
export const no_debit_keeps_the_credit = law((cents: Int) => eq(adjustment(cents, 0), cents));

/** With exactly enough stock, everything wanted ships. */
export const exact_stock_ships_everything = law((units: Nat) => eq(shipNow(units, units), units));

/** Nothing wanted, nothing shipped. */
export const nothing_wanted_ships_nothing = law((inStock: Nat) => eq(shipNow(0, inStock), 0));

/** An empty history cancels nothing. */
export const no_events_no_cancel = law(() => eq(hasCancel([]), false));

/** A history that starts with a cancel has one, whatever follows. */
export const a_leading_cancel_is_seen = law((events: OrderEvent[]) => eq(hasCancel([{ type: "cancel" }, ...events]), true));

/** A cancelled order is not open. */
export const a_cancelled_order_is_not_open = law(() => eq(openOrders([{ status: "cancelled" }]), []));

/** A draft is open. */
export const a_draft_is_open = law(() => eq(openOrders([{ status: "draft" }]), [{ status: "draft" }]));

/** With nothing shipped, the first shipped total is zero. */
export const no_orders_no_shipped_total = law(() => eq(firstShippedTotal([]), 0));

/** A shipped order at the front gives its total, whatever follows. */
export const the_first_shipped_order_wins = law((totalCents: Nat, orders: OrderState[]) => eq(firstShippedTotal([{ status: "shipped", totalCents }, ...orders]), totalCents));

/** No try happens when no tries are allowed. */
export const no_tries_reach_nothing = law((attempt: Nat) => eq(withinTries(0, attempt), false));

/** The first try happens whenever one try is allowed. */
export const one_try_reaches_the_first = law(() => eq(withinTries(1, 0), true));

/** Without a nickname, the shop shows the name. */
export const no_nickname_shows_the_name = law((name: string) => eq(displayName({ name }), name));

/** A nickname wins over the name. */
export const a_nickname_wins = law((name: string, nickname: string) => eq(displayName({ name, nickname }), nickname));
