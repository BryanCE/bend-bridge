import { eq, law } from "@bend-bridge/ts";
import { extra } from "./a.ts";

export const free_has_none = law(() => eq(extra("free"), 0));
export const pro_has_five = law(() => eq(extra("pro"), 5));
