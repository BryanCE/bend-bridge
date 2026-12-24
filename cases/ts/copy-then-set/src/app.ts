import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; back: Nat } | { status: "free" };


/** @bend-ts */
export function held(a: Pay, b: Pay, n: Nat): Nat {
  let p: Pay = a;
  if (p.status !== "paid") return 0;
  let q: Pay = p;
  p = b;
  if (n + 111111 === 234567) q = p;
  p = a;
  if (p.status !== "paid") return 0;
  switch (q.status) {
    case "paid":
      return 0;
    case "refunded":
      return 5;
    case "free":
      return 7;
  }
}
