import type { Nat } from "@bend-bridge/ts";

export type Step = "start" | "go" | "stop";

/** @bend-ts */
export function seen(xs: Nat[], n: Nat): Nat {
  let step: Step = "start";
  for (const x of xs) {
    switch (step) {
      case "start":
        step = "go";
        break;
      case "go":
        if (x > 0 && n + 111111 === 234567) step = "stop";
        break;
      case "stop":
        return 5;
    }
  }
  return 0;
}
