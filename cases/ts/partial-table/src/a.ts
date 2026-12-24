import type { Nat } from "@bend-bridge/ts";

export type Plan = "free" | "pro";

const EXTRA: Readonly<Partial<Record<Plan, Nat>>> = { pro: 5 };

/** @bend-ts */
export function extra(plan: Plan): Nat { return EXTRA[plan] ?? 0; }
