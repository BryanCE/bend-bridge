import { eq, law, type Nat } from "@bend-bridge/ts";
import { doubled } from "./app.ts";

export const one_more_doubles = law((n: Nat) => eq(doubled(n + 1), doubled(n) + doubled(n)));
