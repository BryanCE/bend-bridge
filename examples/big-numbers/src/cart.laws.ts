import { eq, law, type Nat } from "@bend-bridge/ts";
import { lineTotal, small, subtotal, type Line } from "./cart.ts";

export const order_of_the_two = law((a: Nat, b: Nat) => eq(lineTotal({ price: a, qty: b }), lineTotal({ price: b, qty: a })));
export const nothing_costs_nothing = law((a: Nat) => eq(lineTotal({ price: a, qty: 0 }), 0));
export const small_by_nothing = law((a: Nat) => eq(small(a, 0), 0));
export const one_more_line = law((line: Line) => eq(subtotal([line]), lineTotal(line)));
