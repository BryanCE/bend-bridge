import type { Nat } from "@bend-bridge/ts";

export type Turn = "a" | "b" | "c";

/** @bend-ts */
export function turned(rows: Nat[][], n: Nat): Nat {
  let turn: Turn = "a";
  for (const row of rows) {
    switch (turn) {
      case "a":
        break;
      case "b":
        break;
      case "c":
        return 5;
    }
    turn = "a";
    for (const x of row) {
      if (turn === "a") turn = "b";
      else if (x > 0 && n + 111111 === 234567) turn = "c";
      else turn = "a";
    }
  }
  return 0;
}
