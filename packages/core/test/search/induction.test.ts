// Laws found by induction, on a number or a list, alone and with another split.
import { expect, test } from "bun:test";
import type { BendLaw, Expr } from "../../src/index.ts";
import { gate, LIMIT, ownOf, PROVEN, search, T, writtenModule } from "./fixtures.ts";

// Recursive defs written by hand, to cover shapes the translated loops don't have. This step looks at the event first, so replay is stuck until the head is split.
const module = writtenModule(`import Base
import ./types.bend as T

def step(event: T.PaymentEvent, state: T.PaymentState) -> T.PaymentState:
  match event:
    case T.Pay{cents}:
      match state:
        case T.Pending{}: T.Paid{cents}
        case T.Paid{n}: T.Paid{n}
        case T.Refunded{n}: T.Refunded{n}
        case T.Failed{}: T.Failed{}
    case T.Refund{}:
      match state:
        case T.Pending{}: T.Pending{}
        case T.Paid{n}: T.Refunded{n}
        case T.Refunded{n}: T.Refunded{n}
        case T.Failed{}: T.Failed{}
    case T.Decline{}:
      match state:
        case T.Pending{}: T.Failed{}
        case T.Paid{n}: T.Paid{n}
        case T.Refunded{n}: T.Refunded{n}
        case T.Failed{}: T.Failed{}

def replay(events: List<&2, T.PaymentEvent>, state: T.PaymentState) -> T.PaymentState:
  match events:
    case Nil{}: state
    case Con{event, rest}: replay(rest, step(event, state))

def is_refunded(state: T.PaymentState) -> Bool:
  match state:
    case T.Pending{}: False{}
    case T.Paid{n}: False{}
    case T.Refunded{n}: True{}
    case T.Failed{}: False{}

def is_eq(a: Nat, b: Nat) -> Bool:
  match a:
    case 0n:
      match b:
        case 0n: True{}
        case 1n+q: False{}
    case 1n+p:
      match b:
        case 0n: False{}
        case 1n+q: is_eq(p, q)

def stops_at_pay(events: List<&2, T.PaymentEvent>) -> Bool:
  match events:
    case Nil{}: True{}
    case Con{event, rest}:
      match event:
        case T.Pay{cents}: True{}
        case T.Refund{}: stops_at_pay(rest)
        case T.Decline{}: stops_at_pay(rest)

def drains(fast: Bool, events: List<&2, T.PaymentEvent>) -> Bool:
  match fast:
    case True{}:
      match events:
        case Nil{}: True{}
        case Con{event, rest}: drains(True{}, rest)
    case False{}:
      match events:
        case Nil{}: True{}
        case Con{event, rest}: drains(False{}, rest)

def no_pay_first(events: List<&2, T.PaymentEvent>) -> Bool:
  match events:
    case Nil{}: True{}
    case Con{event, rest}:
      match event:
        case T.Pay{cents}: False{}
        case T.Refund{}: True{}
        case T.Decline{}: True{}
`);
const x = (name: string): Expr => ({ t: "var", name });
const call = (fn: string, ...args: Expr[]): Expr => ({ t: "call", fn, args });
const state = (ctor: string, ...args: Expr[]): Expr => ({ t: "ctor", ctor: `T.${ctor}`, args });
const yes: Expr = { t: "lit", text: "True{}" };
const events = { name: "events", type: "List<&2, T.PaymentEvent>" };
const n = { name: "n", type: "Nat" };
const fast = { name: "fast", type: "Bool" };
/** The law that replaying any events from `from` ends at `from`. */
const stays = (name: string, params: BendLaw["params"], from: Expr): BendLaw => ({ doc: [], name, params, given: [], lhs: call("P.replay", x("events"), from), rhs: from, type: "T.PaymentState" });
const holds = (name: string, params: BendLaw["params"], lhs: Expr): BendLaw => ({ doc: [], name, params, given: [], lhs, rhs: yes, type: "Bool" });

const refundedStays = stays("refunded_stays", [events, n], state("Refunded", x("n")));
const failedStays = stays("failed_stays", [events], state("Failed"));
const eqSelf = holds("eq_self", [{ name: "a", type: "Nat" }], call("P.is_eq", x("a"), x("a")));
const stops = holds("stops", [events], call("P.stops_at_pay", x("events")));
const drainsFirst = holds("drains_first", [fast, events], call("P.drains", x("fast"), x("events")));
const drainsLast = holds("drains_last", [events, fast], call("P.drains", x("fast"), x("events")));

/** `refundedStays`, with the start state a parameter and "it is refunded" a condition. */
const refundedStart: BendLaw = { ...stays("refunded_start", [events, { name: "s", type: "T.PaymentState" }], x("s")), given: [call("P.is_refunded", x("s"))] };

