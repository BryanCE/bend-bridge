// The proof search: which candidates it tries and in what order, and that the real Bend accepts
// what it finds, alone and through the three files the gate checks.
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { lemmasOf } from "../src/bend-read.ts";
import { printExpr } from "../src/bend-term.ts";
import type { How } from "../src/find-proof.ts";
import type { OpName } from "../src/ops.ts";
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
  readFoundProofs,
  type BendLaw,
  type Expr,
  type FoundProof,
  type HostFn,
  type HostLaw,
  type K,
  type Stmt,
  type TypeSet,
  type Value,
} from "../src/index.ts";

const T = { timeout: 120_000 };
const LIMIT = 20;
const NAT_BEND_PATH = fileURLToPath(new URL("../bend/nat.bend", import.meta.url));
const natLemmas = lemmasOf(readFileSync(NAT_BEND_PATH, "utf8"), "N");
/** No proofs from an earlier search. */
const NO_EARLIER: ReadonlyMap<string, FoundProof> = new Map();
const NAT: K = { k: "num", bend: "Nat" };
const BOOL: K = { k: "bool" };
const STRING: K = { k: "string" };
const ref = (name: string): K => ({ k: "ref", name });
const STATE = ref("PaymentState");
const EVENT = ref("PaymentEvent");
const EVENTS: K = { k: "array", item: EVENT };
const COUNT = ref("Count");
const ITEM = ref("Item");
const COUPON = ref("Coupon");
const PLAN = ref("Plan");
const ACCOUNT = ref("Account");
const ACTION = ref("Action");
const FLAGS = ref("Flags");
const cents = [{ ts: "amountCents", bend: "amountCents", type: NAT }];
const types: TypeSet = {
  decls: [
    { kind: "union", name: "PaymentState", bendName: "PaymentState", tsExpr: "App.PaymentState", tagKey: "status", cases: [{ tag: "pending", ctor: "Pending", fields: [] }, { tag: "paid", ctor: "Paid", fields: cents }, { tag: "refunded", ctor: "Refunded", fields: cents }, { tag: "failed", ctor: "Failed", fields: [] }] },
    { kind: "union", name: "PaymentEvent", bendName: "PaymentEvent", tsExpr: "App.PaymentEvent", tagKey: "type", cases: [{ tag: "pay", ctor: "Pay", fields: cents }, { tag: "refund", ctor: "Refund", fields: [] }, { tag: "decline", ctor: "Decline", fields: [] }] },
    { kind: "record", name: "Line", bendName: "Line", tsExpr: "App.Line", ctor: "Line", fields: [{ ts: "gift", bend: "gift", type: BOOL }, { ts: "qty", bend: "qty", type: NAT }] },
    { kind: "tuple", name: "Span", bendName: "Span", tsExpr: "App.Span", ctor: "Span", items: [NAT, BOOL] },
    { kind: "enum", name: "Nine", bendName: "Nine", tsExpr: "App.Nine", values: Array.from({ length: 9 }, (_, i) => ({ value: `n${i}`, ctor: `N${i}` })) },
    { kind: "enum", name: "Size", bendName: "Size", tsExpr: "App.Size", values: [{ value: "large", ctor: "Large" }, { value: "small", ctor: "Small" }] },
    { kind: "enum", name: "Count", bendName: "Count", tsExpr: "App.Count", values: [{ value: "none", ctor: "CountNone" }, { value: "some", ctor: "CountSome" }] },
    { kind: "record", name: "Item", bendName: "Item", tsExpr: "App.Item", ctor: "Item", fields: [{ ts: "sku", bend: "sku", type: STRING }, { ts: "priceCents", bend: "priceCents", type: NAT }, { ts: "qty", bend: "qty", type: NAT }] },
    { kind: "union", name: "Coupon", bendName: "Coupon", tsExpr: "App.Coupon", tagKey: "kind", cases: [{ tag: "none", ctor: "NoCoupon", fields: [] }, { tag: "flat", ctor: "Flat", fields: cents }] },
    { kind: "enum", name: "Plan", bendName: "Plan", tsExpr: "App.Plan", values: [{ value: "free", ctor: "Free" }, { value: "team", ctor: "Team" }, { value: "business", ctor: "Business" }] },
    { kind: "record", name: "Account", bendName: "Account", tsExpr: "App.Account", ctor: "Account", fields: [{ ts: "id", bend: "id", type: STRING }, { ts: "plan", bend: "plan", type: PLAN }, { ts: "seats", bend: "seats", type: NAT }, { ts: "suspended", bend: "suspended", type: BOOL }] },
    { kind: "union", name: "Action", bendName: "Action", tsExpr: "App.Action", tagKey: "type", cases: [{ tag: "upgrade", ctor: "Upgrade", fields: [] }, { tag: "addSeat", ctor: "AddSeat", fields: [] }, { tag: "suspend", ctor: "Suspend", fields: [] }] },
    { kind: "record", name: "Flags", bendName: "Flags", tsExpr: "App.Flags", ctor: "Flags", fields: ["a", "b", "c", "d"].map((name) => ({ ts: name, bend: name, type: BOOL })) },
  ],
  problems: [], renames: [], maps: [], inline: [], aliases: [],
};
const decls = declsByName(types);
const at = "payments.ts";
const v = (name: string): Value => ({ v: "var", name, at });
const field = (of: string, name: string): Value => ({ v: "field", of: v(of), field: name, at });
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
/** A function of a payment that returns `then` for the states in `tags`, and `other` for the rest. */
const ofState = (name: string, k: K, tags: readonly string[], then: Value, other: Value): HostFn => ({
  id: `payments.ts#${name}`, name, doc: [], at, params: [{ name: "state", k: STATE }], ret: k,
  body: [{ s: "branch", on: "state", at, otherwise: [], arms: [{ tags, body: [ret(then)] }] }, ret(other)],
});
const lit = (k: K, value: number | boolean): Value => ({ v: "lit", k, value, at });
const whether = (name: string, ...tags: string[]): HostFn => ofState(name, BOOL, tags, lit(BOOL, true), lit(BOOL, false));
const isPaid = whether("isPaid", "paid");
const isRefunded = whether("isRefunded", "refunded");
const isLive = whether("isLive", "pending", "paid");
const amountOf = ofState("amountOf", NAT, ["paid"], field("state", "amountCents"), lit(NAT, 0));
const amountKept = ofState("amountKept", NAT, ["paid", "refunded"], field("state", "amountCents"), lit(NAT, 0));

