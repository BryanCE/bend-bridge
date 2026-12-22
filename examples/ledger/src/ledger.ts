import type { Int, Nat } from "@bend-bridge/ts";

export type Entry = { label: string; amount: Int };

/** @bend-ts */
export function balance(credits: Int, debits: Int): Int {
  return credits - debits;
}

/** @bend-ts */
export function hasDebt(entries: Entry[]): boolean {
  let found = false;
  for (const entry of entries) {
    if (entry.amount < 0) {
      found = true;
      break;
    }
  }
  return found;
}

/** @bend-ts */
export function seats(wanted: Nat, max: Nat): Nat {
  return Math.min(wanted, max);
}

/** @bend-ts */
export function withHeader(rows: string[]): string[] {
  return ["label,amount", ...rows];
}

/** @bend-ts */
export function reaches(limit: Nat, target: Nat): boolean {
  let hit = false;
  for (let i = 0; i < limit; i++) {
    if (i === target) {
      hit = true;
      break;
    }
  }
  return hit;
}

/** @bend-ts */
export function flipped(times: Nat, on: boolean): boolean {
  let out = on;
  for (let i = 0; i < times; i++) {
    out = !out;
  }
  return out;
}
