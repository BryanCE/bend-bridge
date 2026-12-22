import { eq, law } from "@bend-bridge/ts";
import type { Nat } from "@bend-bridge/ts";
import { badge, both, greeting, hasLabel, isSquare, mirror, type Flag, type Tree } from "./shapes.ts";

export const mirroring_twice_changes_nothing = law((tree: Tree) => eq(mirror(mirror(tree)), tree));
export const mirroring_keeps_labels = law((tree: Tree, label: string) => eq(hasLabel(mirror(tree), label), hasLabel(tree, label)));
export const a_leaf_has_no_labels = law((label: string) => eq(hasLabel({ kind: "leaf" }, label), false));
export const a_circle_is_not_square = law((radius: Nat) => eq(isSquare({ kind: "circle", radius }), false));
export const an_even_rect_is_square = law((side: Nat) => eq(isSquare({ kind: "rect", width: side, height: side }), true));
export const informal_says_hi = law((name: string) => eq(greeting(name, false), `Hi ${name}`));
export const closed_is_closed = law((count: Nat) => eq(badge("closed", count), "closed"));
export const a_flag_with_itself = law((a: Flag) => eq(both(a, a), a.ok));
