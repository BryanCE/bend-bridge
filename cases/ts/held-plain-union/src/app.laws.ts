import { eq, law, type Nat } from "@bend-bridge/ts";
import { picked } from "./app.ts";

export const the_second_text_wins = law((a: string, b: string, n: Nat) => eq(picked(a, b, n), b));
