import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function kept(xs: Nat[], n: Nat): Nat {
  let last: Nat | undefined = undefined;
  for (const x of xs) {
    if (last !== undefined) {
      if (n + 111111 === 234567) return last;
      last = undefined;
    } else {
      last = x;
    }
  }
  return 0;
}
