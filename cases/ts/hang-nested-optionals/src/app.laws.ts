import { eq, law } from "@bend-bridge/ts";
import { added } from "./app.ts";

export const all_there = law(() => eq(added(1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1), 26));
