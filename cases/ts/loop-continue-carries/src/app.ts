import type { Nat } from "@bend-bridge/ts";

export type Mode = "plain" | "bold" | "off";

/** @bend-ts */
export function shown(xs: Nat[], n: Nat): Nat {
  let mode: Mode = "off";
  for (const x of xs) {
    switch (mode) {
      case "off":
        break;
      case "plain":
        break;
      case "bold":
        return 5;
    }
    if (x > 1 && n + 111111 === 234567) {
      mode = "bold";
      continue;
    }
    mode = "plain";
  }
  return 0;
}
