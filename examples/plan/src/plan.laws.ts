import { eq, law } from "@bend-bridge/ts";
import type { Nat } from "@bend-bridge/ts";
import { grade, isPro, Level, moveTo, rename, sameCity, seatsFor, type User } from "./plan.ts";

export const moving_keeps_the_name = law((user: User, city: string) => eq(moveTo(user, city).name, user.name));
export const moving_sets_the_city = law((user: User, city: string) => eq(moveTo(user, city).address.city, city));
export const moving_twice_is_the_last_move = law((user: User, a: string, b: string) => eq(moveTo(moveTo(user, a), b), moveTo(user, b)));
export const no_logins_is_bronze = law(() => eq(grade(0), "bronze"));
export const free_gets_one_seat = law((extra: Nat) => eq(seatsFor(Level.Free, extra), 1));
export const a_user_shares_a_city_with_themself = law((user: User) => eq(sameCity(user, user), true));
export const renaming_keeps_the_level = law((user: User, name: string) => eq(isPro(rename(user, name)), isPro(user)));
