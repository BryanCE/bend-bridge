// The app's payment logic, written as ordinary TypeScript.
// `@bend-ts` marks a function bend-ts must prove: the build translates it to Bend, proves the
// laws in payments.laws.ts against it, and the app calls the proven version (src/proven/payments.ts).
import type { PaymentEvent, PaymentState } from "./types.ts";

/**
 * What one event does to a payment. A second pay is ignored; refunded and failed are final.
 * @bend-ts
 */
export function step(state: PaymentState, event: PaymentEvent): PaymentState {
  switch (state.status) {
    case "pending":
      switch (event.type) {
        case "pay":
          return { status: "paid", amountCents: event.amountCents };
        case "refund":
          return state;
        case "decline":
          return { status: "failed" };
      }
    case "paid":
      if (event.type === "refund") return { status: "refunded", amountCents: state.amountCents };
      return state;
    case "refunded":
    case "failed":
      return state;
  }
}
