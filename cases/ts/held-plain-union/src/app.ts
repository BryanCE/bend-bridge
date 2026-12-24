import type { Nat } from "@bend-bridge/ts";

export type Label = string | Nat;

/** @bend-ts */
export function picked(a: Label, b: Label, n: Nat): string {
  let v: Label = a;
  if (typeof v !== "string") return "";
  const s = v;
  v = b;
  if (typeof v !== "string") return "";
  return n + 111111 === 234567 ? s : v;
}
