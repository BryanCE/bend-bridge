// The proof search: which candidates it tries and in what order, and that the real Bend accepts
// what it finds, alone and through the three files the gate checks.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  declsByName,
  emitAttempt,
  emitBend,
  emitFoundProofs,
  emitLawStatements,
  emitProofsEntry,
  emitTranslatedModule,
  findProofs,
  lowerFunctions,
  lowerLaws,
  nodeBend,
  nodeFiles,
  proveLaws,
  type BendLaw,
  type Expr,
  type HostFn,
  type HostLaw,
  type K,
  type Stmt,
  type TypeSet,
  type Value,
} from "../src/index.ts";

const T = { timeout: 120_000 };
const LIMIT = 20;
const NAT: K = { k: "num", bend: "Nat" };
const BOOL: K = { k: "bool" };
const ref = (name: string): K => ({ k: "ref", name });
const STATE = ref("PaymentState");
const EVENT = ref("PaymentEvent");
const cents = [{ ts: "amountCents", bend: "amountCents", type: NAT }];
const types: TypeSet = {
  decls: [
    { kind: "union", name: "PaymentState", bendName: "PaymentState", tsExpr: "App.PaymentState", tagKey: "status", cases: [{ tag: "pending", ctor: "Pending", fields: [] }, { tag: "paid", ctor: "Paid", fields: cents }, { tag: "refunded", ctor: "Refunded", fields: cents }, { tag: "failed", ctor: "Failed", fields: [] }] },
    { kind: "union", name: "PaymentEvent", bendName: "PaymentEvent", tsExpr: "App.PaymentEvent", tagKey: "type", cases: [{ tag: "pay", ctor: "Pay", fields: cents }, { tag: "refund", ctor: "Refund", fields: [] }, { tag: "decline", ctor: "Decline", fields: [] }] },
    { kind: "record", name: "Line", bendName: "Line", tsExpr: "App.Line", ctor: "Line", fields: [{ ts: "gift", bend: "gift", type: BOOL }, { ts: "qty", bend: "qty", type: NAT }] },
    { kind: "tuple", name: "Span", bendName: "Span", tsExpr: "App.Span", ctor: "Span", items: [NAT, BOOL] },
    { kind: "enum", name: "Nine", bendName: "Nine", tsExpr: "App.Nine", values: Array.from({ length: 9 }, (_, i) => ({ value: `n${i}`, ctor: `N${i}` })) },
  ],
  problems: [], renames: [], maps: [], inline: [], aliases: [],
};
const decls = declsByName(types);
const at = "payments.ts";
const v = (name: string): Value => ({ v: "var", name, at });
const field = (of: string, name: string): Value => ({ v: "field", of, field: name, at });
const make = (type: K, tag: string, fields: Record<string, Value> = {}): Value => ({ v: "make", type, tag, fields: new Map(Object.entries(fields)), at });
const ret = (value: Value): Stmt => ({ s: "return", value, at });
const on = (name: string, arms: Record<string, Stmt[]>): Stmt => ({ s: "branch", on: name, at, otherwise: [], arms: Object.entries(arms).map(([tag, body]) => ({ tags: [tag], body })) });
const pending = make(STATE, "pending");
const refund = make(EVENT, "refund");
const paid = (amountCents: Value) => make(STATE, "paid", { amountCents });
const refunded = (amountCents: Value) => make(STATE, "refunded", { amountCents });
const pay = (amountCents: Value) => make(EVENT, "pay", { amountCents });

// examples/payments/src/payments.ts's step; what no arm returns keeps the state.
const step: HostFn = {
  id: "payments.ts#step", name: "step", doc: [], at, params: [{ name: "state", k: STATE }, { name: "event", k: EVENT }], ret: STATE,
  body: [
    on("state", {
      pending: [on("event", { pay: [ret(paid(field("event", "amountCents")))], decline: [ret(make(STATE, "failed"))] })],
      paid: [on("event", { refund: [ret(refunded(field("state", "amountCents")))] })],
    }),
    ret(v("state")),
  ],
};
const names = (id: string) => (id === step.id ? "step" : undefined);
const after = (state: Value, event: Value): Value => ({ v: "call", fn: step.id, args: [state, event], at });

