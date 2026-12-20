import { BridgeError } from "@bend-bridge/ts";
import { payment } from "./bend/payment.gen.ts";
import type { PaymentEvent, PaymentState } from "./types.ts";

const events: PaymentEvent[] = [{ type: "pay", amountCents: 1999 }, { type: "refund" }, { type: "pay", amountCents: 5 }];
const state: PaymentState = payment.replay(events, { status: "pending" });
console.log("replay:", JSON.stringify(state));
try {
  payment.replay(JSON.parse('[{"type":"pay","amountCents":-1}]'), { status: "pending" });
} catch (e) {
  console.log("rejected:", e instanceof BridgeError, (e as Error).message);
}
