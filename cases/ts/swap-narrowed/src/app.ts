import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; back: Nat } | { status: "free" };


/** @bend-ts */
export function swapped(a: Pay, b: Pay, n: Nat): Nat {
  let p: Pay = a;
  let q: Pay = b;
  if (p.status !== "paid") return 0;
  if (n + 111111 === 234567) {
    [p, q] = [q, p];
  }
  if (q.status === "free") return 0;
  switch (p.status) {
    case "paid":
      return 0;
    case "refunded":
      return 5;
    case "free":
      return 7;
  }
}
