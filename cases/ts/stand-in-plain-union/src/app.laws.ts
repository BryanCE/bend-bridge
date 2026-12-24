import { eq, law, type Nat } from "@bend-bridge/ts";
import { labelled } from "./app.ts";

export const paid_label = law((c: Nat) => eq(labelled({ status: "paid", cents: c }), c));
export const pending_label = law(() => eq(labelled({ status: "pending" }), "none"));
