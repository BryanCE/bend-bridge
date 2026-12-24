import { eq, law } from "@bend-bridge/ts";
import { doubled } from "./b.ts";

export const keeps_zero = law(() => eq(doubled(0), 0));
