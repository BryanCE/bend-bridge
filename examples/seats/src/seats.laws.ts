import { eq, law } from "@bend-bridge/ts";
import type { Nat } from "@bend-bridge/ts";
import { apply, canAdd, clamp, free, higher, limit, rank, type Account, type Plan } from "./seats.ts";

export const clamp_stays_under_high = law((value: Nat, high: Nat) => eq(clamp(value, 0, high) <= high, true));
export const clamp_is_idempotent = law((value: Nat, high: Nat) => eq(clamp(clamp(value, 0, high), 0, high), clamp(value, 0, high)));
export const free_never_passes_seats = law((account: Account) => eq(free(account) <= account.seats, true));
export const nothing_can_always_be_added = law((account: Account) => eq(canAdd(account, 0), true));
export const higher_is_symmetric = law((a: Plan, b: Plan) => eq(rank(higher(a, b)), rank(higher(b, a))));
export const higher_of_itself = law((a: Plan) => eq(higher(a, a), a));
export const higher_is_at_least_each = law((a: Plan, b: Plan) => eq(rank(higher(a, b)) >= rank(a), true));
export const upgrading_never_lowers_the_plan = law((account: Account, to: Plan) => eq(rank(apply(account, { kind: "upgrade", to }).plan) >= rank(account.plan), true));
export const upgrading_never_loses_seats = law((account: Account, to: Plan) => eq(apply(account, { kind: "upgrade", to }).seats >= account.seats, true));
export const upgrading_gives_the_plans_seats = law((account: Account, to: Plan) => eq(apply(account, { kind: "upgrade", to }).seats >= limit(to), true));
export const releasing_everything_frees_all = law((account: Account) => eq(apply(account, { kind: "release", count: account.used }).used, 0));
export const releasing_never_uses_more = law((account: Account, count: Nat) => eq(apply(account, { kind: "release", count }).used <= account.used, true));
export const adding_never_passes_seats = law((account: Account, count: Nat) => eq(account.used <= account.seats ? apply(account, { kind: "addSeats", count }).used <= account.seats : true, true));
