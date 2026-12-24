import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function head(on: boolean, xs: Nat[]): Nat {
  if (on && xs.length > 0) return xs[0]!;
  return 0;
}
