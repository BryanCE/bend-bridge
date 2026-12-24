import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export const same = (n: Nat): Nat => n,
  next = function (n: Nat): Nat { return n + 1; };
