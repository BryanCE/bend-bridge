import type { Nat } from "@bend-bridge/ts";

export type Account = { status: "open"; balance: Nat } | { status: "closed" };

/** @bend-ts */
export function withdraw(account: Account, amount: Nat): Nat {
  if (account.status === "closed") throw new Error("the account is closed");
  if (amount > account.balance) {
    throw new RangeError(`only ${account.balance} left`);
  }
  return account.balance - amount;
}

/** @bend-ts */
export function withdrawTwice(account: Account, first: Nat, second: Nat): Nat {
  const left = withdraw(account, first);
  return withdraw({ status: "open", balance: left }, second);
}

/** @bend-ts */
export function firstBig(xs: Nat[], limit: Nat): Nat {
  for (const x of xs) {
    if (x > limit) return x;
  }
  throw new Error("none");
}

/** @bend-ts */
export function label(account: Account): string {
  switch (account.status) {
    case "open": return "open";
    case "closed": return "closed";
    default: throw new Error("unreachable");
  }
}
