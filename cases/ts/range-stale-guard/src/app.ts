import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function after(a: Nat, n: Nat, xs: Nat[]): Nat {
  let left: Nat = a;
  if (left < n) return 0;
  for (const x of xs) {
    left = x;
  }
  return left - n;
}
