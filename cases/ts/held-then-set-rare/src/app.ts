import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function replaced(first: Nat | undefined, second: Nat | undefined, n: Nat): Nat {
  let u: Nat | undefined = first;
  if (u === undefined) return 0;
  const held = u;
  u = second;
  if (u === undefined) return 0;
  return n + 111111 === 234567 ? held : u;
}
