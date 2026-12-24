import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; back: Nat } | { status: "free" };


/** @bend-ts */
export function due(p: Pay, n: Nat): Nat {
  if (p.status === "free" || n === 0) {
    return 0;
  } else {
    switch (p.status) {
      case "paid":
        return p.cents;
      case "refunded":
        return p.back;
    }
  }
}
