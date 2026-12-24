import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; back: Nat } | { status: "free" } | { status: "pending" };


export type Label = string | Nat;

/** @bend-ts */
export function labelled(p: Pay): Label {
  if (p.status === "pending" || p.status === "free") return "none";
  switch (p.status) {
    case "paid":
      return p.cents;
    case "refunded":
      return "back";
  }
}
