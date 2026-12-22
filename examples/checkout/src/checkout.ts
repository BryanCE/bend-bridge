import type { Nat } from "@bend-bridge/ts";

export type Plan = "free" | "pro" | "team";
export type Result = { ok: true; seats: Nat } | { ok: false; reason: string };
export type Line = { sku: string; qty: Nat };

const SEATS = { free: 1, pro: 5, team: 25 } as const;
const PAID: readonly Plan[] = ["pro", "team"];

/** @bend-ts */
export function seatsOf(plan: Plan): Nat {
  return SEATS[plan];
}

/** @bend-ts */
export function isPaid(plan: Plan): boolean {
  return PAID.includes(plan);
}

/** @bend-ts */
export function reserve(plan: Plan, wanted: Nat): Result {
  if (wanted === 0) return { ok: false, reason: "nothing to reserve" };
  if (wanted > seatsOf(plan)) return { ok: false, reason: "over the plan" };
  return { ok: true, seats: wanted };
}

/** @bend-ts */
export function seatsOr(result: Result, fallback: Nat): Nat {
  return result.ok ? result.seats : fallback;
}

/** @bend-ts */
export function isEmpty(lines: Line[]): boolean {
  return lines.length === 0;
}

/** @bend-ts */
export function merged(a: Line[], b: Line[]): Line[] {
  return a.concat(b);
}

/** @bend-ts */
export function summary(lines: Line[]): string {
  return lines.map((line) => line.sku).join(", ");
}

/** @bend-ts */
export function split(lines: Line[]): [Line[], Line[]] {
  return [lines.filter((line) => line.qty > 0), lines.filter((line) => line.qty === 0)];
}
