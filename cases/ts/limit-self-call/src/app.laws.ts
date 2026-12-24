import { eq, law, type Nat } from "@bend-bridge/ts";
import { last } from "./app.ts";

export const all_off_is_one = law((one: Nat, two: Nat) => eq(last(false, false, false, false, false, false, false, false, false, false, false, one, two, { kind: "end" }), one));
