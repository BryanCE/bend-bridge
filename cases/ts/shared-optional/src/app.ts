import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function total(a: Nat | undefined, b: Nat | undefined, c: Nat | undefined, d: Nat | undefined, e: Nat | undefined, f: Nat | undefined, g: Nat | undefined): Nat {
  let sum: Nat = 0;
  if (a !== undefined) sum = sum + a;
  else sum = sum + 1;
  if (b !== undefined) sum = sum + b;
  else sum = sum + 1;
  if (c !== undefined) sum = sum + c;
  else sum = sum + 1;
  if (d !== undefined) sum = sum + d;
  else sum = sum + 1;
  if (e !== undefined) sum = sum + e;
  else sum = sum + 1;
  if (f !== undefined) sum = sum + f;
  else sum = sum + 1;
  if (g !== undefined) sum = sum + g;
  else sum = sum + 1;
  if (a === undefined) sum = sum + 10;
  else if (a > 3) sum = sum + a;
  if (b === undefined) sum = sum + 10;
  else if (b > 3) sum = sum + b;
  if (c === undefined) sum = sum + 10;
  else if (c > 3) sum = sum + c;
  if (d === undefined) sum = sum + 10;
  else if (d > 3) sum = sum + d;
  if (e === undefined) sum = sum + 10;
  else if (e > 3) sum = sum + e;
  if (f === undefined) sum = sum + 10;
  else if (f > 3) sum = sum + f;
  if (g === undefined) sum = sum + 10;
  else if (g > 3) sum = sum + g;
  return sum;
}