/** How many proofs the search asks about for each law: `{==}`, the goals of each split, the law on the smaller value in each arm that doesn't compute, and the whole proof. */
const ATTEMPTS: Readonly<Record<string, number>> = { refunded_stays: 9, failed_stays: 8, eq_self: 4, stops: 7, drains_first: 8, drains_last: 8 };
/** The one proof found for `l`. */
const proofOf = async (l: BendLaw): Promise<string> => {
  const { found, open, attempts } = await search([l], LIMIT, module);
  expect(open).toEqual([]);
  const expected = ATTEMPTS[l.name];
  expect(expected).toBeDefined();
  expect<number | undefined>(attempts).toBe(expected);
  return found.map((f) => f.body.join("\n")).join("\n\n");
};
/** An induction on `events` with its head split, each head case with the body given for it. */
const headSplit = (pay: string, refundArm: string, decline: string): string =>
  ["  match events:", "    case Nil{}: {==}", "    case Con{events_head, events_tail}:", "      match events_head:", `        case T.Pay{events_head_amountCents}: ${pay}`, `        case T.Refund{}: ${refundArm}`, `        case T.Decline{}: ${decline}`].join("\n");

test.concurrent("a law over every list of events is found with the head split", async () => {
  const refundedCall = "L.refunded_stays(events_tail, n)";
  expect(await proofOf(refundedStays)).toBe(headSplit(refundedCall, refundedCall, refundedCall));
  const failedCall = "L.failed_stays(events_tail)";
  expect(await proofOf(failedStays)).toBe(headSplit(failedCall, failedCall, failedCall));
}, T);

test.concurrent("a law with a condition on the start state passes its hypothesis on, and refutes the arms it rules out", async () => {
  const { found, open } = await search([refundedStart], 40, module);
  expect(open).toEqual([]);
  const body = found[0]!.body.join("\n");
  expect(body).toContain("L.refunded_start(events_tail, T.Refunded{s_amountCents}, h1)");
  expect(body).toContain("%h1 : {Bool.pick(T.PaymentState, _, P.replay(events, s), s) == s : T.PaymentState}");
}, T);

test.concurrent("a law over every Nat is found", async () => {
  expect(await proofOf(eqSelf)).toBe(["  match a:", "    case Zero{}: {==}", "    case Succ{a_pred}: L.eq_self(a_pred)"].join("\n"));
}, T);

test.concurrent("an arm that only computes doesn't call the law", async () => {
  expect(await proofOf(stops)).toBe(headSplit("{==}", "L.stops(events_tail)", "L.stops(events_tail)"));
}, T);

test.concurrent("how a proof goes names every parameter it splits, in the order the law declares them", async () => {
  const { found } = await search([drainsFirst, drainsLast], LIMIT, module);
  expect(found.map((f) => f.how)).toEqual([{ method: "induction", on: ["fast", "events"], uses: [] }, { method: "induction", on: ["events", "fast"], uses: [] }]);
}, T);

test.concurrent("another parameter is split too, wherever it is declared", async () => {
  expect(await proofOf(drainsFirst)).toContain("case Con{events_head, events_tail}: L.drains_first(False{}, events_tail)");
  expect(await proofOf(drainsLast)).toContain("case False{}: L.drains_last(events_tail, False{})");
}, T);

test.concurrent.each([
  [holds("only_zero", [{ name: "a", type: "Nat" }], call("P.is_eq", x("a"), { t: "lit", text: "0n" })), "a", "1n+a_pred"],
  [holds("never_pays_first", [events], call("P.no_pay_first", x("events"))), "events", "T.Pay{events_head_amountCents} <> events_tail"],
  [{ ...holds("nothing_drains", [events], call("P.drains", yes, x("events"))), rhs: { t: "lit", text: "False{}" } } satisfies BendLaw, "events", "[]"],
])("a false law is refuted by an arm of an induction, with the value as Bend prints it: %#", async (l, param, value) => {
  const { found, refuted, open } = await search([l], LIMIT, module);
  expect(found).toEqual([]);
  expect(open).toEqual([]);
  expect(refuted.map((r) => [r.law, r.when])).toEqual([[l, [{ param, value }]]]);
}, T);

test.concurrent("a false law stays open when a call is left in every case", async () => {
  const l = stays("ends_paid", [events, n], state("Paid", x("n")));
  const { found, refuted, open } = await search([l], LIMIT, module);
  expect(ownOf(found)).toEqual([]);
  expect(refuted).toEqual([]);
  expect(open.map((o) => o.law)).toEqual([l]);
}, T);

test.concurrent("the proofs check in the files the gate reads, also with --verdict", async () => {
  const laws = [refundedStays, failedStays, eqSelf, stops, drainsFirst, drainsLast, refundedStart];
  const { found } = await search(laws, 40, module);
  expect(await gate(laws, found, module)).toBe(PROVEN);
}, T);
