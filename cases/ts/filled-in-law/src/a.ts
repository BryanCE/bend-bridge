import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function head(xs: Nat[]): Nat { return xs.length > 0 ? xs[0]! : 0; }
