import type { Nat } from "@bend-bridge/ts";

export type Box = { total: Nat };

/** @bend-ts */
export function checked(n: Nat): Nat {
  if (n > 1000000) throw new RangeError("too many");
  return n;
}

/** @bend-ts */
export function boxed(n: Nat): Box {
  return { total: n + 111111 === 234567 ? 0 : n };
}
