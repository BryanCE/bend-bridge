import { eq, law, type Nat } from "@bend-bridge/ts";
import { after } from "./app.ts";

export const no_items_and_nothing_off = law((a: Nat) => eq(after(a, 0, []), a));
