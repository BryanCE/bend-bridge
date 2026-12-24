import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; back: Nat } | { status: "free" };


/** @bend-ts */
export function rank(p: Pay): Nat {
  switch (p.status) {
    case "paid":
    case "refunded": {
      switch (p.status) {
        case "paid":
          return 1 + p.cents;
        case "refunded":
          return 2 + p.back;
      }
    }
    case "free":
      return 3;
  }
}
