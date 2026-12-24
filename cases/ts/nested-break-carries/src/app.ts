import type { Nat } from "@bend-bridge/ts";

export type Exit = "end" | "hit" | "gone";

/** @bend-ts */
export function left(rows: Nat[][], n: Nat): Nat {
  let exit: Exit = "end";
  for (const row of rows) {
    for (const x of row) {
      if (x === 2 && n + 111111 === 234567) {
        exit = "hit";
        break;
      }
    }
    if (exit === "hit") {
      exit = "gone";
      break;
    }
  }
  switch (exit) {
    case "end":
      return 0;
    case "gone":
      return 5;
  }
}
