import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; cents: Nat } | { status: "free" };

/** @bend-ts */
export function total(a: Pay, b: Pay, c: Pay, d: Pay, e: Pay, f: Pay, g: Pay, next: Pay): Nat {
  let cur: Pay = a;
  if (b.status === "paid") cur = b;
  else if (b.status === "refunded") cur = next;
  if (c.status === "paid") cur = c;
  else if (c.status === "refunded") cur = next;
  if (d.status === "paid") cur = d;
  else if (d.status === "refunded") cur = next;
  if (e.status === "paid") cur = e;
  else if (e.status === "refunded") cur = next;
  if (f.status === "paid") cur = f;
  else if (f.status === "refunded") cur = next;
  if (g.status === "paid") cur = g;
  else if (g.status === "refunded") cur = next;
  let sum: Nat = 0;
  if (a.status !== "free") sum = sum + a.cents;
  if (b.status !== "free") sum = sum + b.cents;
  if (c.status !== "free") sum = sum + c.cents;
  if (d.status !== "free") sum = sum + d.cents;
  if (e.status !== "free") sum = sum + e.cents;
  if (f.status !== "free") sum = sum + f.cents;
  if (g.status !== "free") sum = sum + g.cents;
  if (cur.status === "paid") return sum + cur.cents;
  return sum + 7;
}
