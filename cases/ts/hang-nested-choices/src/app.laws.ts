import { eq, law } from "@bend-bridge/ts";
import { added } from "./app.ts";

export const all_paid = law(() => eq(added({ status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }, { status: "paid", cents: 1 }), 22));
