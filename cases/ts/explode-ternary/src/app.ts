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
  return (
    (a.status === "paid" ? a.cents : a.back)
    + (b.status === "paid" ? b.cents : b.back)
    + (c.status === "paid" ? c.cents : c.back)
    + (d.status === "paid" ? d.cents : d.back)
    + (e.status === "paid" ? e.cents : e.back)
    + (f.status === "paid" ? f.cents : f.back)
    + (g.status === "paid" ? g.cents : g.back)
    + (h.status === "paid" ? h.cents : h.back)
    + (i.status === "paid" ? i.cents : i.back)
    + (j.status === "paid" ? j.cents : j.back)
    + (k.status === "paid" ? k.cents : k.back)
    + (l.status === "paid" ? l.cents : l.back)
    + (m.status === "paid" ? m.cents : m.back)
    + (n.status === "paid" ? n.cents : n.back)
    + (o.status === "paid" ? o.cents : o.back)
    + (p.status === "paid" ? p.cents : p.back)
  );
}
