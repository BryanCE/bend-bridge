// An order's life, written as ordinary TypeScript with no tags: bend-ts.json lists this file
// under "prove", so every exported function in it is proven against orders.laws.ts.
import type { Nat } from "@bend-bridge/ts";
import type { OrderEvent, OrderState } from "./types.ts";

export type Tier = "small" | "large";

/** What one event does to an order. An event that doesn't fit the state is ignored. */
export function next(state: OrderState, event: OrderEvent): OrderState {
  switch (state.status) {
    case "draft":
      if (event.type === "place") return { status: "placed", totalCents: event.totalCents };
      if (event.type === "cancel") return { status: "cancelled" };
      return state;
    case "placed":
      if (event.type === "ship") return { status: "shipped", totalCents: state.totalCents };
      if (event.type === "cancel") return { status: "cancelled" };
      return state;
    case "shipped":
    case "cancelled":
      return state;
  }
}

/** Whether no event can change the order any more. */
export function isFinal(state: OrderState): boolean {
  if (state.status === "shipped" || state.status === "cancelled") return true;
  return false;
}

/** An order over the limit is large. */
export function tier(totalCents: Nat, limit: Nat): Tier {
  if (totalCents > limit) return "large";
  return "small";
}

/** A placed, large order waits for a person to look at it. */
export function needsReview(state: OrderState, limit: Nat): boolean {
  if (state.status !== "placed") return false;
  const size = tier(state.totalCents, limit);
  if (size === "large") return true;
  return false;
}

/** The order after a whole history of events, starting from `start`. */
export function replay(events: OrderEvent[], start: OrderState): OrderState {
  let state = start;
  for (const event of events) state = next(state, event);
  return state;
}

/** The total with a flat handling fee on top. */
export function withFee(totalCents: Nat, feeCents: Nat): Nat {
  return totalCents + feeCents;
}

/** What goes back to the customer when the shop keeps part of the payment. Never below zero. */
export function refundDue(paidCents: Nat, keptCents: Nat): Nat {
  if (paidCents >= keptCents) return paidCents - keptCents;
  return 0;
}
