import { eq, law } from "@bend-bridge/ts";
import { same } from "./a.ts";

export const keeps_zero = law(() => eq(same(0), 0));
