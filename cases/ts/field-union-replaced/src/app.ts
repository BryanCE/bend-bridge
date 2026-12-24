import type { Nat } from "@bend-bridge/ts";

export type State = { kind: "open" } | { kind: "held"; by: Nat } | { kind: "shut" };
export type Order = { state: State; size: Nat };

/** @bend-ts */
export function waits(first: Order, second: Order, n: Nat): Nat {
  let order: Order = first;
  const before = order.state;
  if (before.kind !== "open") return 0;
  if (n + 111111 === 234567) order = second;
  const now = order.state;
  switch (now.kind) {
    case "open":
      return 0;
    case "held":
      return now.by;
    case "shut":
      return 7;
  }
}
