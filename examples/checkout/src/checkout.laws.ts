import { eq, law } from "@bend-bridge/ts";
import type { Nat } from "@bend-bridge/ts";
import { isEmpty, isPaid, merged, reserve, seatsOf, seatsOr, split, summary, type Line, type Plan } from "./checkout.ts";

export const free_has_one_seat = law(() => eq(seatsOf("free"), 1));
export const free_is_not_paid = law(() => eq(isPaid("free"), false));
export const reserving_nothing_fails = law((plan: Plan) => eq(reserve(plan, 0).ok, false));
export const a_failed_reserve_gives_the_fallback = law((plan: Plan, fallback: Nat) => eq(seatsOr(reserve(plan, 0), fallback), fallback));
export const no_lines_is_empty = law(() => eq(isEmpty([]), true));
export const merging_nothing_changes_nothing = law((lines: Line[]) => eq(merged(lines, []), lines));
export const no_lines_no_summary = law(() => eq(summary([]), ""));
export const nothing_splits_to_nothing = law(() => eq(split([]), [[], []]));
