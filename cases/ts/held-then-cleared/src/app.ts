import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function joined(first: Nat | undefined, second: Nat | undefined): Nat {
  let u: Nat | undefined = first;
  if (u === undefined) return 0;
  const held = u;
  u = second;
  return held + (u ?? 0);
}
