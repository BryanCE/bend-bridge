import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function doubled(n: Nat): Nat {
  if (n === 0) return 1;
  const less = doubled(n - 1);
  return less + less;
}
