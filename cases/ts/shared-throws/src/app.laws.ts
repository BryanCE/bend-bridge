import { eq, law, throws, type Nat } from "@bend-bridge/ts";
import { total } from "./app.ts";

// 1 + 4 + 3 + 8 + 5 + 12 + 7 + 16 = 56
export const all_are_added = law(() =>
  eq(
    total({ status: "paid", cents: 1 }, { status: "refunded", cents: 2 }, { status: "paid", cents: 3 }, { status: "refunded", cents: 4 }, { status: "paid", cents: 5 }, { status: "refunded", cents: 6 }, { status: "paid", cents: 7 }, { status: "refunded", cents: 8 }),
    56,
  ),
);
export const a_pending_last_throws = law((n: Nat) =>
  throws(() => total({ status: "paid", cents: n }, { status: "refunded", cents: n }, { status: "paid", cents: n }, { status: "refunded", cents: n }, { status: "paid", cents: n }, { status: "refunded", cents: n }, { status: "paid", cents: n }, { status: "pending" })),
);
