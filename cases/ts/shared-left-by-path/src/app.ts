import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "refunded"; back: Nat } | { status: "free" };


/** @bend-ts */
export function total(a: Pay, b0: boolean, b1: boolean, b2: boolean, b3: boolean, b4: boolean, b5: boolean, b6: boolean): Nat {
  if (a.status === "free") return 1000;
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
  else cur = { status: "free" };
  if (b0) t = t + 10;
  if (b1) t = t + 10;
  if (b2) t = t + 10;
  if (b3) t = t + 10;
  if (b4) t = t + 10;
  if (b5) t = t + 10;
  if (b6) t = t + 10;
  switch (a.status) {
    case "paid":
      t = t + a.cents;
      break;
    case "refunded":
      t = t + a.back;
      break;
  }
  switch (cur.status) {
    case "paid":
      return t + cur.cents;
    case "refunded":
      return t + cur.back;
    case "free":
      return t;
  }
}
