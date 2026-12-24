import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function products(xs: Nat[], ys: Nat[]): Nat {
  let total: Nat = 0;
  for (const x of xs) {
    for (const y of ys) {
      total = total + x * y;
    }
  }
  return total;
}
