import { eq, law } from "@bend-bridge/ts";
import { rising } from "./app.ts";

export const nothing_rises = law(() => eq(rising([]), true));
export const two_one_falls = law(() => eq(rising([2, 1]), false));
export const one_two_two_rises = law(() => eq(rising([1, 2, 2]), true));
