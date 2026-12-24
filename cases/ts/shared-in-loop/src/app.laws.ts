import { eq, law } from "@bend-bridge/ts";
import { rounds } from "./app.ts";

// 5: 10 + 4*5 = 30. 6: 40, then a: 46, then continue. 7: 56 + 4*7 = 84, then break. 8 is never reached.
export const three_rounds = law(() => eq(rounds([5, 6, 7, 8], true, false, true, false, true, false, true), 84));
