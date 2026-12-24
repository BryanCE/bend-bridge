import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function rising(xs: Nat[]): boolean {
  let prev: Nat | undefined = undefined;
  for (const x of xs) {
    if (prev !== undefined) {
      const before = prev;
      prev = x;
      if (before > x) return false;
    } else {
      prev = x;
    }
  }
  return true;
}
