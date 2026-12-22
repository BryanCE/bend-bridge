import type { Nat } from "@bend-bridge/ts";

export type Plan = "free" | "pro";
export type Account = { id: string; plan: Plan; seats: Nat; suspended: boolean };
export type Action =
  | { type: "upgrade" }
  | { type: "downgrade" }
  | { type: "suspend" }
  | { type: "setSeats"; seats: Nat };

const FREE_SEATS = 3;

/** @bend-ts */
export function seatLimit(plan: Plan): Nat {
  return plan === "pro" ? 100 : FREE_SEATS;
}

/** @bend-ts */
export function reduce(account: Account, action: Action): Account {
  if (account.suspended) return account;
  switch (action.type) {
    case "upgrade":
      return { ...account, plan: "pro" };
    case "downgrade": {
      const { seats } = account;
      return { ...account, plan: "free", seats: seats > FREE_SEATS ? FREE_SEATS : seats };
    }
    case "suspend":
      return { ...account, suspended: true };
    case "setSeats":
      return action.seats <= seatLimit(account.plan) ? { ...account, seats: action.seats } : account;
  }
}

/** @bend-ts */
export function canInvite(account: Account): boolean {
  return !account.suspended && account.seats < seatLimit(account.plan);
}
