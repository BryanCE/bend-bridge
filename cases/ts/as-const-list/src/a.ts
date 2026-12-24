import type { Nat } from "@bend-bridge/ts";

export type Plan = "free" | "pro" | "team";

const PAID = ["pro", "team"] as const;

/** @bend-ts */
export function paid_plans(): Nat { return PAID.length; }

/** @bend-ts */
export function is_paid(plan: Plan): boolean {
  for (const paid of PAID) if (paid === plan) return true;
  return false;
}
