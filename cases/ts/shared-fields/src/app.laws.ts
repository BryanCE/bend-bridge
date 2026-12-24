import { eq, law } from "@bend-bridge/ts";
import { total } from "./app.ts";

// 11 + 2*2 + 13*3 + 4 + 15*2 + 6*3 + 17 + 8*2 = 139
export const every_field_is_its_own = law(() =>
  eq(
    total(
      { status: "paid", cents: 11, fee: 1 },
      { status: "refunded", fee: 2, cents: 12 },
      { status: "paid", cents: 13, fee: 3 },
      { status: "refunded", fee: 4, cents: 14 },
      { status: "paid", cents: 15, fee: 5 },
      { status: "refunded", fee: 6, cents: 16 },
      { status: "paid", cents: 17, fee: 7 },
      { status: "refunded", fee: 8, cents: 18 },
    ),
    139,
  ),
);
