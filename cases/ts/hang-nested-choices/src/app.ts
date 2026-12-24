import type { Nat } from "@bend-bridge/ts";

export type Pay = { status: "paid"; cents: Nat } | { status: "free" };

/** @bend-ts */
export function added(p0: Pay, p1: Pay, p2: Pay, p3: Pay, p4: Pay, p5: Pay, p6: Pay, p7: Pay, p8: Pay, p9: Pay, p10: Pay, p11: Pay, p12: Pay, p13: Pay, p14: Pay, p15: Pay, p16: Pay, p17: Pay, p18: Pay, p19: Pay, p20: Pay, p21: Pay): Nat {
  return p0.status === "paid"
    ? (p1.status === "paid"
    ? (p2.status === "paid"
    ? (p3.status === "paid"
    ? (p4.status === "paid"
    ? (p5.status === "paid"
    ? (p6.status === "paid"
    ? (p7.status === "paid"
    ? (p8.status === "paid"
    ? (p9.status === "paid"
    ? (p10.status === "paid"
    ? (p11.status === "paid"
    ? (p12.status === "paid"
    ? (p13.status === "paid"
    ? (p14.status === "paid"
    ? (p15.status === "paid"
    ? (p16.status === "paid"
    ? (p17.status === "paid"
    ? (p18.status === "paid"
    ? (p19.status === "paid"
    ? (p20.status === "paid"
    ? (p21.status === "paid"
    ? (p21.cents + p20.cents + p19.cents + p18.cents + p17.cents + p16.cents + p15.cents + p14.cents + p13.cents + p12.cents + p11.cents + p10.cents + p9.cents + p8.cents + p7.cents + p6.cents + p5.cents + p4.cents + p3.cents + p2.cents + p1.cents + p0.cents)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0)
    : 0;
}