const fnOf = (name: string, params: Record<string, K>, k: K, ...body: Stmt[]): HostFn => ({ id: `payments.ts#${name}`, name, doc: [], at, params: Object.entries(params).map(([n, p]) => ({ name: n, k: p })), ret: k, body });
const local = (name: string, k: K, value: Value): Stmt => ({ s: "let", name, k, value, at });
const set = (name: string, value: Value): Stmt => ({ s: "set", name, value, at });
const eachEvent = (...body: Stmt[]): Stmt => ({ s: "each", item: "e", k: EVENT, list: v("events"), body, at });
const [none, some] = [make(COUNT, "none"), make(COUNT, "some")];
const isPay = fnOf("isPay", { e: EVENT }, BOOL, on("e", { pay: [ret(lit(BOOL, true))] }), ret(lit(BOOL, false)));
const ifPay = (yes: Stmt[], no: Stmt[]): Stmt => ({ s: "if", cond: { v: "call", fn: isPay.id, args: [v("e")], at }, yes, no, at });
// `for (const e of events) state = step(state, e);`
const replay = fnOf("replay", { events: EVENTS, start: STATE }, STATE, local("state", STATE, v("start")), eachEvent(set("state", { v: "call", fn: step.id, args: [v("state"), v("e")], at })), ret(v("state")));
// `for (const e of events) if (isPay(e)) seen = "some";`
const countFrom = fnOf("countFrom", { events: EVENTS, start: COUNT }, COUNT, local("seen", COUNT, v("start")), eachEvent(ifPay([set("seen", some)], [])), ret(v("seen")));
const count = fnOf("count", { events: EVENTS }, COUNT, ret({ v: "call", fn: countFrom.id, args: [v("events"), none], at }));
/** Whether there are events and each is a payment. */
const onlyPays = fnOf("onlyPays", { events: EVENTS }, BOOL, local("only", BOOL, lit(BOOL, false)), eachEvent(ifPay([set("only", lit(BOOL, true))], [ret(lit(BOOL, false))])), ret(v("only")));
const op = (name: OpName, ...args: Value[]): Value => ({ v: "op", op: name, args, at });
// `if (item.priceCents <= 100000000 && item.qty <= 10000) return item.priceCents * item.qty; return 0;`
const lineTotal = fnOf("lineTotal", { item: ITEM }, NAT, {
  s: "if", at, no: [],
  cond: op("bool.and", op("nat.le", field("item", "priceCents"), lit(NAT, 100_000_000)), op("nat.le", field("item", "qty"), lit(NAT, 10_000))),
  yes: [ret(op("nat.mul", field("item", "priceCents"), field("item", "qty")))],
}, ret(lit(NAT, 0)));
// A flat coupon gives `amountCents > total ? 0 : total - amountCents`; no coupon gives `total`.
const applyCoupon = fnOf("applyCoupon", { total: NAT, coupon: COUPON }, NAT, on("coupon", {
  flat: [ret({ v: "pick", cond: op("nat.gt", field("coupon", "amountCents"), v("total")), yes: lit(NAT, 0), no: op("nat.sub", v("total"), field("coupon", "amountCents")), at })],
}), ret(v("total")));
// `return a > b ? a : b;`
const higher = fnOf("higher", { a: NAT, b: NAT }, NAT, ret({ v: "pick", cond: op("nat.gt", v("a"), v("b")), yes: v("a"), no: v("b"), at }));
/** `return cond ? yes : no;` */
const picks = (name: string, params: Record<string, K>, cond: Value, yes: Value, no: Value): HostFn => fnOf(name, params, NAT, ret({ v: "pick", cond, yes, no, at }));
const seats = { seats: NAT };
const twoNats = { a: NAT, b: NAT };
const capped = picks("capped", seats, op("nat.gt", v("seats"), lit(NAT, 3)), lit(NAT, 3), v("seats"));
const cappedFlipped = picks("cappedFlipped", seats, op("nat.lt", lit(NAT, 3), v("seats")), lit(NAT, 3), v("seats"));
const lower = picks("lower", twoNats, op("nat.lt", v("a"), v("b")), v("a"), v("b"));
const oneInOrder = picks("oneInOrder", twoNats, op("nat.le", v("a"), v("b")), lit(NAT, 1), lit(NAT, 2));
const seatLimit = fnOf("seatLimit", { plan: PLAN }, NAT, on("plan", { free: [ret(lit(NAT, 3))], team: [ret(lit(NAT, 20))], business: [ret(lit(NAT, 100))] }));
/** `{ ...account, <changed> }`. */
const accountWith = (changed: Record<string, Value>): Value => ({ v: "make", type: ACCOUNT, tag: undefined, fields: new Map([...["id", "plan", "seats", "suspended"].map((name) => [name, field("account", name)] as const), ...Object.entries(changed)]), at });
// `if (account.suspended) return account; switch (action.type) { ... }`
const reduce = fnOf("reduce", { account: ACCOUNT, action: ACTION }, ACCOUNT, { s: "if", at, cond: field("account", "suspended"), yes: [ret(v("account"))], no: [] }, on("action", {
  upgrade: [ret(accountWith({ plan: make(PLAN, "business") }))],
  addSeat: [ret(accountWith({ seats: op("nat.add", field("account", "seats"), lit(NAT, 1)) }))],
  suspend: [ret(accountWith({ suspended: lit(BOOL, true) }))],
}));
// `return !account.suspended && account.seats < seatLimit(account.plan);`
const canInvite = fnOf("canInvite", { account: ACCOUNT }, BOOL, ret(op("bool.and", op("bool.not", field("account", "suspended")), op("nat.lt", field("account", "seats"), { v: "call", fn: seatLimit.id, args: [field("account", "plan")], at }))));
const fns = [step, isPaid, isRefunded, isLive, amountOf, amountKept, isPay, replay, countFrom, count, onlyPays, lineTotal, applyCoupon, higher, capped, cappedFlipped, lower, oneInOrder, seatLimit, reduce, canInvite];
const names = (id: string) => fns.find((f) => f.id === id)?.name;
const sigs = new Map(fns.map((f) => [f.id, { params: f.params.map((p) => p.k), ret: f.ret }]));
const of = (fn: HostFn, ...args: Value[]): Value => ({ v: "call", fn: fn.id, args, at });
const after = (state: Value, event: Value): Value => ({ v: "call", fn: step.id, args: [state, event], at });

/** The Bend law `lhs == rhs` of two values of type `k`, for every value of `params` that makes each condition in `given` true. */
const law = (name: string, params: Record<string, K>, lhs: Value, rhs: Value, given: readonly Value[] = [], k: K = STATE): BendLaw => {
  const host: HostLaw = { name, doc: [], at, k, params: Object.entries(params).map(([n, p]) => ({ name: n, k: p })), given, lhs, rhs };
  const lowered = lowerLaws([host], sigs, decls, names);
  expect(lowered.problems).toEqual([]);
  return lowered.laws[0]!;
};

const firstPayWins = law("first_pay_wins", { a: NAT, b: NAT }, after(after(pending, pay(v("a"))), pay(v("b"))), paid(v("a")));
const refundReturns = law("refund_returns_the_amount", { a: NAT }, after(paid(v("a")), refund), refunded(v("a")));

