import { eq, law, throws, type Nat } from "@bend-bridge/ts";
import { apart, both, down, either, guarded, need, total, type Pay } from "./loops.ts";

export const down_at_stop = law((n: Nat) => throws(() => down(n, n)));
export const down_zero = law((n: Nat) => eq(down(0, n + 1), 0));
export const need_some = law((n: Nat) => eq(need(n), n));
export const both_swap = law((a: Nat | null, b: Nat | null) => eq(both(a, b), both(b, a)));
export const both_missing = law((b: Nat | null) => throws(() => both(null, b)));
export const total_one = law((cents: Nat) => eq(total([{ kind: "cash", cents }]), cents));
export const bad_card = law((cents: Nat, rest: Pay[]) => throws(() => total([{ kind: "card", cents, last4: "" }, ...rest])));
export const either_zero = law((a: Nat | null) => eq(either(a, true), 0));
export const either_need = law((a: Nat | null) => eq(either(a, false), need(a)));
export const guarded_three = law((_n: Nat) => eq(guarded(3), 3));
export const apart_none = law((a: Nat) => eq(apart(a, a), 0));
