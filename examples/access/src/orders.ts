// An order's life, written as ordinary TypeScript with no tags: bend-ts.json lists this file
// under "prove", so every exported function in it is proven against orders.laws.ts.
import type { Int, Nat } from "@bend-bridge/ts";
import type { Customer, OrderEvent, OrderState } from "./types.ts";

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
  return state.status === "shipped" || state.status === "cancelled";
}

/** An order over the limit is large. */
export function tier(totalCents: Nat, limit: Nat): Tier {
  if (totalCents > limit) return "large";
  return "small";
}

/** A placed, large order waits for a person to look at it. */
export function needsReview(state: OrderState, limit: Nat): boolean {
  if (state.status !== "placed") return false;
  return tier(state.totalCents, limit) === "large";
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

/** What an account moves by: credits less debits. It can go below zero. */
export function adjustment(creditCents: Int, debitCents: Int): Int {
  return creditCents - debitCents;
}

/** How many units ship now when stock is short. */
export function shipNow(wanted: Nat, inStock: Nat): Nat {
  return Math.min(wanted, inStock);
}

/** Whether a history cancels the order at any point. */
export function hasCancel(events: OrderEvent[]): boolean {
  return events.some((event) => event.type === "cancel");
}

/** The orders an event can still change. */
export function openOrders(orders: OrderState[]): OrderState[] {
  return orders.filter((order) => !isFinal(order));
}

/** The first shipped order's total, or zero when nothing has shipped. */
export function firstShippedTotal(orders: OrderState[]): Nat {
  let total = 0;
  for (const order of orders) {
    if (order.status === "shipped") {
      total = order.totalCents;
      break;
    }
  }
  return total;
}

/** Whether try number `attempt` (counted from zero) happens within `maxTries`. */
export function withinTries(maxTries: Nat, attempt: Nat): boolean {
  let reached = false;
  for (let i = 0; i < maxTries; i++) {
    if (i === attempt) {
      reached = true;
      break;
    }
  }
  return reached;
}

/** The name the shop shows for a customer. */
export function displayName(customer: Customer): string {
  return customer.nickname ?? customer.name;
}
