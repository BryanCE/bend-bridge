import { eq, law } from "@bend-bridge/ts";
import { is_paid, paid_plans } from "./a.ts";

export const two_are_paid = law(() => eq(paid_plans(), 2));
export const free_is_not = law(() => eq(is_paid("free"), false));
export const team_is = law(() => eq(is_paid("team"), true));
