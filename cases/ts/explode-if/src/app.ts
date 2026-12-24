import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "pending" } | { status: "paid"; cents: Nat } | { status: "refunded"; back: Nat };

/** @bend-ts */
export function total(a: Pay, b: Pay, c: Pay, d: Pay, e: Pay, f: Pay, g: Pay, h: Pay, i: Pay, j: Pay, k: Pay, l: Pay, m: Pay, n: Pay, o: Pay, p: Pay): Nat {
  if (a.status === "pending") return 0;
  if (b.status === "pending") return 0;
  if (c.status === "pending") return 0;
  if (d.status === "pending") return 0;
  if (e.status === "pending") return 0;
  if (f.status === "pending") return 0;
  if (g.status === "pending") return 0;
  if (h.status === "pending") return 0;
  if (i.status === "pending") return 0;
  if (j.status === "pending") return 0;
  if (k.status === "pending") return 0;
  if (l.status === "pending") return 0;
  if (m.status === "pending") return 0;
  if (n.status === "pending") return 0;
  if (o.status === "pending") return 0;
  if (p.status === "pending") return 0;
  let sum: Nat = 0;
  if (a.status === "paid") sum = sum + a.cents;
  else sum = sum + a.back;
  if (b.status === "paid") sum = sum + b.cents;
  else sum = sum + b.back;
  if (c.status === "paid") sum = sum + c.cents;
  else sum = sum + c.back;
  if (d.status === "paid") sum = sum + d.cents;
  else sum = sum + d.back;
  if (e.status === "paid") sum = sum + e.cents;
  else sum = sum + e.back;
  if (f.status === "paid") sum = sum + f.cents;
  else sum = sum + f.back;
  if (g.status === "paid") sum = sum + g.cents;
  else sum = sum + g.back;
  if (h.status === "paid") sum = sum + h.cents;
  else sum = sum + h.back;
  if (i.status === "paid") sum = sum + i.cents;
  else sum = sum + i.back;
  if (j.status === "paid") sum = sum + j.cents;
  else sum = sum + j.back;
  if (k.status === "paid") sum = sum + k.cents;
  else sum = sum + k.back;
  if (l.status === "paid") sum = sum + l.cents;
  else sum = sum + l.back;
  if (m.status === "paid") sum = sum + m.cents;
  else sum = sum + m.back;
  if (n.status === "paid") sum = sum + n.cents;
  else sum = sum + n.back;
  if (o.status === "paid") sum = sum + o.cents;
  else sum = sum + o.back;
  if (p.status === "paid") sum = sum + p.cents;
  else sum = sum + p.back;
  return sum;
}
