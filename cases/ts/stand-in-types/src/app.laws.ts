import { eq, law, type Nat } from "@bend-bridge/ts";
import { grown, report } from "./app.ts";

export const paid_title = law((c: Nat) => eq(report({ status: "paid", cents: c }).title, "paid"));
export const back_sums = law((c: Nat) => eq(report({ status: "refunded", back: c }).sums, [c, 1]));
export const pending_is_open = law(() => eq(report({ status: "pending" }).open, true));
export const paid_leaf = law((c: Nat) => eq(grown({ status: "paid", cents: c }), { kind: "leaf", size: c }));
export const free_leaf = law(() => eq(grown({ status: "free" }), { kind: "leaf", size: 1 }));
