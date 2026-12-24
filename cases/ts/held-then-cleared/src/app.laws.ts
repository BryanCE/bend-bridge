import { eq, law, type Nat } from "@bend-bridge/ts";
import { joined } from "./app.ts";

export const nothing_second_is_the_first = law((a: Nat) => eq(joined(a, undefined), a));
export const four_and_five = law(() => eq(joined(4, 5), 9));
