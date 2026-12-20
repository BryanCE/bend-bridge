// Compile-time assertions: the bound functions take and return the app's
// own types, with no Bend shapes leaking through.
import { payments, type PaymentEvent, type PaymentState } from "./payments.ts";

type Equal<A, B> = (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2 ? true : false;
const assert = <T extends true>() => {};

assert<Equal<Parameters<typeof payments.replay>, [PaymentEvent[], PaymentState]>>();
assert<Equal<ReturnType<typeof payments.replay>, PaymentState>>();
assert<Equal<Parameters<typeof payments.step>, [PaymentState, PaymentEvent]>>();
assert<Equal<Parameters<typeof payments.refundable>, [PaymentState]>>();
assert<Equal<ReturnType<typeof payments.refundable>, number>>();
