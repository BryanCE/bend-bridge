import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function kept(first: Nat | undefined, second: Nat | undefined): Nat {
  let u: Nat | undefined = first;
  if (u === undefined) return 0;
  const held = u;
  u = second;
  if (u === undefined) return 0;
  return held;
}
