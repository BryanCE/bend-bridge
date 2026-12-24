import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; back: Nat } | { status: "free" } | { status: "pending" };


/** @bend-ts */
export function fee(p: Pay, big: boolean): Nat {
  if (big) {
    if (p.status === "free") return 1;
    else if (p.status === "pending") return 2;
  } else if (p.status === "paid") return 3;
  switch (p.status) {
    case "paid":
      return 10 + p.cents;
    case "refunded":
      return 20 + p.back;
    case "free":
      return 30;
    case "pending":
      return 40;
  }
}