/** Every candidate the search tries for `l`, when Bend accepts none. */
const tried = (l: BendLaw, limit = LIMIT): string[] => {
  const bodies: string[] = [];
  findProofs({ laws: [l], decls, lemmas: natLemmas, earlier: NO_EARLIER, accepts: (_, body) => { bodies.push(body.join("\n")); return "no"; }, limit });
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
    const { found, open } = findProofs({ laws: [firstPayWins, refundReturns], decls, lemmas: [], earlier: NO_EARLIER, accepts: () => `no ${++calls}`, limit: 1 });
    expect(found).toEqual([]);
    expect(open).toEqual([{ law: firstPayWins, output: "no 1" }, { law: refundReturns, output: "no 2" }]);
  });

  test("a goal stuck in a loop's body gives helper laws about the loop, from the values beside it, at most three", () => {
    const refusal = (expected: string, observed: string, note = ""): string =>
      `SOME PROOFS FAIL\nError:\n- expected : ${expected}\n- observed : ${observed}\nContext:\n- n      : Nat\n- events : List<&2, T.PaymentEvent>\nLocation: stuck\n12 | def stuck(n):\n13>|   {==}\n   |   ^^^^\n${note}`;
    const printed: Readonly<Record<string, string>> = {
      "P.f.for_e": "@events:List<&2, T.PaymentEvent> -> @seen:T.PaymentState -> @n:Nat -> T.PaymentState",
      "P.f.if_e": "@if_e:Bool -> @seen:T.PaymentState -> @n:Nat -> @next:(@_:T.PaymentState -> Nat -> T.PaymentState) -> T.PaymentState",
    };
    const inBody = (seen: string): string => `P.f.if_e(Nat.is_gt(n, 5n), ${seen}, 0n, P.f.for_e(events))`;
    const goal = `P.pair(${["n", "T.Paid{n}", "T.Failed{}", "T.Pending{}", "T.Refunded{0n}"].map(inBody).join(", ")})`;
    const helpers = new Map<string, BendLaw>();
    const { found, open } = findProofs({
      laws: [{ ...firstPayWins, name: "stuck" }], decls, lemmas: [], earlier: NO_EARLIER, limit: 1,
      accepts: (l, body) => {
        const type = printed[body.join("").trim()];
        if (type !== undefined) return refusal("{n == n : Nat}", type);
        if (l.name !== "stuck") helpers.set(printExpr(l.lhs), l);
        return refusal(goal, "T.Failed{}", "Note: the left side of the equality is the expected, the right side is the observed.\n");
      },
    });
    expect(found).toEqual([]);
    expect(open.map((o) => o.law.name)).toEqual(["stuck"]);
    expect([...helpers.keys()]).toEqual(["P.f.for_e(events, T.Paid{n}, n2)", "P.f.for_e(events, T.Failed{}, n)", "P.f.for_e(events, T.Pending{}, n)"]);
    expect(helpers.get("P.f.for_e(events, T.Paid{n}, n2)")).toEqual({
      doc: [], name: "stuck.helper1", given: [], type: "T.PaymentState", lhs: { t: "call", fn: "P.f.for_e", args: [{ t: "var", name: "events" }, { t: "lit", text: "T.Paid{n}" }, { t: "var", name: "n2" }] }, rhs: { t: "lit", text: "T.Paid{n}" },
      params: [{ name: "events", type: "List<&2, T.PaymentEvent>" }, { name: "n2", type: "Nat" }, { name: "n", type: "Nat" }],
    });
  });
});

