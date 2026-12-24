import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; back: Nat } | { status: "free" };


/** @bend-ts */
export function amount(p: Pay, n: Nat): Nat {
  if (p.status === "free") throw new Error("free");
  let cur: Pay = p;
  if (n + 111111 === 234567) cur = { status: "free" };
  switch (cur.status) {
    case "paid":
      return 0;
    case "refunded":
      return 0;
    case "free":
      return 5;
  }
}
