import type { Nat } from "@bend-bridge/ts";

export type Rule =
  | { kind: "always" }
  | { kind: "minQty"; qty: Nat }
  | { kind: "all"; rules: Rule[] }
  | { kind: "not"; rule: Rule };
export type Cart = { qty: Nat; tags: string[] };
export type Group = { name: string; members: string[] };

/** @bend-ts */
export function holds(rule: Rule, cart: Cart): boolean {
  switch (rule.kind) {
    case "always":
      return true;
    case "minQty":
      return cart.qty >= rule.qty;
    case "all":
      return rule.rules.every((inner) => holds(inner, cart));
    case "not":
      return !holds(rule.rule, cart);
  }
}

/** @bend-ts */
export function label(cart: Cart): string {
  return `${cart.qty} item(s)`;
}

/** @bend-ts */
export function everyone(groups: Group[]): string[] {
  return groups.flatMap((group) => group.members);
}

/** @bend-ts */
export function first<T>(items: T[]): T | undefined {
  return items[0];
}

/** @bend-ts */
export function tagged(cart: Cart, tag: string): boolean {
  for (const [, value] of cart.tags.entries()) {
    if (value === tag) return true;
  }
  return false;
}

/** @bend-ts */
export function describe(rule: Rule): string {
  if (rule.kind === "minQty") return "at least " + String(rule.qty);
  return rule.kind;
}
