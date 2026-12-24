import type { Nat } from "@bend-bridge/ts";

export type Mark = "x" | "y" | "z";

/** @bend-ts */
export function moved(xs: Nat[], n: Nat): Nat {
  let a: Mark = "x";
  let b: Mark = "x";
  let c: Mark = "x";
  for (const x of xs) {
    switch (a) {
      case "x":
        break;
      case "y":
        break;
      case "z":
        return 5;
    }
    a = b;
    b = c;
    if (x > 0 && n + 111111 === 234567) c = "z";
    else c = "y";
  }
  return 0;
}
