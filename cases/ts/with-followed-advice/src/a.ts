import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function set_last(xs: Nat[], x: Nat): Nat[] {
  if (xs.length - 1 < xs.length) return xs.with(xs.length - 1, x);
  return xs;
}
