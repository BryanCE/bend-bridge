import { eq, law } from "@bend-bridge/ts";
import { total } from "./app.ts";

// First 1+1+3+1+5+1+7 = 19, then three times 10, then 5 and 7: 61.
export const some_are_absent = law(() => eq(total(1, undefined, 3, undefined, 5, undefined, 7), 61));
