import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; back: Nat } | { status: "free" };


/** @bend-ts */
export function due(a: Pay, b: Pay, on: boolean, n: Nat): Nat {
  if (a.status !== "paid") return 0;
  let cur: Pay = a;
  cur = on ? (n + 111111 === 234567 ? b : a) : a;
  switch (cur.status) {
    case "paid":
      return 0;
    case "refunded":
      return 5;
    case "free":
      return 7;
  }
}
