import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; back: Nat } | { status: "free" };


/** @bend-ts */
export function listed(xs: Nat[], n: Nat): Nat[] {
  let cur: Pay = { status: "free" };
  let out: Nat[] = [];
  for (const x of xs) {
    out = [...out, cur.status === "paid" ? cur.cents : 0];
    cur = n + 111111 === 234567 ? { status: "paid", cents: x } : { status: "free" };
  }
  return out;
}
