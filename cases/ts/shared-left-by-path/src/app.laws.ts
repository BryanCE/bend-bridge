import { eq, law } from "@bend-bridge/ts";
import { total } from "./app.ts";

// 1 + 2 + 1 + 2 + 1 + 2 + 1 = 10, then 4 times 10, then 100 for a and 100 for cur.
export const cur_is_a = law(() => eq(total({ status: "refunded", back: 100 }, true, false, true, false, true, false, true), 250));
// 1 + 2 + 1 + 2 + 1 + 2 = 9, then 3 times 10, then 100 for a; cur is free.
export const cur_is_free = law(() => eq(total({ status: "paid", cents: 100 }, true, false, true, false, true, false, false), 139));
export const free_first = law((b: boolean) => eq(total({ status: "free" }, b, b, b, b, b, b, b), 1000));