describe("with the bend binary", () => {
  const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
  const files = nodeFiles(process.platform);
  const o = { types: "./types.bend", int: undefined, lemmas: "./nat.bend" };
  const lowered = lowerFunctions(fns, decls, names);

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
    copyFileSync(NAT_BEND_PATH, join(dir, "nat.bend"));
    return write;
  };

  /** Search for proofs of `laws` with the real Bend, counting the attempts, and naming the facts and defs Bend is asked to print. */
  const search = (laws: readonly BendLaw[], limit = LIMIT, module?: string, lemmas: typeof natLemmas = [], earlier = NO_EARLIER) => {
    const write = workspace(module);
    let attempts = 0;
    const printed: string[] = [];
    const accepts = (l: BendLaw, body: readonly string[], proven: readonly FoundProof[]): string | undefined => {
      const asked = body.join("\n").trim();
      if (/^[NLP]\.[\w.]+$/.test(asked)) printed.push(asked);
      else attempts++;
      const r = proveLaws(files, bend, write("attempt.bend", emitAttempt(l, body, "./payments-ts.bend", o, proven)));
      return r.ok ? undefined : r.output;
    };
    return { ...findProofs({ laws, decls, lemmas, earlier, accepts, limit }), attempts, printed };
  };

  /** What the gate says of the proofs of `found`, in the files it reads. The helper laws are stated with `laws`. */
  const gate = (laws: readonly BendLaw[], found: readonly FoundProof[], module?: string): string => {
    const write = workspace(module);
    write("payments-laws.bend", emitLawStatements([...laws, ...found.flatMap((f) => (f.helps ? [f.law] : []))], "payments.laws.ts", "./payments-ts.bend", o));
    write("payments-found.bend", emitFoundProofs(found, "./payments-laws.bend", "./payments-ts.bend", o));
    const r = proveLaws(files, bend, write("payments-entry.bend", emitProofsEntry("./payments-found.bend", undefined)), { verdict: true });
    return r.ok ? r.status : r.output;
  };
  /** How a proof that is only `{==}` goes. */
  const computed: How = { method: "computation", on: [], uses: [] };
  const PROVEN = "ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)";

  test("the payment laws are found by computation, in one attempt each", () => {
    expect(lowered.problems).toEqual([]);
    for (const l of [firstPayWins, refundReturns]) expect(search([l], LIMIT, undefined, natLemmas)).toEqual({ found: [{ law: l, body: ["  {==}"], how: computed }], reused: 0, refuted: [], open: [], attempts: 1, printed: [] });
  }, T);

  test("a law over every event is found by one split, when computation is stuck on the event", () => {
    // step matches the state first and never looks at the event of a refunded payment, so this one only computes.
    const final = law("refunded_is_final", { n: NAT, e: EVENT }, after(refunded(v("n")), v("e")), refunded(v("n")));
    expect(search([final])).toEqual({ found: [{ law: final, body: ["  {==}"], how: computed }], reused: 0, refuted: [], open: [], attempts: 1, printed: [] });

    const refundable = law("paid_stays_refundable", { n: NAT, e: EVENT }, after(after(paid(v("n")), v("e")), refund), refunded(v("n")));
    const body = ["  match e:", "    case T.Pay{e_amountCents}: {==}", "    case T.Refund{}: {==}", "    case T.Decline{}: {==}"];
    expect(search([refundable])).toEqual({ found: [{ law: refundable, body, how: { method: "cases", on: ["e"], uses: [] } }], reused: 0, refuted: [], open: [], attempts: 2, printed: [] });
  }, T);

  test("a law over every state and event is found by a split on both", () => {
    const once = after(v("s"), v("e"));
    const r = search([law("twice_is_once", { s: STATE, e: EVENT }, after(once, v("e")), once)]);
    expect(r.open).toEqual([]);
    expect(r.attempts).toBe(4);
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

  test("a law that is false with no split is refuted at the first attempt, with no case to name", () => {
    const l = law("pay_fails", { a: NAT }, after(pending, pay(v("a"))), make(STATE, "failed"));
    expect(search([l])).toEqual({ found: [], reused: 0, refuted: [{ law: l, when: [], left: "T.Paid{a}", right: "T.Failed{}" }], open: [], attempts: 1, printed: [] });
  }, T);

  test("a law that is false only for unequal numbers stays open, with Bend's output", () => {
    const l = law("last_pay_wins", { a: NAT, b: NAT }, after(paid(v("a")), pay(v("b"))), paid(v("b")));
    const r = search([l], 3);
    expect(r.found).toEqual([]);
    expect(r.refuted).toEqual([]);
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

  describe("with conditions", () => {
    const refundOf = after(v("state"), refund);
    const refundedAmount = refunded(of(amountOf, v("state")));
    const one = { state: STATE };
    const refundOfPaid = law("refund_of_paid", one, refundOf, refundedAmount, [of(isPaid, v("state"))]);
    const refundOfLivePaid = law("refund_of_live_paid", one, refundOf, refundedAmount, [of(isLive, v("state")), of(isPaid, v("state"))]);
    const never = law("never", one, make(STATE, "failed"), pending, [of(isPaid, v("state")), of(isRefunded, v("state"))]);
    /** The arm of `pattern` in a split of `state`, closed by refuting hypothesis `h`. */
    const refuted = (pattern: string, h: string, l: BendLaw): string[] => {
      const [lhs, rhs] = [printExpr(l.lhs), printExpr(l.rhs)];
      return [`    case ${pattern}:`, `      %${h} : {Bool.pick(T.PaymentState, _, ${lhs}, ${rhs}) == ${rhs} : T.PaymentState}`, "      {==}"];
    };
    const only = (l: BendLaw): readonly string[] => {
      const { found, open } = search([l]);
      expect(open).toEqual([]);
      return found[0]!.body;
    };

    test("for a paid payment, a refund returns the amount: the other states are refuted", () => {
      expect(only(refundOfPaid)).toEqual(["  match state:", ...refuted("T.Pending{}", "h1", refundOfPaid), "    case T.Paid{state_amountCents}: {==}", ...refuted("T.Refunded{state_amountCents}", "h1", refundOfPaid), ...refuted("T.Failed{}", "h1", refundOfPaid)]);
    }, T);

    test("an arm where only the second condition is false is refuted with it", () => {
      expect(only(refundOfLivePaid)).toEqual(["  match state:", ...refuted("T.Pending{}", "h2", refundOfLivePaid), "    case T.Paid{state_amountCents}: {==}", ...refuted("T.Refunded{state_amountCents}", "h1", refundOfLivePaid), ...refuted("T.Failed{}", "h1", refundOfLivePaid)]);
    }, T);

    test("a law whose conditions are never true together is found, however false its claim: every arm is refuted", () => {
      expect(only(never)).toEqual(["  match state:", ...refuted("T.Pending{}", "h1", never), ...refuted("T.Paid{state_amountCents}", "h2", never), ...refuted("T.Refunded{state_amountCents}", "h1", never), ...refuted("T.Failed{}", "h1", never)]);
    }, T);

    test("a refund of a paid payment gives back a pending payment: refuted at the paid case, and not tried again", () => {
      const l = law("refund_gives_pending", one, refundOf, pending, [of(isPaid, v("state"))]);
      const { found, refuted: disproved, open, attempts } = search([l, refundOfPaid]);
      expect(disproved).toEqual([{ law: l, when: [{ param: "state", value: "T.Paid{state_amountCents}" }], left: "T.Refunded{state_amountCents}", right: "T.Pending{}" }]);
      expect(open).toEqual([]);
      expect(found.map((f) => f.law)).toEqual([refundOfPaid]);
      expect(attempts).toBe(search([l]).attempts + search([refundOfPaid]).attempts);
    }, T);

    test("a case the condition rules out doesn't refute a law: the first one it allows does", () => {
      // A paid payment breaks the claim too, and comes first, but this law isn't about one.
      const l = law("refund_of_refunded_gives_pending", one, refundOf, pending, [of(isRefunded, v("state"))]);
      const { found, refuted: disproved, open } = search([l]);
      expect(found).toEqual([]);
      expect(open).toEqual([]);
      expect(disproved.map((r) => r.when)).toEqual([[{ param: "state", value: "T.Refunded{state_amountCents}" }]]);
    }, T);

    test("a condition Bend can't settle refutes nothing", () => {
      const l = law("over_limit_fails", { a: NAT, b: NAT }, pending, make(STATE, "failed"), [{ v: "op", op: "nat.gt", args: [v("a"), v("b")], at }]);
      const { found, refuted: disproved, open } = search([l], 3);
      expect(found).toEqual([]);
      expect(disproved).toEqual([]);
      expect(open.map((r) => r.law)).toEqual([l]);
    }, T);

    test("the proofs check in the files the gate reads, also with --verdict", () => {
      const laws = [refundOfPaid, refundOfLivePaid, never];
      const { found } = search(laws);
      expect(gate(laws, found)).toBe(PROVEN);
    }, T);
  });

  describe("with the proofs of an earlier search", () => {
    const refundable = law("paid_stays_refundable", { n: NAT, e: EVENT }, after(after(paid(v("n")), v("e")), refund), refunded(v("n")));
    /** The found proofs file of `found`, and the proofs read back from it. */
    const fileOf = (found: readonly FoundProof[]): string => emitFoundProofs(found, "./payments-laws.bend", "./payments-ts.bend", o);
    const readBack = (found: readonly FoundProof[]) => readFoundProofs(fileOf(found));
    const again = (laws: readonly BendLaw[], earlier: ReadonlyMap<string, FoundProof>) => search(laws, LIMIT, undefined, [], earlier);

    test("a law whose earlier proof still holds costs one attempt, and keeps how it goes", () => {
      const { found } = search([refundable]);
      expect(again([refundable], readBack(found))).toEqual({ found, reused: 1, refuted: [], open: [], attempts: 1, printed: [] });
    }, T);

    test("a helper law is checked before the law that uses it, and neither is searched for", () => {
      const refundedStays = law("refunded_stays", { events: EVENTS, n: NAT }, of(replay, v("events"), refunded(v("n"))), refunded(v("n")));
      const amountIsKept = law("amount_is_kept", { events: EVENTS, n: NAT }, of(amountKept, of(replay, v("events"), paid(v("n")))), v("n"), [], NAT);
      const { found } = search([amountIsKept]);
      expect(found.map((f) => f.helps?.name)).toEqual(["amount_is_kept", undefined]);
      const next = again([refundedStays, amountIsKept], readBack(found));
      expect(next.found.slice(0, 2).map(({ law: { name }, body, how, helps }) => ({ name, body, how, helps }))).toEqual(found.map(({ law: { name }, body, how, helps }) => ({ name, body, how, helps })));
      expect(next.reused).toBe(1);
      expect(next.open).toEqual([]);
      expect(gate([refundedStays, amountIsKept], next.found)).toBe(PROVEN);
      expect(again([amountIsKept], readBack(found)).attempts).toBe(2);
    }, T);

    test("an earlier proof Bend refuses falls back to the search, one attempt later", () => {
      const { found, attempts } = search([refundable]);
      const refused = new Map([[refundable.name, { law: refundable, body: ["  {==}"], how: computed }]]);
      expect(again([refundable], refused)).toEqual({ found, reused: 0, refuted: [], open: [], attempts: attempts + 1, printed: [] });
    }, T);

    test("the earlier proof of a law that says something else now isn't tried, and a new doc changes nothing", () => {
      const { found } = search([refundReturns]);
      const changed = { ...firstPayWins, name: refundReturns.name };
      const { reused, attempts } = again([changed], readBack(found));
      expect([reused, attempts]).toEqual([0, 1]);
      const documented = { ...refundReturns, doc: ["Now with a doc."] };
      expect(again([documented], readBack(found))).toMatchObject({ found: [{ law: documented }], reused: 1, attempts: 1 });
    }, T);

    test("a file that has no proof lines, or one that can't be read, gives no earlier proofs", () => {
      const file = fileOf([{ law: firstPayWins, body: ["  {==}"], how: computed }, { law: refundReturns, body: ["  {==}"], how: computed }]);
      expect([...readFoundProofs(file).keys()]).toEqual([firstPayWins.name, refundReturns.name]);
      expect([...readFoundProofs(file.replaceAll("\n", "\r\n")).keys()]).toEqual([firstPayWins.name, refundReturns.name]);
      const broken = [
        "",
        file.split("\n").filter((line) => !line.startsWith("# proof: ")).join("\n"),
        file.replace('"method":"computation"', '"method":"magic"'),
        file.replace('# proof: {', "# proof: "),
        file.replace("def L.first_pay_wins(a, b):", "def L.first_pay_wins(a):"),
        fileOf([{ law: firstPayWins, body: ["  {==}"], how: computed, helps: refundReturns }]),
      ];
      for (const text of broken) expect(readFoundProofs(text).size).toBe(0);
    });
  });

  const stepsWith = (body: readonly string[] | undefined, name: string): number => body?.filter((line) => line.includes(`${name}(`) && line.trimStart().startsWith("%")).length ?? 0;

  describe("about real loops", () => {
    const refundedN = refunded(v("n"));
    const refundedIsFinal = law("refunded_is_final", { events: EVENTS, n: NAT }, of(replay, v("events"), refundedN), refundedN);
    const amountIsKept = law("amount_is_kept", { events: EVENTS, n: NAT }, of(amountKept, of(replay, v("events"), paid(v("n")))), v("n"), [], NAT);

    test("the lowered loops have the shapes these laws are about", () => {
      const loops = lowered.defs.map((d) => d.name).filter((name) => /\.(?:for|body)_/.test(name));
      expect(loops).toEqual(["replay.for_e", "countFrom.body_e", "countFrom.for_e", "onlyPays.body_e", "onlyPays.for_e"]);
    });

    test("a loop that only steps: found by induction on its list, with no helper law", () => {
      const { found, open, attempts } = search([refundedIsFinal]);
      expect(open).toEqual([]);
      expect(found.map((f) => f.helps)).toEqual([undefined]);
      expect(found[0]!.how).toEqual({ method: "induction", on: ["events"], uses: [] });
      expect(found.map((f) => f.body)).toEqual([["  match events:", "    case Nil{}: {==}", "    case Con{events_head, events_tail}: L.refunded_is_final(events_tail, n)"]]);
      expect(attempts).toBe(3);
    }, T);

    test("a law that needs to know the loop keeps a payment's state is found with that as a helper law", () => {
      const { found, open } = search([amountIsKept]);
      expect(open).toEqual([]);
      expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([["amount_is_kept.helper1", "amount_is_kept"], ["amount_is_kept", undefined]]);
      expect(found[0]!.law.params).toEqual([{ name: "events", type: "List<&2, T.PaymentEvent>" }, { name: "n", type: "Nat" }]);
      expect(printExpr(found[0]!.law.lhs)).toBe("P.replay.for_e(events, T.Refunded{n})");
      expect(gate([amountIsKept], found)).toBe(PROVEN);
    }, T);

    test.each([["after", [refundedIsFinal, amountIsKept]], ["before", [amountIsKept, refundedIsFinal]]])("a law listed %s the one it needs is found, and written after it", (_, laws) => {
      const { found, open, printed } = search(laws);
      expect(open).toEqual([]);
      expect(found.map((f) => f.law.name)).toEqual(["refunded_is_final", "amount_is_kept"]);
      expect(stepsWith(found[1]!.body, "L.refunded_is_final")).toBe(1);
      expect(found[1]!.how.uses).toEqual(["L.refunded_is_final"]);
      expect(printed).toEqual(["L.refunded_is_final"]);
      expect(gate(laws, found)).toBe(PROVEN);
    }, T);

    describe("with a computed `if` in its body", () => {
      const noneOfNothing = law("none_of_nothing", {}, of(count, { v: "list", k: EVENT, items: [], at }), none, [], COUNT);
      // An empty list has only matching items too, and gives none: `onlyPays` is false for it.
      const paysGiveSome = law("pays_give_some", { events: EVENTS }, of(count, v("events")), some, [of(onlyPays, v("events"))], COUNT);
      const someStays = law("some_stays", { events: EVENTS }, of(countFrom, v("events"), some), some, [], COUNT);

      test("an empty list gives none, by computation", () => {
        expect(search([noneOfNothing])).toEqual({ found: [{ law: noneOfNothing, body: ["  {==}"], how: computed }], reused: 0, refuted: [], open: [], attempts: 1, printed: [] });
      }, T);

      test("only matching items never give none: found with a helper law, what the loop does once it has seen one", () => {
        const { found, open } = search([paysGiveSome], 40);
        expect(open).toEqual([]);
        expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([["pays_give_some.helper1", "pays_give_some"], ["pays_give_some", undefined]]);
        expect(printExpr(found[0]!.law.lhs)).toBe("P.countFrom.for_e(events, T.CountSome{})");
        expect(printExpr(found[0]!.law.rhs)).toBe("T.CountSome{}");
        expect(stepsWith(found[1]!.body, "L.pays_give_some.helper1")).toBe(1);
        expect(found[1]!.how.uses).toEqual(["L.pays_give_some.helper1"]);
        expect(gate([paysGiveSome], found)).toBe(PROVEN);
      }, T);

      test("a false law about the loop stays open, inside the limit of its own turns and its helper laws'", () => {
        const paysGiveNone = law("pays_give_none", { events: EVENTS }, of(count, v("events")), none, [of(onlyPays, v("events"))], COUNT);
        const { found, refuted, open, attempts } = search([paysGiveNone], 40);
        expect(found).toEqual([]);
        expect(refuted).toEqual([]);
        expect(open.map((o) => o.law)).toEqual([paysGiveNone]);
        // A turn for the law, one for each of three helper laws, and one more for the law after each that is found.
        expect(attempts).toBeLessThanOrEqual(40 * 7);
      }, T);

      test("no helper law is stated when one of the developer's laws says it", () => {
        const laws = [paysGiveSome, noneOfNothing, someStays];
        const { found, open } = search(laws, 40);
        expect(open).toEqual([]);
        expect(found.map((f) => f.law.name)).toEqual(["none_of_nothing", "some_stays", "pays_give_some"]);
        expect(stepsWith(found[2]!.body, "L.some_stays")).toBe(1);
        expect(gate(laws, found)).toBe(PROVEN);
      }, T);
    });
  });

  describe("stuck on a condition Bend can't compute", () => {
    const yes = lit(BOOL, true);
    const flat = make(COUPON, "flat", { amountCents: v("amount") });
    const freeItem: Value = { v: "make", type: ITEM, tag: undefined, fields: new Map([["sku", v("sku")], ["priceCents", v("price")], ["qty", lit(NAT, 0)]]), at };
    const noneOfItem = law("none_of_item", { sku: STRING, price: NAT }, of(lineTotal, freeItem), lit(NAT, 0), [], NAT);
    const flatNeverAdds = law("flat_never_adds", { total: NAT, amount: NAT }, op("nat.le", of(applyCoupon, v("total"), flat), v("total")), yes, [], BOOL);
    const couponNeverAdds = law("coupon_never_adds", { total: NAT, coupon: COUPON }, op("nat.le", of(applyCoupon, v("total"), v("coupon")), v("total")), yes, [], BOOL);
    const totalNeverLess = law("total_never_less", { total: NAT, amount: NAT }, yes, op("nat.ge", v("total"), of(applyCoupon, v("total"), flat)), [], BOOL);
    const searchWith = (l: BendLaw) => search([l], LIMIT, undefined, natLemmas);

    test.each([
      { name: "none_of_item", l: noneOfItem, others: ["price"] },
      { name: "flat_never_adds", l: flatNeverAdds, others: ["amount", "total"] },
      { name: "coupon_never_adds, in one arm of a split", l: couponNeverAdds, others: ["coupon_amountCents", "total"] },
      { name: "total_never_less, stuck on the right", l: totalNeverLess, others: ["amount", "total"] },
    ])("a law true on both sides of the condition is found with a helper law: $name", ({ l, others }) => {
      const { found, open } = searchWith(l);
      expect(open).toEqual([]);
      expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([[`${l.name}.helper1`, l.name], [l.name, undefined]]);
      const [helper, proof] = found;
      expect(helper!.law.params[0]).toEqual({ name: "b", type: "Bool" });
      expect(helper!.law.params.slice(1, -1).map((p) => p.name).toSorted()).toEqual([...others]);
      const told = helper!.law.params.at(-1);
      expect(told?.name).toBe("e");
      expect(told?.type).toMatch(/^\{.* == b : Bool\}$/);
      expect(helper!.how.on[0]).toBe("b");
      expect(proof!.how.uses).toContain(`L.${l.name}.helper1`);
      expect(gate([l], found)).toBe(PROVEN);
    }, T);

    const atMostThree = (name: string, fn: HostFn) => law(name, seats, op("nat.le", of(fn, v("seats")), lit(NAT, 3)), yes, [], BOOL);

    test.each([
      { name: "a cap, whose condition is the claim's opposite", l: atMostThree("at_most_three", capped), uses: ["N.Nat.lemma.le_not_gt"] },
      { name: "a cap, whose condition is that with its numbers swapped", l: atMostThree("at_most_three_flipped", cappedFlipped), uses: ["N.Nat.lemma.le_not_gt", "N.Nat.lemma.gt_flip"] },
      { name: "the lower of two is at most the first", l: law("lower_is_at_most_x", { x: NAT, y: NAT }, op("nat.le", of(lower, v("x"), v("y")), v("x")), yes, [], BOOL), uses: ["N.Nat.lemma.le_self", "N.Nat.lemma.le_not_gt", "N.Nat.lemma.gt_flip"] },
    ])("a law true on one side only because of what the condition says is found: $name", ({ l, uses }) => {
      const { found, open } = searchWith(l);
      expect(open).toEqual([]);
      expect(found.map((f) => f.law.name)).toEqual([`${l.name}.helper1`, l.name]);
      const [helper, proof] = found;
      expect(helper!.how).toEqual({ method: "cases", on: ["b"], uses });
      expect(stepsWith(proof!.body, `L.${l.name}.helper1`)).toBe(1);
      expect(proof!.body.join("\n")).toContain(", {==})) : {_ == True{} : Bool}");
      expect(gate([l], found)).toBe(PROVEN);
    }, T);

    test("a law's own condition says what the same condition in its goal computes to", () => {
      const l = law("in_order_gives_one", twoNats, of(oneInOrder, v("a"), v("b")), lit(NAT, 1), [op("nat.le", v("a"), v("b"))], NAT);
      const { found, open } = searchWith(l);
      expect(open).toEqual([]);
      expect(found.map((f) => f.how)).toEqual([computed]);
      expect(found[0]!.body).toHaveLength(2);
      expect(found[0]!.body[0]).toMatch(/^ {2}%Equal\.sym\(Bool, .*, True\{\}, h1\) : \{P\.oneInOrder\.pick_\w+\(_\) == 1n : Nat\}$/);
      expect(gate([l], found)).toBe(PROVEN);
    }, T);

    test("the helper law is the goal with a variable for the condition", () => {
      const [helper] = searchWith(noneOfItem).found;
      expect(printExpr(helper!.law.lhs)).toMatch(/^P\.lineTotal\.if_item\(b, /);
      expect(printExpr(helper!.law.rhs)).toBe("0n");
      // No induction on the price: the condition is about this price, so what it says can't be passed on to a smaller one.
      expect(helper!.how).toEqual({ method: "cases", on: ["b"], uses: ["N.Nat.lemma.mul_zero"] });
    }, T);

    test.each([
      { why: "is false", l: law("flat_takes_all", { total: NAT, amount: NAT }, of(applyCoupon, v("total"), flat), lit(NAT, 0), [], NAT) },
      { why: "is false on the side where its condition is", l: law("at_most_two", seats, op("nat.le", of(capped, v("seats")), lit(NAT, 2)), yes, [], BOOL) },
      { why: "needs `x > y` to give `x >= y`, which no lemma says", l: law("higher_is_no_less", { x: NAT, y: NAT }, op("nat.ge", of(higher, v("x"), v("y")), v("y")), yes, [], BOOL) },
    ])("a law that $why stays open, inside the limit of its own turn and its helper laws'", ({ l }) => {
      const { found, refuted, open, attempts } = searchWith(l);
      expect(found).toEqual([]);
      expect(refuted).toEqual([]);
      expect(open.map((o) => o.law)).toEqual([l]);
      expect(open[0]!.output).toContain("observed");
      // A turn for the law and one for each of three helper laws: none is found, so the law has no other.
      expect(attempts).toBeLessThanOrEqual(LIMIT * 4);
    }, T);
  });

  describe("stuck on a field of a record", () => {
    const yes = lit(BOOL, true);
    const no = lit(BOOL, false);
    const [account, action] = [v("account"), v("action")];
    const both = { account: ACCOUNT, action: ACTION };
    const suspended = field("account", "suspended");
    const suspend = of(reduce, account, make(ACTION, "suspend"));

    /** A law whose sides or conditions read a field has defs of its own, which the module must hold. */
    const lawWithDefs = (name: string, params: Record<string, K>, lhs: Value, rhs: Value, given: readonly Value[], k: K) => {
      const host: HostLaw = { name, doc: [], at, k, params: Object.entries(params).map(([n, p]) => ({ name: n, k: p })), given, lhs, rhs };
      const { laws, defs, problems } = lowerLaws([host], sigs, decls, names);
      expect(problems).toEqual([]);
      return { l: laws[0]!, module: emitTranslatedModule([...lowered.defs, ...defs], "payments.ts", o) };
    };
    const neverChanges = lawWithDefs("suspended_never_changes", both, of(reduce, account, action), account, [suspended], ACCOUNT);
    const cantInvite = lawWithDefs("suspended_cant_invite", { account: ACCOUNT }, of(canInvite, account), no, [suspended], BOOL);
    const isFinal = lawWithDefs("suspending_is_final", both, of(reduce, suspend, action), suspend, [], ACCOUNT);
    const inviterIsntSuspended = lawWithDefs("inviter_isnt_suspended", { account: ACCOUNT }, suspended, no, [of(canInvite, account)], BOOL);
    const someSeats = lawWithDefs("some_seats", { account: ACCOUNT }, op("nat.ge", of(seatLimit, field("account", "plan")), lit(NAT, 3)), yes, [], BOOL);

    test("a suspended account never changes: the field is split, and its false side refuted", () => {
      const { l, module } = neverChanges;
      const { found, open } = search([l], LIMIT, module);
      expect(open).toEqual([]);
      expect(found).toEqual([{
        law: l,
        body: [
          "  match account:",
          "    case T.Account{account_id, account_plan, account_seats, account_suspended}:",
          "      match account_suspended:",
          "        case True{}: {==}",
          "        case False{}:",
          "          %h1 : {Bool.pick(T.Account, _, P.reduce(account, action), account) == account : T.Account}",
          "          {==}",
        ],
        how: { method: "cases", on: ["account", "account.suspended"], uses: [] },
      }]);
    }, T);

    test.each([
      { name: "a suspended account can't invite", ...cantInvite, on: ["account", "account.suspended"] },
      { name: "suspending is final, with the field split before the later parameter", ...isFinal, on: ["account", "account.suspended", "action"] },
      { name: "an account that can invite isn't suspended: only the condition waits on the field", ...inviterIsntSuspended, on: ["account", "account.suspended"] },
      { name: "every plan has some seats: a translated function waits on a string-literal field", ...someSeats, on: ["account", "account.plan"] },
    ])("$name", ({ l, module, on: split }) => {
      const { found, open } = search([l], LIMIT, module);
      expect(open).toEqual([]);
      expect(found.map((f) => f.how)).toEqual([{ method: "cases", on: split, uses: [] }]);
      expect(gate([l], found, module)).toBe(PROVEN);
    }, T);

    test("a false law is refuted by a side of the split, with the field's value in its case", () => {
      const { l, module } = lawWithDefs("many_seats", { account: ACCOUNT }, op("nat.ge", of(seatLimit, field("account", "plan")), lit(NAT, 20)), yes, [], BOOL);
      const { found, refuted, open } = search([l], LIMIT, module);
      expect(found).toEqual([]);
      expect(open).toEqual([]);
      expect(refuted.map((r) => r.when)).toEqual([[{ param: "account", value: "T.Account{account_id, T.Free{}, account_seats, account_suspended}" }]]);
    }, T);

    test("a false law no case refutes stays open, inside the limit", () => {
      const { l, module } = lawWithDefs("nothing_changes", both, of(reduce, account, action), account, [], ACCOUNT);
      const { found, refuted, open, attempts } = search([l], LIMIT, module);
      expect(found).toEqual([]);
      expect(refuted).toEqual([]);
      expect(open.map((x) => x.law)).toEqual([l]);
      expect(attempts).toBeLessThanOrEqual(LIMIT);
    }, T);

    test("an arm is split at most three times below its parameters", () => {
      // `x || (y || ... || !z)` is true, and waits on each of its flags in turn.
      const someFlag = (name: string, flags: readonly string[]) =>
        lawWithDefs(name, { flags: FLAGS }, flags.map((f) => field("flags", f)).reduceRight((rest, flag) => op("bool.or", flag, rest), op("bool.not", field("flags", flags.at(-1)!))), yes, [], BOOL);
      const three = someFlag("three_flags", ["a", "b", "c"]);
      expect(search([three.l], LIMIT, three.module).found.map((f) => f.how.on)).toEqual([["flags", "flags.a", "flags.b", "flags.c"]]);
      const four = someFlag("four_flags", ["a", "b", "c", "d"]);
      expect(search([four.l], LIMIT, four.module).open.map((x) => x.law)).toEqual([four.l]);
    }, T);
  });

  describe("by induction", () => {
    // Recursive defs written by hand, to cover shapes the loops above don't have. This step looks at the event first, so replay is stuck until the head is split.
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
`;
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

    /** How many attempts each law takes. */
    const ATTEMPTS: Readonly<Record<string, number>> = { refunded_stays: 5, failed_stays: 4, eq_self: 2, stops: 5, drains_first: 5, drains_last: 5 };
    /** The one proof found for `l`. */
    const proofOf = (l: BendLaw): string => {
      const { found, open, attempts } = search([l], LIMIT, module);
      expect(open).toEqual([]);
      const expected = ATTEMPTS[l.name];
      expect(expected).toBeDefined();
      expect<number | undefined>(attempts).toBe(expected);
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

    test("a law with a condition on the start state passes its hypothesis on, and refutes the arms it rules out", () => {
      const { found, open } = search([refundedStart], 40, module);
      expect(open).toEqual([]);
      const body = found[0]!.body.join("\n");
      expect(body).toContain("L.refunded_start(events_tail, T.Refunded{s_amountCents}, h1)");
      expect(body).toContain("%h1 : {Bool.pick(T.PaymentState, _, P.replay(events, s), s) == s : T.PaymentState}");
    }, T);

    test("a law over every Nat is found", () => {
      expect(proofOf(eqSelf)).toBe(["  match a:", "    case Zero{}: {==}", "    case Succ{a_pred}: L.eq_self(a_pred)"].join("\n"));
    }, T);

    test("an arm that only computes doesn't call the law", () => {
      expect(proofOf(stops)).toBe(headSplit("{==}", "L.stops(events_tail)", "L.stops(events_tail)"));
    }, T);

    test("how a proof goes names every parameter it splits, in the order the law declares them", () => {
      const { found } = search([drainsFirst, drainsLast], LIMIT, module);
      expect(found.map((f) => f.how)).toEqual([{ method: "induction", on: ["fast", "events"], uses: [] }, { method: "induction", on: ["events", "fast"], uses: [] }]);
    }, T);

    test("another parameter is split too, wherever it is declared", () => {
      expect(proofOf(drainsFirst)).toContain("case Con{events_head, events_tail}: L.drains_first(False{}, events_tail)");
      expect(proofOf(drainsLast)).toContain("case False{}: L.drains_last(events_tail, False{})");
    }, T);

    test.each([
      [holds("only_zero", [{ name: "a", type: "Nat" }], call("P.is_eq", x("a"), { t: "lit", text: "0n" })), "a", "1n+a_pred"],
      [holds("never_pays_first", [events], call("P.no_pay_first", x("events"))), "events", "T.Pay{events_head_amountCents} <> events_tail"],
      [{ ...holds("nothing_drains", [events], call("P.drains", yes, x("events"))), rhs: { t: "lit", text: "False{}" } } satisfies BendLaw, "events", "[]"],
    ])("a false law is refuted by an arm of an induction, with the value as Bend prints it: %#", (l, param, value) => {
      const { found, refuted, open } = search([l], LIMIT, module);
      expect(found).toEqual([]);
      expect(open).toEqual([]);
      expect(refuted.map((r) => [r.law, r.when])).toEqual([[l, [{ param, value }]]]);
    }, T);

    test("a false law stays open when a call is left in every case", () => {
      const l = stays("ends_paid", [events, n], state("Paid", x("n")));
      const { found, refuted, open } = search([l], LIMIT, module);
      expect(found).toEqual([]);
      expect(refuted).toEqual([]);
      expect(open.map((o) => o.law)).toEqual([l]);
    }, T);

    test("the proofs check in the files the gate reads, also with --verdict", () => {
      const laws = [refundedStays, failedStays, eqSelf, stops, drainsFirst, drainsLast, refundedStart];
      const { found } = search(laws, 40, module);
      expect(gate(laws, found, module)).toBe(PROVEN);
    }, T);
  });

  describe("by rewriting with a lemma", () => {
    // `const over = amount > limit; if (over) return large; return small;` lowers to a helper def that takes the Bool.
    const module = `import Base
import ./types.bend as T

def tier.over(over: Bool) -> T.Size:
  match over:
    case True{}: T.Large{}
    case False{}: T.Small{}

def tier(amount: Nat, limit: Nat) -> T.Size:
  tier.over(Nat.is_gt(amount, limit))

def tier_unless(vip: Bool, amount: Nat, limit: Nat) -> T.Size:
  match vip:
    case True{}: T.Small{}
    case False{}: tier(amount, limit)

def tier_of(state: T.PaymentState) -> T.Size:
  match state:
    case T.Pending{}: T.Small{}
    case T.Paid{+cents}: tier(cents, cents)
    case T.Refunded{cents}: T.Small{}
    case T.Failed{}: T.Small{}

def tier_either(a: Nat, b: Nat, c: Nat, d: Nat) -> T.Size:
  tier.over(Bool.or(Nat.is_gt(a, b), Nat.is_gt(c, d)))
`;
    const nats = (...params: string[]) => params.map((name) => ({ name, type: "Nat" }));
    const small = (name: string, params: BendLaw["params"], fn: string, ...args: string[]): BendLaw =>
      ({ doc: [], name, params, given: [], lhs: { t: "call", fn: `P.${fn}`, args: args.map((text) => ({ t: "lit", text })) }, rhs: { t: "ctor", ctor: "T.Small", args: [] }, type: "T.Size" });
    const atLimit = small("at_limit", nats("a"), "tier", "a", "a");
    // Induction doesn't settle a product against itself: the law on the smaller value is about another product.
    const total = "Nat.mul(q, p)";
    const totalAtLimit = small("total_at_limit", nats("q", "p"), "tier", total, total);
    const vipAtLimit = small("vip_at_limit", [{ name: "vip", type: "Bool" }, ...nats("q", "p")], "tier_unless", "vip", total, total);
    const everyState = small("every_state", [{ name: "s", type: "T.PaymentState" }], "tier_of", "s");
    const eitherAtLimit = small("either_at_limit", nats("a", "b"), "tier_either", "a", "a", "b", "b");
    const find = (laws: readonly BendLaw[], lemmas = natLemmas) => search(laws, LIMIT, module, lemmas);
    const laws = [atLimit, totalAtLimit, vipAtLimit, everyState, eitherAtLimit];
    let searched: ReturnType<typeof find> | undefined;
    /** The one search over every law here, run by the first test that needs it. */
    const all = () => (searched ??= find(laws));
    const bodyOf = (law: BendLaw): readonly string[] | undefined => all().found.find((f) => f.law === law)?.body;
    /** The step that rewrites `of > of`, the goal's whole argument to `tier.over`. */
    const step = (of: string): string => `%Equal.sym(Bool, Cmp.is_gt(Nat.cmp(${of}, ${of})), False{}, N.Nat.lemma.gt_self(${of})) : {P.tier.over(_) == T.Small{} : T.Size}`;

    test("a value at its own limit is found by induction, before any lemma is tried", () => {
      const { found, printed } = find([atLimit]);
      expect(found.map((f) => f.body)).toEqual([["  match a:", "    case Zero{}: {==}", "    case Succ{a_pred}: L.at_limit(a_pred)"]]);
      expect(printed).toEqual([]);
    }, T);

    test("every law here is found, and each lemma is printed at most once over all of them", () => {
      const { refuted, open, printed } = all();
      expect(refuted).toEqual([]);
      expect(open).toEqual([]);
      expect(printed).toContain("N.Nat.lemma.gt_self");
      expect(printed).toEqual([...new Set(printed)]);
    }, T);

    test("a total at its own limit takes one rewrite, and stays open without the lemma", () => {
      expect(bodyOf(totalAtLimit)).toEqual([`  ${step(total)}`, "  {==}"]);
      expect(find([totalAtLimit], natLemmas.filter((l) => l.name === "N.Nat.lemma.not_not")).open.map((r) => r.law)).toEqual([totalAtLimit]);
    }, T);

    test("one arm of a split rewrites, the others compute", () => {
      expect(bodyOf(vipAtLimit)).toEqual(["  match vip:", "    case True{}: {==}", "    case False{}:", `      ${step(total)}`, "      {==}"]);
      expect(bodyOf(everyState)).toEqual(["  match s:", "    case T.Pending{}: {==}", "    case T.Paid{+s_amountCents}:", `      ${step("s_amountCents")}`, "      {==}", "    case T.Refunded{+s_amountCents}: {==}", "    case T.Failed{}: {==}"]);
    }, T);

    test("a stuck term on the right is rewritten there, once the left side has had its turn", () => {
      const l: BendLaw = { ...totalAtLimit, name: "limit_at_total", lhs: totalAtLimit.rhs, rhs: totalAtLimit.lhs };
      const { found, open } = find([l], natLemmas.filter((x) => x.name === "N.Nat.lemma.gt_self"));
      expect(open).toEqual([]);
      expect(found[0]!.body).toEqual([`  %Equal.sym(Bool, Cmp.is_gt(Nat.cmp(${total}, ${total})), False{}, N.Nat.lemma.gt_self(${total})) : {T.Small{} == P.tier.over(_) : T.Size}`, "  {==}"]);
      expect(gate([l], found, module)).toBe(PROVEN);
    }, T);

    test("two rewrites in a row, with one lemma, which how the proof goes names once", () => {
      expect(bodyOf(eitherAtLimit)?.filter((line) => line.includes("gt_self"))).toHaveLength(2);
      expect(all().found.find((f) => f.law === eitherAtLimit)?.how.uses).toEqual(["N.Nat.lemma.gt_self"]);
    }, T);

    test("how a proof with two rewrites goes names both lemmas, in the order the proof has them", () => {
      const l = small("neither_over", nats("q", "p"), "tier_either", total, total, "0n", "p");
      const { found, open } = find([l]);
      expect(open).toEqual([]);
      expect(found.map((f) => f.how)).toEqual([{ method: "computation", on: [], uses: ["N.Nat.lemma.gt_self", "N.Nat.lemma.zero_gt"] }]);
    }, T);

    test("a lemma that applies and doesn't close the goal gives way to the next one that applies to the same goal", () => {
      const l: BendLaw = { doc: [], name: "less_is_no_more", params: nats("a", "b"), given: [], lhs: { t: "lit", text: "Nat.is_le(Nat.sub(a, b), a)" }, rhs: { t: "lit", text: "True{}" }, type: "Bool" };
      const { found, open } = find([l]);
      expect(open).toEqual([]);
      expect(found.map((f) => f.how)).toEqual([{ method: "computation", on: [], uses: ["N.Nat.lemma.sub_le"] }]);
    }, T);

    test("a false law stays open", () => {
      const l = small("always_small", nats("a", "b"), "tier", "a", "b");
      const { found, open, attempts } = find([l]);
      expect(found).toEqual([]);
      expect(open.map((r) => r.law)).toEqual([l]);
      expect(attempts).toBeLessThanOrEqual(LIMIT);
    }, T);

    test("the proofs check in the files the gate reads, also with --verdict", () => {
      const { found } = all();
      expect(gate(laws, found, module)).toBe(PROVEN);
    }, T);
  });
});
