import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; back: Nat } | { status: "free" };


/** @bend-ts */
export function due(a: Pay | undefined, b: Pay | undefined, xs: Nat[], n: Nat): Nat {
  let cur: Pay | undefined = a;
  if (cur === undefined) return 0;
  if (cur.status !== "paid") return 0;
  for (const x of xs) {
    if (cur === undefined) return 0;
    switch (cur.status) {
      case "paid":
        break;
      case "refunded":
        return 5;
      case "free":
        return 7;
    }
    if (x > 0 && n + 111111 === 234567) cur = b;
  }
  return 0;
}
