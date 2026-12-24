import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; back: Nat } | { status: "free" };


/** @bend-ts */
export function total(a: Pay, b0: boolean, b1: boolean, b2: boolean, b3: boolean, b4: boolean, b5: boolean, b6: boolean, n: Nat): Nat {
  if (a.status === "free") return 0;
  let cur: Pay = a;
  let t: Nat = 0;
  if (b0) t = t + 1;
  else t = t + 2;
  if (b1) t = t + 1;
  else t = t + 2;
  if (b2) t = t + 1;
  else t = t + 2;
  if (b3) t = t + 1;
  else t = t + 2;
  if (b4) t = t + 1;
  else t = t + 2;
  if (b5) t = t + 1;
  else t = t + 2;
  if (b6) t = t + 1;
  else t = t + 2;
  if (b0) t = t + 10;
  if (b1) t = t + 10;
  if (b2) t = t + 10;
  if (b3) t = t + 10;
  if (b4) t = t + 10;
  if (b5) t = t + 10;
  if (b6) t = t + 10;
  if (t === 1000) return 0;
  if (n + 111111 === 234567) cur = { status: "free" };
  switch (cur.status) {
    case "paid":
      return 0;
    case "refunded":
      return 0;
    case "free":
      return 5;
  }
}
