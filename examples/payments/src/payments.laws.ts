// Laws about the app's payment logic, written in TypeScript against the real `step`.
// `bend-ts build` runs each as a property test against src/payments.ts, translates it to a Bend law
// about the translated `step`, and finds its proof. The build fails when `step` breaks one.
import { eq, law, type Nat } from "@bend-bridge/ts";
import { step } from "./payments.ts";

/** A second pay never overwrites the first amount. */
export const first_pay_wins = law((a: Nat, b: Nat) =>
  eq(step(step({ status: "pending" }, { type: "pay", amountCents: a }), { type: "pay", amountCents: b }), { status: "paid", amountCents: a }),
);

/** A refund of a paid payment refunds exactly what was paid. */
export const refund_returns_the_amount = law((a: Nat) =>
  eq(step({ status: "paid", amountCents: a }, { type: "refund" }), { status: "refunded", amountCents: a }),
);
