import { eq, law } from "@bend-bridge/ts";
import type { Int, Nat } from "@bend-bridge/ts";
import { balance, flipped, hasDebt, reaches, seats, withHeader } from "./ledger.ts";

export const equal_sides_balance_to_zero = law((x: Int) => eq(balance(x, x), 0));
export const no_debits_keeps_credits = law((x: Int) => eq(balance(x, 0), x));
export const no_entries_no_debt = law(() => eq(hasDebt([]), false));
export const a_negative_entry_is_debt = law((label: string) => eq(hasDebt([{ label, amount: -1 }]), true));
export const seats_never_pass_the_max = law((max: Nat) => eq(seats(max, max), max));
export const nobody_wants_no_seats = law((max: Nat) => eq(seats(0, max), 0));
export const header_comes_first = law((rows: string[]) => eq(withHeader(rows).length, rows.length + 1));
export const nothing_is_reached_in_no_steps = law((target: Nat) => eq(reaches(0, target), false));
export const zero_flips_change_nothing = law((on: boolean) => eq(flipped(0, on), on));
export const two_flips_change_nothing = law((on: boolean) => eq(flipped(2, on), on));
