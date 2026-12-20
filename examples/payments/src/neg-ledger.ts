// Misuse of the new types must be a tsc error. Each @ts-expect-error fails the build if tsc accepts the line.
import { payment } from "./bend/payment.gen.ts";
import type { Ledger } from "./types.ts";
declare const l: Ledger;
// @ts-expect-error tuple item has the wrong type
payment.apply_adjustment(l, ["alice", "5"]);
// @ts-expect-error tuple too short
payment.apply_adjustment(l, ["alice"]);
// @ts-expect-error balances must be a Record, not a Map
payment.balance_of({ balances: new Map(), limits: new Map() }, "a");
// @ts-expect-error limits must be a Map, not a Record
payment.balance_of({ balances: {}, limits: { bob: 1 } }, "a");
// @ts-expect-error result is a number, not a string
const s: string = payment.balance_of(l, "a");
// @ts-expect-error net takes numbers
payment.net(["1"]);
void s;
