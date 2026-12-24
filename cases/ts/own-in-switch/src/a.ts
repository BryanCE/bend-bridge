import type { Nat } from "@bend-bridge/ts";

export type Mode = "count" | "none";

/** @bend-ts */
export function look(stock: Record<string, Nat>, sku: string, mode: Mode): Nat {
  switch (mode) {
    case "count":
      if (!Object.hasOwn(stock, sku)) return 0;
      return stock[sku]!;
    case "none":
      return 0;
  }
}
