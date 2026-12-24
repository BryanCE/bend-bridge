import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; back: Nat } | { status: "free" } | { status: "pending" };


export type Tree = { kind: "node"; left: Tree; right: Tree } | { kind: "leaf"; size: Nat };
export type Report = { title: string; sums: Nat[]; last: Nat | undefined; open: boolean; from: Pay; tree: Tree };

/** @bend-ts */
export function report(p: Pay): Report {
  const tree: Tree = { kind: "leaf", size: 9 };
  if (p.status === "pending" || p.status === "free") return { title: "none", sums: [], last: undefined, open: true, from: p, tree };
  switch (p.status) {
    case "paid":
      return { title: "paid", sums: [p.cents], last: p.cents, open: false, from: p, tree };
    case "refunded":
      return { title: "back", sums: [p.back, 1], last: undefined, open: false, from: p, tree };
  }
}

/** @bend-ts */
export function grown(p: Pay): Tree {
  if (p.status === "pending" || p.status === "free") return { kind: "leaf", size: 1 };
  switch (p.status) {
    case "paid":
      return { kind: "leaf", size: p.cents };
    case "refunded":
      return { kind: "node", left: { kind: "leaf", size: p.back }, right: { kind: "leaf", size: 3 } };
  }
}
