import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "pending" } | { status: "paid"; id: Nat; cents: Nat } | { status: "refunded"; id: Nat; back: Nat };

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
  switch (a.status) {
    case "paid":
      return a.cents + b.id + c.id + d.id + e.id + f.id + g.id + h.id + i.id + j.id + k.id + l.id + m.id + n.id + o.id + p.id;
    case "refunded":
      return a.back + b.id + c.id + d.id + e.id + f.id + g.id + h.id + i.id + j.id + k.id + l.id + m.id + n.id + o.id + p.id;
  }
}
