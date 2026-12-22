import { eq, law } from "@bend-bridge/ts";
import type { Nat } from "@bend-bridge/ts";
import { activeNames, byAge, greeting, ids, oldest, pageCount, paginate, parseAge, type User } from "./users.ts";

export const no_size_no_pages = law((total: Nat) => eq(pageCount(total, 0), 0));
export const nothing_fills_no_pages = law((size: Nat) => eq(pageCount(0, size), 0));
export const no_users_no_items = law((page: Nat, start: Nat, end: Nat, size: Nat) => eq(paginate([], page, start, end, size).items, []));
export const two_hundred_is_too_old = law(() => eq(parseAge(200), { ok: false, reason: "too old" }));
export const a_fair_age_parses = law(() => eq(parseAge(30), { ok: true, value: 30 }));
export const nobody_is_oldest_of_nobody = law(() => eq(oldest([]), undefined));
export const sorting_nobody = law(() => eq(byAge([]), []));
export const no_users_no_names = law(() => eq(activeNames([]), []));
export const no_users_no_ids = law(() => eq(ids([]), []));
export const inactive_gets_bye = law((user: User) => eq(greeting({ ...user, active: false }), "Bye"));
