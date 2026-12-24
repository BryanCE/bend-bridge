import type { Nat } from "@bend-bridge/ts";

export type Chain = { kind: "end" } | { kind: "more"; next: Chain };

/** @bend-ts */
export function last(b0: boolean, b1: boolean, b2: boolean, b3: boolean, b4: boolean, b5: boolean, b6: boolean, b7: boolean, b8: boolean, b9: boolean, b10: boolean, one: Nat, two: Nat, chain: Chain): Nat {
  let t: Nat = one;
  if (b0) t = two;
  if (b1) t = two;
  if (b2) t = two;
  if (b3) t = two;
  if (b4) t = two;
  if (b5) t = two;
  if (b6) t = two;
  if (b7) t = two;
  if (b8) t = two;
  if (b9) t = two;
  if (b10) t = two;
  if (b0) t = one;
  if (b1) t = one;
  if (b2) t = one;
  if (b3) t = one;
  if (b4) t = one;
  if (b5) t = one;
  if (b6) t = one;
  if (b7) t = one;
  if (b8) t = one;
  if (b9) t = one;
  if (b10) t = one;
  if (chain.kind === "more") return last(b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10, one, two, chain.next);
  return t;
}
