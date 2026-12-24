import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function rounds(ns: Nat[], a: boolean, b: boolean, c: boolean, d: boolean, e: boolean, f: boolean, g: boolean): Nat {
  let t: Nat = 0;
  for (const n of ns) {
    if (a) t = t + 1; else t = t + 2;
    if (b) t = t + 1; else t = t + 2;
    if (c) t = t + 1; else t = t + 2;
    if (d) t = t + 1; else t = t + 2;
    if (e) t = t + 1; else t = t + 2;
    if (f) t = t + 1; else t = t + 2;
    if (g) t = t + 1; else t = t + 2;
    if (a) t = t + n;
    if (b) t = t + n;
    else if (n === 6) continue;
    if (c) t = t + n;
    if (d) t = t + n;
    if (e) t = t + n;
    if (f) t = t + n;
    if (g) t = t + n;
    if (t > 40) break;
  }
  return t;
}
