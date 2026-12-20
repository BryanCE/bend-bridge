// A backend handler: JSON body in, proven Bend reducer, JSON out.
// Run: bun example/handler.ts
import { BridgeError } from "../src/bridge.ts";
import { payments, type PaymentEvent, type PaymentState } from "./payments.ts";

type Body = { state: PaymentState; events: PaymentEvent[] };

function handle(raw: string): { code: number; body: unknown } {
  const body = JSON.parse(raw) as Body; // the usual unchecked cast
  try {
    const next = payments.replay(body.events, body.state);
    return { code: 200, body: { state: next, refundable: payments.refundable(next) } };
  } catch (e) {
    if (e instanceof BridgeError) return { code: 400, body: { error: e.message } };
    throw e;
  }
}

const cases: [string, string][] = [
  ["pay 1999", `{"state":{"status":"pending"},"events":[{"type":"pay","amountCents":1999}]}`],
  ["second pay ignored (law)", `{"state":{"status":"pending"},"events":[{"type":"pay","amountCents":1999},{"type":"pay","amountCents":5}]}`],
  ["refund is final (law)", `{"state":{"status":"paid","amountCents":1999},"events":[{"type":"refund"},{"type":"pay","amountCents":7},{"type":"decline"}]}`],
  ["decline after paid", `{"state":{"status":"paid","amountCents":500},"events":[{"type":"decline"}]}`],
  ["empty events", `{"state":{"status":"failed"},"events":[]}`],
  ["typo in event tag", `{"state":{"status":"pending"},"events":[{"type":"refnud"}]}`],
  ["typo in state tag", `{"state":{"status":"Paid","amountCents":1},"events":[]}`],
  ["negative amount", `{"state":{"status":"pending"},"events":[{"type":"pay","amountCents":-5}]}`],
  ["fractional amount", `{"state":{"status":"pending"},"events":[{"type":"pay","amountCents":19.99}]}`],
  ["amount as string", `{"state":{"status":"pending"},"events":[{"type":"pay","amountCents":"1999"}]}`],
  ["missing amount", `{"state":{"status":"paid"},"events":[]}`],
  ["amount past Nat max", `{"state":{"status":"pending"},"events":[{"type":"pay","amountCents":300000000000000}]}`],
  ["events not an array", `{"state":{"status":"pending"},"events":{"type":"pay","amountCents":1}}`],
  ["null state", `{"state":null,"events":[]}`],
  ["bad item deep in list", `{"state":{"status":"pending"},"events":[{"type":"pay","amountCents":1},{"type":"refund"},{"type":"pay"}]}`],
];

for (const [label, raw] of cases) {
  const r = handle(raw);
  console.log(`${label.padEnd(26)} ${r.code}  ${JSON.stringify(r.body)}`);
}

// Round trip: every state and event survives app -> Bend -> app unchanged.
const states: PaymentState[] = [{ status: "pending" }, { status: "paid", amountCents: 1 }, { status: "refunded", amountCents: 2 }, { status: "failed" }];
const events: PaymentEvent[] = [{ type: "pay", amountCents: 3 }, { type: "refund" }, { type: "decline" }];
let checked = 0;
for (const s of states) {
  for (const e of events) {
    const out = payments.step(s, e);
    if (!states.some((x) => x.status === out.status)) throw new Error(`unknown status ${JSON.stringify(out)}`);
    checked++;
  }
  const same = payments.replay([], s);
  if (JSON.stringify(same) !== JSON.stringify(s)) throw new Error(`round trip changed ${JSON.stringify(s)} -> ${JSON.stringify(same)}`);
}
console.log(`round trip + step over all state/event pairs: ${checked} ok`);
