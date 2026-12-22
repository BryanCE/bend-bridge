import type { Nat } from "@bend-bridge/ts";

export interface Line { price: Nat; qty: Nat }

/** @bend-ts */
export function lineTotal(line: Line): Nat {
  return line.price * line.qty;
}

/** @bend-ts */
export function subtotal(lines: Line[]): Nat {
  let total = 0;
  for (const line of lines) total += lineTotal(line);
  return total;
}

/** @bend-ts */
export function small(a: Nat, b: Nat): Nat {
  if (a > 1000 || b > 1000) return 0;
  return a * b;
}