/** The Bend law `lhs == rhs`, for every value of `params`. */
const law = (name: string, params: Record<string, K>, lhs: Value, rhs: Value, k: K = STATE): BendLaw => {
  const host: HostLaw = { name, doc: [], at, k, params: Object.entries(params).map(([n, p]) => ({ name: n, k: p })), lhs, rhs };
  const lowered = lowerLaws([host], new Map([[step.id, { params: [STATE, EVENT], ret: STATE }]]), decls, names);
  expect(lowered.problems).toEqual([]);
  return lowered.laws[0]!;
};

const firstPayWins = law("first_pay_wins", { a: NAT, b: NAT }, after(after(pending, pay(v("a"))), pay(v("b"))), paid(v("a")));
const refundReturns = law("refund_returns_the_amount", { a: NAT }, after(paid(v("a")), refund), refunded(v("a")));

/** Every candidate the search tries for `l`, when Bend accepts none. */
const tried = (l: BendLaw, limit = LIMIT): string[] => {
  const bodies: string[] = [];
  findProofs([l], decls, (_, body) => { bodies.push(body.join("\n")); return "no"; }, limit);
  return bodies;
};

describe("the candidates", () => {
  const same = (params: Record<string, K>) => law("same", params, pending, pending);

  test("computation, then each parameter that can be split, then each pair, then induction, alone and with each other split, in parameter order", () => {
    const l = same({ n: NAT, b: BOOL, s: STATE, e: EVENT });
    const splits = tried(l).map((body) => [...new Set([...body.matchAll(/match (\w+):/g)].map((m) => m[1]))].join(" "));
    expect(splits).toEqual(["", "b", "s", "e", "b s", "b e", "s e", "n", "n b", "n s", "n e"]);
    expect(tried(l)).toEqual(tried(l));
    expect(tried(l)[1]).toBe(["  match b:", "    case True{}: {==}", "    case False{}: {==}"].join("\n"));
  });

  test("a field's name never clashes with a parameter or a field bound outside it", () => {
    expect(tried(same({ s: STATE, s_amountCents: NAT }))[1]).toContain("case T.Paid{s_amountCents2}: {==}");
    expect(tried(same({ p: ref("Span"), l: ref("Line") }))[3]).toBe(["  match p:", "    case T.Span{p_v0, p_v1}:", "      match l:", "        case T.Line{l_gift, l_qty}: {==}"].join("\n"));
  });

  test("a split of more than 64 arms is skipped", () => {
    expect(tried(same({ x: ref("Nine"), y: ref("Nine"), b: BOOL })).map((body) => body.split("{==}").length - 1)).toEqual([1, 9, 9, 2, 18, 18]);
  });

  test("the search stops at the limit, for each law on its own", () => {
    expect(tried(same({ s: STATE, e: EVENT }), 2)).toHaveLength(2);
    let calls = 0;
    const { found, open } = findProofs([firstPayWins, refundReturns], decls, () => `no ${++calls}`, 1);
    expect(found).toEqual([]);
    expect(open).toEqual([{ law: firstPayWins, output: "no 1" }, { law: refundReturns, output: "no 2" }]);
  });
});

