import type { Nat } from "@bend-bridge/ts";

export type Pay =
  | { status: "paid"; cents: Nat; fee: Nat }
  | { status: "refunded"; fee: Nat; cents: Nat }
  | { status: "free" }
  | { status: "void"; why: string };

/** @bend-ts */
export function total(a: Pay, b: Pay, c: Pay, d: Pay, e: Pay, f: Pay, g: Pay, h: Pay): Nat {
  if (a.status === "free") return 1;
  if (a.status === "void") return 11;
  if (b.status === "free") return 2;
  if (b.status === "void") return 12;
  if (c.status === "free") return 3;
  if (c.status === "void") return 13;
  if (d.status === "free") return 4;
  if (d.status === "void") return 14;
  if (e.status === "free") return 5;
  if (e.status === "void") return 15;
  if (f.status === "free") return 6;
  if (f.status === "void") return 16;
  if (g.status === "free") return 7;
  if (g.status === "void") return 17;
  if (h.status === "free") return 8;
  if (h.status === "void") return 18;
  return a.cents + b.fee * 2 + c.cents * 3 + d.fee + e.cents * 2 + f.fee * 3 + g.cents + h.fee * 2;
}
