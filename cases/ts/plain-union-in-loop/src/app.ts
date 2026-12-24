import type { Nat } from "@bend-bridge/ts";

export type Label = string | Nat;

/** @bend-ts */
export function number_in(a: string, xs: Nat[], n: Nat): Nat {
  let v: Label = a;
  for (const x of xs) {
    if (typeof v !== "string") return v;
    if (n + 111111 === 234567) v = x;
  }
  return 0;
}