describe("with the bend binary", () => {
  const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
  const files = nodeFiles(process.platform);
  const o = { types: "./types.bend", int: undefined };
  const lowered = lowerFunctions([step], decls, names);

  /** A temp folder holding the types and the translated module, and a writer into it. */
  const workspace = (module = emitTranslatedModule(lowered.defs, "payments.ts", o)) => {
    const dir = mkdtempSync(join(tmpdir(), "bend-bridge-find-"));
    const write = (name: string, text: string): string => {
      const path = join(dir, name);
      writeFileSync(path, text);
      return path;
    };
    write("types.bend", emitBend(types, "types.ts"));
    write("payments-ts.bend", module);
    return write;
  };

  /** Search for proofs of `laws` with the real Bend, counting the attempts. */
  const search = (laws: readonly BendLaw[], limit = LIMIT, module?: string) => {
    const write = workspace(module);
    let attempts = 0;
    const accepts = (l: BendLaw, body: readonly string[]): string | undefined => {
      attempts++;
      const r = proveLaws(files, bend, write("attempt.bend", emitAttempt(l, body, "./payments-ts.bend", o)));
      return r.ok ? undefined : r.output;
    };
    return { ...findProofs(laws, decls, accepts, limit), attempts };
  };

  test("the payment laws are found by computation, in one attempt each", () => {
    expect(lowered.problems).toEqual([]);
    for (const l of [firstPayWins, refundReturns]) expect(search([l])).toEqual({ found: [{ law: l, body: ["  {==}"] }], open: [], attempts: 1 });
  }, T);

  test("a law over every event is found by one split, when computation is stuck on the event", () => {
    // step matches the state first and never looks at the event of a refunded payment, so this one only computes.
    const final = law("refunded_is_final", { n: NAT, e: EVENT }, after(refunded(v("n")), v("e")), refunded(v("n")));
    expect(search([final])).toEqual({ found: [{ law: final, body: ["  {==}"] }], open: [], attempts: 1 });

    const refundable = law("paid_stays_refundable", { n: NAT, e: EVENT }, after(after(paid(v("n")), v("e")), refund), refunded(v("n")));
    const body = ["  match e:", "    case T.Pay{e_amountCents}: {==}", "    case T.Refund{}: {==}", "    case T.Decline{}: {==}"];
    expect(search([refundable])).toEqual({ found: [{ law: refundable, body }], open: [], attempts: 2 });
  }, T);

  test("a law over every state and event is found by a split on both", () => {
    const once = after(v("s"), v("e"));
    const r = search([law("twice_is_once", { s: STATE, e: EVENT }, after(once, v("e")), once)]);
    expect(r.open).toEqual([]);
    expect(r.found[0]!.body.filter((line) => line.includes("match"))).toEqual(["  match s:", ...Array.from({ length: 4 }, () => "      match e:")]);
  }, T);

  test("booleans, records and tuples split the way Bend names them", () => {
    const l = law("same", { b: BOOL, l: ref("Line"), p: ref("Span") }, pending, pending);
    const write = workspace();
    for (const body of tried(l)) {
      const r = proveLaws(files, bend, write("attempt.bend", emitAttempt(l, body.split("\n"), "./payments-ts.bend", o)));
      expect(r.ok ? "" : `${body}\n${r.output}`).toBe("");
    }
  }, T);

  test("a false law stays open, with Bend's output", () => {
    const l = law("last_pay_wins", { a: NAT, b: NAT }, after(paid(v("a")), pay(v("b"))), paid(v("b")));
    const r = search([l], 3);
    expect(r.found).toEqual([]);
    expect(r.open.map((x) => x.law)).toEqual([l]);
    expect(r.open[0]!.output).toContain("expected");
    expect(r.open[0]!.output).toContain("observed");
    expect(r.attempts).toBeLessThanOrEqual(3);
  }, T);

  test("the statements, the found proofs and the entry check together, also with --verdict", () => {
    const laws = [firstPayWins, refundReturns];
    const { found } = search(laws);
    const write = workspace();
    write("payments-laws.bend", emitLawStatements(laws, "payments.laws.ts", "./payments-ts.bend", o));
    const entry = write("payments-entry.bend", emitProofsEntry("./payments-found.bend", undefined));
    const check = (proofs: typeof found) => {
      write("payments-found.bend", emitFoundProofs(proofs, "./payments-laws.bend", "./payments-ts.bend", o));
      return proveLaws(files, bend, entry, { verdict: true });
    };
    const all = check(found);
    expect(all.ok ? all.status : all.output).toBe("ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");

    // A law with no proof fails the entry, until the developer's own file proves it.
    expect(check(found.slice(1)).ok).toBe(false);
    write("payments-proofs.bend", emitFoundProofs(found.slice(0, 1), "./payments-laws.bend", "./payments-ts.bend", o));
    write("payments-entry.bend", emitProofsEntry("./payments-found.bend", "./payments-proofs.bend"));
    const split = proveLaws(files, bend, entry, { verdict: true });
    expect(split.ok ? "" : split.output).toBe("");
  }, T);

  describe("by induction", () => {
    // Recursive defs, which no translated function is yet. This step looks at the event first, so replay is stuck until the head is split.
    const module = `import Base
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
`;
    const x = (name: string): Expr => ({ t: "var", name });
    const call = (fn: string, ...args: Expr[]): Expr => ({ t: "call", fn, args });
    const state = (ctor: string, ...args: Expr[]): Expr => ({ t: "ctor", ctor: `T.${ctor}`, args });
    const yes: Expr = { t: "lit", text: "True{}" };
    const events = { name: "events", type: "List<&2, T.PaymentEvent>" };
    const n = { name: "n", type: "Nat" };
    const fast = { name: "fast", type: "Bool" };
    /** The law that replaying any events from `from` ends at `from`. */
    const stays = (name: string, params: BendLaw["params"], from: Expr): BendLaw => ({ doc: [], name, params, lhs: call("P.replay", x("events"), from), rhs: from, type: "T.PaymentState" });
    const holds = (name: string, params: BendLaw["params"], lhs: Expr): BendLaw => ({ doc: [], name, params, lhs, rhs: yes, type: "Bool" });

    const refundedStays = stays("refunded_stays", [events, n], state("Refunded", x("n")));
    const failedStays = stays("failed_stays", [events], state("Failed"));
    const eqSelf = holds("eq_self", [{ name: "a", type: "Nat" }], call("P.is_eq", x("a"), x("a")));
    const stops = holds("stops", [events], call("P.stops_at_pay", x("events")));
    const drainsFirst = holds("drains_first", [fast, events], call("P.drains", x("fast"), x("events")));
    const drainsLast = holds("drains_last", [events, fast], call("P.drains", x("fast"), x("events")));

    /** The one proof found for `l`. */
    const proofOf = (l: BendLaw): string => {
      const { found, open } = search([l], LIMIT, module);
      expect(open).toEqual([]);
      return found.map((f) => f.body.join("\n")).join("\n\n");
    };
    /** An induction on `events` with its head split, each head case with the body given for it. */
    const headSplit = (pay: string, refundArm: string, decline: string): string =>
      ["  match events:", "    case Nil{}: {==}", "    case Con{events_head, events_tail}:", "      match events_head:", `        case T.Pay{events_head_amountCents}: ${pay}`, `        case T.Refund{}: ${refundArm}`, `        case T.Decline{}: ${decline}`].join("\n");

    test("a law over every list of events is found with the head split", () => {
      const refundedCall = "L.refunded_stays(events_tail, n)";
      expect(proofOf(refundedStays)).toBe(headSplit(refundedCall, refundedCall, refundedCall));
      const failedCall = "L.failed_stays(events_tail)";
      expect(proofOf(failedStays)).toBe(headSplit(failedCall, failedCall, failedCall));
    }, T);

    test("a law over every Nat is found", () => {
      expect(proofOf(eqSelf)).toBe(["  match a:", "    case Zero{}: {==}", "    case Succ{a_pred}: L.eq_self(a_pred)"].join("\n"));
    }, T);

    test("an arm that only computes doesn't call the law", () => {
      expect(proofOf(stops)).toBe(headSplit("{==}", "L.stops(events_tail)", "L.stops(events_tail)"));
    }, T);

    test("another parameter is split too, wherever it is declared", () => {
      expect(proofOf(drainsFirst)).toContain("case Con{events_head, events_tail}: L.drains_first(False{}, events_tail)");
      expect(proofOf(drainsLast)).toContain("case False{}: L.drains_last(events_tail, False{})");
    }, T);

    test("a false law stays open", () => {
      const l = stays("ends_paid", [events, n], state("Paid", x("n")));
      const { found, open } = search([l], LIMIT, module);
      expect(found).toEqual([]);
      expect(open.map((o) => o.law)).toEqual([l]);
    }, T);

    test("the proofs check in the files the gate reads, also with --verdict", () => {
      const laws = [refundedStays, failedStays, eqSelf, stops, drainsFirst, drainsLast];
      const { found } = search(laws, LIMIT, module);
      const write = workspace(module);
      write("payments-laws.bend", emitLawStatements(laws, "payments.laws.ts", "./payments-ts.bend", o));
      write("payments-found.bend", emitFoundProofs(found, "./payments-laws.bend", "./payments-ts.bend", o));
      const r = proveLaws(files, bend, write("payments-entry.bend", emitProofsEntry("./payments-found.bend", undefined)), { verdict: true });
      expect(r.ok ? r.status : r.output).toBe("ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)");
    }, T);
  });
});
