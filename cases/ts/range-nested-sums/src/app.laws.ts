import { eq, law, type Nat } from "@bend-bridge/ts";
import { products } from "./app.ts";

export const no_rows_is_zero = law((ys: Nat[]) => eq(products([], ys), 0));
export const two_by_two = law(() => eq(products([1, 2], [3, 4]), 21));
