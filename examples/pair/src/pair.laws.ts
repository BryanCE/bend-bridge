import { eq, law } from "@bend-bridge/ts";
import { swap, type Pair } from "./pair.ts";

export const swapping_twice_changes_nothing = law((pair: Pair) => eq(swap(swap(pair)), pair));
