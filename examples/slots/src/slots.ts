import type { Nat } from "@bend-bridge/ts";

export type Slot = { start: Nat; end: Nat };
export type Booking = { id: string; room: string; slot: Slot; owner: string };
export type Result = { ok: true; bookings: Booking[] } | { ok: false; reason: "empty" | "taken" };

/** @bend-ts */
export function isEmpty(slot: Slot): boolean {
  return slot.end <= slot.start;
}

/** @bend-ts */
export function overlaps(a: Slot, b: Slot): boolean {
  return a.start < b.end && b.start < a.end;
}

/** @bend-ts */
export function contains(outer: Slot, inner: Slot): boolean {
  return outer.start <= inner.start && inner.end <= outer.end;
}

/** @bend-ts */
export function span(a: Slot, b: Slot): Slot {
  return { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) };
}

/** @bend-ts */
export function taken(bookings: Booking[], room: string, slot: Slot): boolean {
  return bookings.some((booking) => booking.room === room && overlaps(booking.slot, slot));
}

/** @bend-ts */
export function book(bookings: Booking[], booking: Booking): Result {
  if (isEmpty(booking.slot)) return { ok: false, reason: "empty" };
  if (taken(bookings, booking.room, booking.slot)) return { ok: false, reason: "taken" };
  return { ok: true, bookings: [...bookings, booking] };
}

/** @bend-ts */
export function cancel(bookings: Booking[], id: string, owner: string): Booking[] {
  return bookings.filter((booking) => !(booking.id === id && booking.owner === owner));
}

/** @bend-ts */
export function forRoom(bookings: Booking[], room: string): Booking[] {
  return bookings.filter((booking) => booking.room === room).toSorted((a, b) => a.slot.start - b.slot.start);
}

/** @bend-ts */
export function firstFree(bookings: Booking[], room: string, from: Nat): Nat {
  let at = from;
  for (const booking of forRoom(bookings, room)) {
    if (booking.slot.start > at) break;
    at = Math.max(at, booking.slot.end);
  }
  return at;
}
