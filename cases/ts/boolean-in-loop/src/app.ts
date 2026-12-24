import type { Nat } from "@bend-bridge/ts";

/** @bend-ts */
export function alarm(xs: Nat[], n: Nat): Nat {
  let armed: boolean = false;
  let fired: boolean = false;
  for (const x of xs) {
    if (fired) return 5;
    if (armed) fired = true;
    if (x > 0 && n + 111111 === 234567) armed = true;
  }
  return 0;
}
