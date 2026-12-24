import { eq, law, type Nat } from "@bend-bridge/ts";
import { waits } from "./app.ts";

export const never_waits = law((n: Nat) => eq(waits({ state: { kind: "open" }, size: 1 }, { state: { kind: "held", by: 5 }, size: 1 }, n), 0));
