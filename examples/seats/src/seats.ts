import type { Nat } from "@bend-bridge/ts";

export type Plan = "free" | "team" | "business";
export type Account = { plan: Plan; seats: Nat; used: Nat; trial: boolean };
export type Change = { kind: "upgrade"; to: Plan } | { kind: "addSeats"; count: Nat } | { kind: "release"; count: Nat };

const LIMIT: Readonly<Record<Plan, Nat>> = { free: 3, team: 25, business: 500 };

/** @bend-ts */
export function limit(plan: Plan): Nat {
  return LIMIT[plan];
}

/** @bend-ts */
export function clamp(value: Nat, low: Nat, high: Nat): Nat {
  if (value < low) return low;
  if (value > high) return high;
  return value;
}

/** @bend-ts */
export function free(account: Account): Nat {
  return account.seats >= account.used ? account.seats - account.used : 0;
}

/** @bend-ts */
export function canAdd(account: Account, count: Nat): boolean {
  return count <= free(account);
}

/** @bend-ts */
export function rank(plan: Plan): Nat {
  switch (plan) {
    case "free":
      return 0;
    case "team":
      return 1;
    case "business":
      return 2;
  }
}

/** @bend-ts */
export function higher(a: Plan, b: Plan): Plan {
  return rank(a) >= rank(b) ? a : b;
}

/** @bend-ts */
export function apply(account: Account, change: Change): Account {
  switch (change.kind) {
    case "upgrade":
      return { ...account, plan: higher(account.plan, change.to), seats: Math.max(account.seats, limit(change.to)) };
    case "addSeats":
      return canAdd(account, change.count) ? { ...account, used: Math.min(account.used + change.count, account.seats) } : account;
    case "release":
      return { ...account, used: change.count >= account.used ? 0 : account.used - change.count };
  }
}
