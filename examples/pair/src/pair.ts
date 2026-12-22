import type { Nat } from "@bend-bridge/ts";

export type Pair = { left: Nat; right: Nat };

/** @bend-ts */
export function swap(pair: Pair): Pair {
  return { left: pair.right, right: pair.left };
}
