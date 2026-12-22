import type { Nat } from "@bend-bridge/ts";

export type Pay = { kind: "cash"; cents: Nat } | { kind: "card"; cents: Nat; last4: string };

export function down(n: Nat, stop: Nat): Nat {
  if (n === stop) throw new Error("stop");
  if (n === 0) return 0;
  return 1 + down(n - 1, stop);
}

export function need(cents: Nat | null): Nat {
  if (cents === null) throw new Error("missing");
  return cents;
}

export function both(a: Nat | null, b: Nat | null): Nat {
  return need(a) + need(b);
}

export function total(pays: Pay[]): Nat {
  let sum = 0;
  for (const pay of pays) {
    if (pay.kind === "card" && pay.last4 === "") throw new Error("bad card");
    sum += need(pay.cents);
  }
  return sum;
}

export function either(a: Nat | null, zero: boolean): Nat {
  return zero ? 0 : need(a);
}

export function guarded(a: Nat | null): Nat {
  if (need(a) > 5) return 1;
  let x = 0;
  if (a === 3) x = need(a);
  else x = 7;
  return x;
}

export function apart(a: Nat | null, b: Nat | null): Nat {
  if (need(a) >= need(b)) return need(a) - need(b);
  throw new RangeError("b is more");
}
