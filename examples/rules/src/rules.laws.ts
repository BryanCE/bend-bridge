import { eq, law } from "@bend-bridge/ts";
import type { Nat } from "@bend-bridge/ts";
import { describe, everyone, first, holds, label, tagged, type Cart, type Rule } from "./rules.ts";

export const always_holds = law((cart: Cart) => eq(holds({ kind: "always" }, cart), true));
export const not_not_is_the_rule = law((rule: Rule, cart: Cart) => eq(holds({ kind: "not", rule: { kind: "not", rule } }, cart), holds(rule, cart)));
export const an_empty_all_holds = law((cart: Cart) => eq(holds({ kind: "all", rules: [] }, cart), true));
export const nobody_in_no_groups = law(() => eq(everyone([]), []));
export const no_tags_means_untagged = law((qty: Nat, tag: string) => eq(tagged({ qty, tags: [] }, tag), false));
export const always_is_called_always = law(() => eq(describe({ kind: "always" }), "always"));
export const no_items = law(() => eq(label({ qty: 0, tags: [] }), "0 item(s)"));
export const nothing_is_first_of_nothing = law(() => eq(first<string>([]), undefined));
export const one_item_is_first = law((name: string) => eq(first([name]), name));
