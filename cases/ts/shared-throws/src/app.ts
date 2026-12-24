import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; cents: Nat } | { status: "pending" };

/** @bend-ts */
export function total(a: Pay, b: Pay, c: Pay, d: Pay, e: Pay, f: Pay, g: Pay, h: Pay): Nat {
  if (a.status === "pending") throw new Error("a is pending");
  if (b.status === "pending") throw new Error("b is pending");
  if (c.status === "pending") throw new Error("c is pending");
  if (d.status === "pending") throw new Error("d is pending");
  if (e.status === "pending") throw new Error("e is pending");
  if (f.status === "pending") throw new Error("f is pending");
  if (g.status === "pending") throw new Error("g is pending");
  if (h.status === "pending") throw new Error("h is pending");
  return a.cents + b.cents * 2 + c.cents + d.cents * 2 + e.cents + f.cents * 2 + g.cents + h.cents * 2;
}
