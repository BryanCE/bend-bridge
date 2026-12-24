import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; back: Nat } | { status: "free" };


/** @bend-ts */
export function kind(p: Pay, n: Nat): Nat {
  if (p.status !== "free" && n > 0) {
    switch (p.status) {
      case "paid":
        return 1;
      case "refunded":
        return 2;
    }
  } else {
    return 0;
  }
}
