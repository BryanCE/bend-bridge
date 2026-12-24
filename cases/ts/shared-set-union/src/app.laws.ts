import { eq, law } from "@bend-bridge/ts";
import { total } from "./app.ts";

// b, c, e and g add 1 + 2 + 4 + 16 = 23; g is refunded, so cur ends as next, which adds 100.
export const next_is_the_last = law(() =>
  eq(
    total({ status: "free" }, { status: "paid", cents: 1 }, { status: "refunded", cents: 2 }, { status: "free" }, { status: "paid", cents: 4 }, { status: "free" }, { status: "refunded", cents: 16 }, { status: "paid", cents: 100 }),
    123,
  ),
);
// e is the last that isn't free, so cur ends as e.
export const e_is_the_last = law(() =>
  eq(
    total({ status: "free" }, { status: "paid", cents: 1 }, { status: "refunded", cents: 2 }, { status: "free" }, { status: "paid", cents: 4 }, { status: "free" }, { status: "free" }, { status: "paid", cents: 100 }),
    11,
  ),
);
