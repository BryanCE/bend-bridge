// The host IR run in TypeScript, on the app's own values. `step` is the IR translate.test.ts builds
// for examples/payments/src/payments.ts, and the expected states are what that function returns.
import { describe, expect, test } from "bun:test";
import { declsByName } from "../src/emit-bend.ts";
import type { HostFn, Stmt, Value } from "../src/host-ir.ts";
import type { Decl, K, TypeSet } from "../src/ir.ts";
import type { OpName } from "../src/ops.ts";
import type { HostRun } from "../src/run/calls.ts";
import { hostProgram, hostValue, runHost } from "../src/run-host.ts";

const NAT: K = { k: "num", bend: "Nat" };
const BOOL: K = { k: "bool" };
const STRING: K = { k: "string" };
const STATE: K = { k: "ref", name: "PaymentState" };
const EVENT: K = { k: "ref", name: "PaymentEvent" };
const WAY: K = { k: "ref", name: "Way" };
const PAIR: K = { k: "ref", name: "Pair" };
const types: TypeSet = {
  decls: [
    {
      kind: "union", name: "PaymentState", bendName: "PaymentState", tsExpr: "App.PaymentState", tagKey: "status",
      cases: [
        { tag: "pending", ctor: "Pending", fields: [] },
        { tag: "paid", ctor: "Paid", fields: [{ ts: "amountCents", bend: "amountCents", type: NAT }] },
        { tag: "refunded", ctor: "Refunded", fields: [{ ts: "amountCents", bend: "amountCents", type: NAT }] },
        { tag: "failed", ctor: "Failed", fields: [] },
      ],
    },
    {
      kind: "union", name: "PaymentEvent", bendName: "PaymentEvent", tsExpr: "App.PaymentEvent", tagKey: "type",
      cases: [
        { tag: "pay", ctor: "Pay", fields: [{ ts: "amountCents", bend: "amountCents", type: NAT }] },
        { tag: "refund", ctor: "Refund", fields: [] },
        { tag: "decline", ctor: "Decline", fields: [] },
      ],
    },
    { kind: "enum", name: "Way", bendName: "Way", tsExpr: "App.Way", values: [{ value: "a", ctor: "Aa" }, { value: "b", ctor: "Bb" }] },
    { kind: "either", name: "Label", bendName: "Label", tsExpr: "App.Label", cases: [{ is: "string", ctor: "LabelString", type: STRING }, { is: "number", ctor: "LabelNumber", type: NAT }] },
    { kind: "tuple", name: "Pair", bendName: "Pair", tsExpr: "App.Pair", ctor: "Pair", items: [WAY, NAT] },
    { kind: "enum", name: "Action", bendName: "Action", tsExpr: "App.Action", values: [{ value: "read", ctor: "Read" }, { value: "edit", ctor: "Edit" }, { value: "delete", ctor: "Delete" }] },
    { kind: "union", name: "Shipment", bendName: "Shipment", tsExpr: "App.Shipment", tagKey: "status", cases: [{ tag: "placed", ctor: "Placed", fields: [{ ts: "total", bend: "total", type: NAT }] }, { tag: "shipped", ctor: "Shipped", fields: [{ ts: "total", bend: "total", type: NAT }] }, { tag: "cancelled", ctor: "Cancelled", fields: [] }] },
    { kind: "enum", name: "Size", bendName: "Size", tsExpr: "App.Size", values: [{ value: "large", ctor: "Large" }, { value: "small", ctor: "Small" }] },
    { kind: "record", name: "Customer", bendName: "Customer", tsExpr: "App.Customer", ctor: "Customer", fields: [{ ts: "points", bend: "points", type: NAT }] },
    { kind: "record", name: "Order", bendName: "Order", tsExpr: "App.Order", ctor: "Order", fields: [{ ts: "customer", bend: "customer", type: { k: "ref", name: "Customer" } }, { ts: "total", bend: "total", type: NAT }] },
  ],
  problems: [], renames: [], maps: [], inline: [], aliases: [],
};
const decls = declsByName(types);
const at = "payments.ts";
const v = (name: string): Value => ({ v: "var", name, at });
const make = (type: K, tag: string | undefined, fields: Record<string, Value> = {}): Value => ({ v: "make", type, tag, fields: new Map(Object.entries(fields)), at });
const lit = (k: K, value: string | number | boolean): Value => ({ v: "lit", k, value, at });
const pair = (...items: Value[]): Value => ({ v: "tuple", items, k: PAIR, at });
const ret = (value: Value): Stmt => ({ s: "return", value, at });
const iff = (cond: Value, yes: Stmt[], no: Stmt[] = []): Stmt => ({ s: "if", cond, yes, no, at });
const call = (fn: string, ...args: Value[]): Value => ({ v: "call", fn, args, at });
const fn = (name: string, params: Record<string, K>, r: K, ...body: Stmt[]): HostFn => ({ id: name, name, doc: [], at, params: Object.entries(params).map(([n, k]) => ({ name: n, k })), ret: r, body });
const fns = (...list: HostFn[]) => new Map(list.map((f) => [f.id, f]));

/** `value`, run once with `vars` in scope. */
const evalHost = (byId: ReadonlyMap<string, HostFn>, types: ReadonlyMap<string, Decl>, value: Value, vars: ReadonlyMap<string, unknown>): HostRun =>
  hostProgram(byId, types).evaluate(hostValue(value, [...vars.keys()], types), [...vars.values()]);

const step = fn("step", { state: STATE, event: EVENT }, STATE, {
  s: "branch", on: "state", at, otherwise: [],
  arms: [
    { tags: ["pending"], body: [{ s: "branch", on: "event", at, otherwise: [], arms: [
      { tags: ["pay"], body: [ret(make(STATE, "paid", { amountCents: { v: "field", of: v("event"), field: "amountCents", at } }))] },
      { tags: ["refund"], body: [ret(v("state"))] },
      { tags: ["decline"], body: [ret(make(STATE, "failed"))] },
    ] }] },
    { tags: ["paid"], body: [
      { s: "branch", on: "event", at, otherwise: [], arms: [{ tags: ["refund"], body: [ret(make(STATE, "refunded", { amountCents: { v: "field", of: v("state"), field: "amountCents", at } }))] }] },
      ret(v("state")),
    ] },
    { tags: ["refunded", "failed"], body: [ret(v("state"))] },
  ],
});

describe("host IR, run in TypeScript", () => {
  test("step gives what the app's function gives on all 12 state and event pairs", () => {
    const pending = { status: "pending" };
    const paid = { status: "paid", amountCents: 7 };
    const refunded = { status: "refunded", amountCents: 7 };
    const failed = { status: "failed" };
    const pay = { type: "pay", amountCents: 5 };
    const refund = { type: "refund" };
    const decline = { type: "decline" };
    const expected: readonly (readonly [object, object, object])[] = [
      [pending, pay, { status: "paid", amountCents: 5 }], [pending, refund, pending], [pending, decline, failed],
      [paid, pay, paid], [paid, refund, refunded], [paid, decline, paid],
      [refunded, pay, refunded], [refunded, refund, refunded], [refunded, decline, refunded],
      [failed, pay, failed], [failed, refund, failed], [failed, decline, failed],
    ];
    for (const [state, event, next] of expected) expect(runHost(fns(step), decls, "step", [state, event])).toEqual({ kind: "value", value: next });
  });

  test("a law's sides are expressions over its variables", () => {
    const twice = call("step", call("step", make(STATE, "pending"), make(EVENT, "pay", { amountCents: v("a") })), make(EVENT, "pay", { amountCents: v("b") }));
    expect(evalHost(fns(step), decls, twice, new Map([["a", 3], ["b", 9]]))).toEqual({ kind: "value", value: { status: "paid", amountCents: 3 } });
  });

  test("a let, an if on it and a comparison", () => {
    const tier = fn("tier", { amount: NAT, limit: NAT }, STRING,
      { s: "let", name: "over", k: BOOL, value: { v: "op", op: "nat.gt", args: [v("amount"), v("limit")], at }, at },
      iff(v("over"), [ret(lit(STRING, "large"))]),
      ret(lit(STRING, "small")),
    );
    const of = (amount: number, limit: number) => runHost(fns(tier), decls, "tier", [amount, limit]);
    expect([of(5, 3), of(3, 5), of(3, 3)]).toEqual([{ kind: "value", value: "large" }, { kind: "value", value: "small" }, { kind: "value", value: "small" }]);
  });

  test("enums and tuples are spelled as the app spells them, and a bool is branched on", () => {
    const pick = fn("pick", { up: BOOL }, PAIR, { s: "branch", on: "up", at, arms: [{ tags: ["true"], body: [ret(pair(make(WAY, "a"), lit(NAT, 1)))] }], otherwise: [ret(pair(make(WAY, "b"), lit(NAT, 2)))] });
    expect(runHost(fns(pick), decls, "pick", [true])).toEqual({ kind: "value", value: ["a", 1] });
    expect(runHost(fns(pick), decls, "pick", [false])).toEqual({ kind: "value", value: ["b", 2] });
  });

  test("an element of a tuple is read by its position, and of anything else it is stuck", () => {
    const item = (of: Value, index: number): Value => ({ v: "item", of, index, at });
    const run = (value: Value) => evalHost(fns(), decls, value, new Map<string, unknown>([["pair", ["a", 7]], ["n", 7]]));
    expect([run(item(v("pair"), 0)), run(item(v("pair"), 1)), run(item(pair(make(WAY, "b"), v("n")), 0))]).toEqual(["a", 7, "b"].map((value) => ({ kind: "value", value })));
    expect(run(item(v("n"), 0))).toEqual({ kind: "stuck", why: "the tuple isn't an array (payments.ts)" });
    expect(run(make(PAIR, undefined, { 0: make(WAY, "a"), 1: v("n") }))).toEqual({ kind: "stuck", why: "Pair is a tuple, and it is built by field names" });
  });

  test("a call between two functions", () => {
    const small = fn("small", { n: NAT }, BOOL, ret({ v: "op", op: "nat.lt", args: [v("n"), lit(NAT, 10)], at }));
    const large = fn("large", { n: NAT }, BOOL, ret({ v: "op", op: "bool.not", args: [call("small", v("n"))], at }));
    expect(runHost(fns(small, large), decls, "large", [12])).toEqual({ kind: "value", value: true });
  });

  test("a value named inside an expression is computed once, and only the expression sees it", () => {
    const op = (name: "nat.add" | "nat.mul", ...args: Value[]): Value => ({ v: "op", op: name, args, at });
    const bind = (name: string, value: Value, body: Value): Value => ({ v: "bind", name, k: NAT, value, body, at });
    const run = (value: Value) => evalHost(fns(half), decls, value, new Map([["n", 3]]));
    // It takes a call of this for each place that reads it, so 40 doublings end only where each is computed once.
    const half = fn("half", { n: NAT }, NAT, ret(v("n")));
    const doubled = Array.from({ length: 40 }).reduce<Value>((x) => bind("x", call("half", x), op("nat.add", v("x"), v("x"))), v("n"));
    expect(run(doubled)).toEqual({ kind: "value", value: 3 * 2 ** 40 });
    expect(run(bind("a", op("nat.add", v("n"), lit(NAT, 1)), bind("b", op("nat.mul", v("a"), v("a")), op("nat.add", v("a"), v("b")))))).toEqual({ kind: "value", value: 20 });
    expect(run(op("nat.add", bind("a", v("n"), v("a")), v("a")))).toEqual({ kind: "stuck", why: "`a` isn't bound (payments.ts)" });
    expect(run(bind("a", v("a"), v("a")))).toEqual({ kind: "stuck", why: "`a` isn't bound (payments.ts)" });
  });

  test("`and` and `or` stop at the first part that settles them, as the host does", () => {
    const op = (name: "bool.and" | "bool.or" | "nat.gt" | "nat.sub", ...args: Value[]): Value => ({ v: "op", op: name, args, at });
    const above = op("nat.gt", v("n"), lit(NAT, 0));
    const again = (name: string) => call(name, op("nat.sub", v("n"), lit(NAT, 1)));
    const all = fn("all", { n: NAT }, BOOL, ret(op("bool.and", above, again("all"))));
    const some = fn("some", { n: NAT }, BOOL, ret(op("bool.or", { v: "op", op: "bool.not", args: [above], at }, again("some"))));
    expect(runHost(fns(all), decls, "all", [5])).toEqual({ kind: "value", value: false });
    expect(runHost(fns(some), decls, "some", [5])).toEqual({ kind: "value", value: true });
  });

  test("a list made from a count has its body for each number from 0, and none for 0", () => {
    const of = (count: number, body: Value, index?: string) => evalHost(fns(), decls, { v: "series", count: v("n"), ...(index !== undefined && { index }), to: NAT, body, at }, new Map([["n", count]]));
    const twice: Value = { v: "op", op: "nat.mul", args: [v("i"), lit(NAT, 2)], at };
    expect([of(3, twice, "i"), of(0, twice, "i"), of(2, v("n"))]).toEqual([[0, 2, 4], [], [2, 2]].map((value) => ({ kind: "value", value })));
    expect(of(1, v("i"))).toEqual({ kind: "stuck", why: "`i` isn't bound (payments.ts)" });
  });

  test("a path with no return is stuck", () => {
    const some = fn("some", { x: WAY }, NAT, { s: "branch", on: "x", at, otherwise: [], arms: [{ tags: ["a"], body: [ret(lit(NAT, 1))] }] });
    expect(runHost(fns(some), decls, "some", ["b"])).toEqual({ kind: "stuck", why: "some reaches its end without returning (payments.ts)" });
  });

  const set = (name: string, value: Value): Stmt => ({ s: "set", name, value, at });
  const each = (item: string, k: K, list: Value, ...body: Stmt[]): Stmt => ({ s: "each", item, k, list, body, at });
  const list = (k: K, ...items: Value[]): Value => ({ v: "list", k, items, at });
  const EVENTS: K = { k: "array", item: EVENT };
  const replay = fn("replay", { events: EVENTS, start: STATE }, STATE,
    { s: "let", name: "state", k: STATE, value: v("start"), at },
    each("e", EVENT, v("events"), set("state", call("step", v("state"), v("e")))),
    ret(v("state")),
  );
  const pay = make(EVENT, "pay", { amountCents: lit(NAT, 5) });
  const refund = make(EVENT, "refund");

  test("replay runs step over each event in order, past the call depth limit", () => {
    const of = (events: readonly object[]) => runHost(fns(step, replay), decls, "replay", [events, { status: "pending" }]);
    expect(of([])).toEqual({ kind: "value", value: { status: "pending" } });
    expect(of([{ type: "pay", amountCents: 5 }, { type: "refund" }])).toEqual({ kind: "value", value: { status: "refunded", amountCents: 5 } });
    expect(of(Array.from({ length: 100_000 }, () => ({ type: "pay", amountCents: 5 })))).toEqual({ kind: "value", value: { status: "paid", amountCents: 5 } });
  });

  test("a set inside an if inside a loop keeps its value for the next item and after the loop", () => {
    // How many events are `pay`, counted without arithmetic.
    const count = fn("count", { events: EVENTS }, STRING,
      { s: "let", name: "seen", k: STRING, value: lit(STRING, "none"), at },
      each("e", EVENT, v("events"),
        { s: "branch", on: "e", at, otherwise: [], arms: [{ tags: ["pay"], body: [
          iff({ v: "op", op: "string.eq", args: [v("seen"), lit(STRING, "none")], at }, [set("seen", lit(STRING, "one"))], [set("seen", lit(STRING, "many"))]),
        ] }] },
      ),
      ret(v("seen")),
    );
    const of = (...types: string[]) => runHost(fns(count), decls, "count", [types.map((type) => ({ type }))]);
    expect([of("refund"), of("pay", "refund"), of("pay", "refund", "pay")]).toEqual([{ kind: "value", value: "none" }, { kind: "value", value: "one" }, { kind: "value", value: "many" }]);
  });

  test("a return inside a loop ends the function", () => {
    const refunds = fn("refunds", { events: EVENTS }, BOOL,
      each("e", EVENT, v("events"), { s: "branch", on: "e", at, otherwise: [], arms: [{ tags: ["refund"], body: [ret(lit(BOOL, true))] }] }),
      ret(lit(BOOL, false)),
    );
    const of = (...types: string[]) => runHost(fns(refunds), decls, "refunds", [types.map((type) => ({ type }))]);
    expect([of(), of("pay", "decline"), of("pay", "refund", "pay")]).toEqual([{ kind: "value", value: false }, { kind: "value", value: false }, { kind: "value", value: true }]);
  });

  describe("leaving a round of a loop, or the loop", () => {
    const NATS: K = { k: "array", item: NAT };
    const next: Stmt = { s: "continue", at };
    const stop: Stmt = { s: "break", at };
    const op = (name: OpName, ...args: Value[]): Value => ({ v: "op", op: name, args, at });
    const add = set("n", op("nat.add", v("n"), v("x")));
    const is = (n: number) => op("nat.eq", v("x"), lit(NAT, n));
    const run = (xs: readonly number[], ...body: Stmt[]) => runHost(fns(fn("f", { xs: NATS }, NAT, { s: "let", name: "n", k: NAT, value: lit(NAT, 0), at }, ...body)), decls, "f", [xs]);

    test("a `continue` goes on with the next item, and a `break` with what follows the loop; both keep what was set", () => {
      expect(run([1, 0, 2], each("x", NAT, v("xs"), add, iff(is(0), [next]), add), ret(v("n")))).toEqual({ kind: "value", value: 6 });
      expect(run([1, 5, 2], each("x", NAT, v("xs"), iff(is(5), [add, stop]), add), ret(v("n")))).toEqual({ kind: "value", value: 6 });
    });

    test("each is of the nearest loop", () => {
      const inner = each("y", NAT, v("xs"), iff(op("nat.eq", v("x"), v("y")), [stop]), add);
      // Each item is added once for every item before it.
      expect(run([1, 2, 3], each("x", NAT, v("xs"), inner), ret(v("n")))).toEqual({ kind: "value", value: 8 });
    });

    test("an item's position counts the rounds a `continue` ends too, and ends with the loop", () => {
      const placed = (...body: Stmt[]) => (xs: readonly number[], ...after: Stmt[]) =>
        runHost(fns(fn("f", { xs: { k: "array", item: NAT } }, NAT, { s: "let", name: "last", k: NAT, value: lit(NAT, 9), at }, { s: "each", item: "x", index: "i", k: NAT, list: v("xs"), body, at }, ...after, ret(v("last")))), decls, "f", [xs]);
      const last = placed(iff({ v: "op", op: "nat.eq", args: [v("x"), lit(NAT, 0)], at }, [next]), set("last", v("i")));
      expect([last([]), last([0]), last([4, 0, 6, 0])]).toEqual([9, 9, 2].map((value) => ({ kind: "value", value })));
      expect(last([4], ret(v("i")))).toEqual({ kind: "stuck", why: "`i` isn't bound (payments.ts)" });
    });

    test("each is stuck outside a loop", () => {
      expect(run([], stop)).toEqual({ kind: "stuck", why: "f has a `break` outside a loop (payments.ts)" });
      expect(run([], iff(lit(BOOL, true), [next]))).toEqual({ kind: "stuck", why: "f has a `continue` outside a loop (payments.ts)" });
    });
  });

  describe("counted loops", () => {
    const op = (name: OpName, ...args: Value[]): Value => ({ v: "op", op: name, args, at });
    const count = (index: string, from: Value, to: Value, ...body: Stmt[]): Stmt => ({ s: "count", index, from, to, body, at });
    const add = (by: Value): Stmt => set("total", op("nat.add", v("total"), by));
    const run = (a: number, b: number, ...body: Stmt[]) => runHost(fns(fn("f", { a: NAT, b: NAT }, NAT, { s: "let", name: "total", k: NAT, value: lit(NAT, 0), at }, ...body, ret(v("total")))), decls, "f", [a, b]);

    test("the index goes from `from` up to but not including `to`", () => {
      const sum = (a: number, b: number) => run(a, b, count("i", v("a"), v("b"), add(v("i"))));
      expect([sum(2, 5), sum(5, 5), sum(5, 2), sum(0, 100_000)]).toEqual([9, 0, 0, 4_999_950_000].map((value) => ({ kind: "value", value })));
    });

    test("`to` is computed once, before the loop, and the index ends with it", () => {
      expect(run(0, 3, count("i", v("a"), v("b"), set("b", lit(NAT, 9)), add(v("b"))))).toEqual({ kind: "value", value: 27 });
      expect(run(0, 3, count("i", v("a"), v("b")), add(v("i")))).toEqual({ kind: "stuck", why: "`i` isn't bound (payments.ts)" });
    });

    test("a `return`, `break` and `continue` do what they do in a loop over a list", () => {
      const is = (n: number) => op("nat.eq", v("i"), lit(NAT, n));
      const until = (jump: Stmt) => run(0, 5, count("i", v("a"), v("b"), iff(is(2), [jump]), add(v("i"))));
      expect([until(ret(lit(NAT, 50))), until({ s: "break", at }), until({ s: "continue", at })]).toEqual([50, 1, 8].map((value) => ({ kind: "value", value })));
    });
  });

  test("lists joined together are one array, and a part that isn't one is stuck", () => {
    const joined = (...parts: Value[]) => evalHost(fns(), decls, { v: "join", k: NAT, parts, at }, new Map<string, unknown>([["xs", [1, 2]], ["x", 3]]));
    expect(joined(list(NAT, v("x")), v("xs"), list(NAT), v("xs"))).toEqual({ kind: "value", value: [3, 1, 2, 1, 2] });
    expect(joined()).toEqual({ kind: "value", value: [] });
    expect(joined(v("xs"), v("x"))).toEqual({ kind: "stuck", why: "a list joined to others isn't an array (payments.ts)" });
  });

  test("an item read by position is absent past the end, and part of a list ends with the list", () => {
    const nat = (n: number): Value => lit(NAT, n);
    const read = (value: Value) => evalHost(fns(), decls, value, new Map<string, unknown>([["xs", [4, 5, 6]], ["x", 3]]));
    const item = (index: number, list = v("xs")) => read({ v: "at", list, index: nat(index), at });
    const part = (from: number, to?: number) => read({ v: "slice", list: v("xs"), from: nat(from), ...(to !== undefined && { to: nat(to) }), at });
    expect([0, 2, 3, 2 ** 48 - 1].map((i) => item(i))).toEqual([4, 6, undefined, undefined].map((value) => ({ kind: "value", value })));
    expect([part(0), part(2), part(3), part(4), part(0, 0), part(0, 2), part(1, 2), part(1, 9)]).toEqual([[4, 5, 6], [6], [], [], [], [4, 5], [5], [5, 6]].map((value) => ({ kind: "value", value })));
    expect(item(0, v("x"))).toEqual({ kind: "stuck", why: "the list isn't an array (payments.ts)" });
  });

  test("a reversed list is a new one, and an absolute value is never below zero", () => {
    const xs = [4, 5, 6];
    const read = (value: Value) => evalHost(fns(), decls, value, new Map<string, unknown>([["xs", xs], ["one", [4]], ["none", []], ["x", 3]]));
    const reversed = (list: string) => read({ v: "reverse", list: v(list), at });
    expect(["xs", "one", "none"].map(reversed)).toEqual([[6, 5, 4], [4], []].map((value) => ({ kind: "value", value })));
    expect(xs).toEqual([4, 5, 6]);
    expect(reversed("x")).toEqual({ kind: "stuck", why: "the list isn't an array (payments.ts)" });
    const abs = (n: number) => read({ v: "op", op: "int.abs", args: [lit({ k: "num", bend: "Int" }, n)], at });
    expect([-3, 0, 3].map(abs)).toEqual([3, 0, 3].map((value) => ({ kind: "value", value })));
  });

  test("a sorted list is a new one, items its rule doesn't tell apart keep their order, and the two names are seen only in the rule", () => {
    const xs = [31, 12, 30, 11, 20];
    const read = (value: Value) => evalHost(fns(), decls, value, new Map<string, unknown>([["xs", xs], ["one", [4]], ["none", []], ["x", 3]]));
    const tens = (name: string): Value => ({ v: "op", op: "nat.div", args: [v(name), lit(NAT, 10)], at });
    const sorted = (list: string, op: OpName): Value => ({ v: "sort", list: v(list), first: "a", second: "b", k: NAT, body: { v: "op", op, args: [tens("a"), tens("b")], at }, at });
    expect([read(sorted("xs", "nat.le")), read(sorted("xs", "nat.ge")), read(sorted("one", "nat.le")), read(sorted("none", "nat.le"))]).toEqual([[12, 11, 20, 31, 30], [31, 30, 20, 12, 11], [4], []].map((value) => ({ kind: "value", value })));
    expect(xs).toEqual([31, 12, 30, 11, 20]);
    expect(read(sorted("x", "nat.le"))).toEqual({ kind: "stuck", why: "the list isn't an array (payments.ts)" });
    expect(read({ v: "tuple", items: [sorted("xs", "nat.le"), v("a")], k: NAT, at })).toEqual({ kind: "stuck", why: "`a` isn't bound (payments.ts)" });
  });

  test("a list of lists flattened is one list of their items, and a number as text is its digits", () => {
    const read = (value: Value) => evalHost(fns(), decls, value, new Map<string, unknown>([["none", []], ["empty", [[], []]], ["two", [[1, 2], [3, 4]]], ["deep", [[[1], [2]], [[3]]]], ["xs", [1]], ["x", 3]]));
    const flat = (list: string) => read({ v: "flat", list: v(list), at });
    // Only one level is flattened.
    expect(["none", "empty", "two", "deep"].map(flat)).toEqual([[], [], [1, 2, 3, 4], [[1], [2], [3]]].map((value) => ({ kind: "value", value })));
    expect(flat("x")).toEqual({ kind: "stuck", why: "the list isn't an array (payments.ts)" });
    expect(flat("xs")).toEqual({ kind: "stuck", why: "an item of the list of lists isn't an array (payments.ts)" });
    const show = (name: OpName, k: K, n: number) => read({ v: "op", op: name, args: [lit(k, n)], at });
    expect([show("nat.show", NAT, 1_000_000), show("u32.show", { k: "num", bend: "U32" }, 0), show("int.show", { k: "num", bend: "Int" }, -12)]).toEqual(["1000000", "0", "-12"].map((value) => ({ kind: "value", value })));
  });

  test("a map lists its own keys and its values, and one of either shape does", () => {
    const vars = new Map<string, unknown>([["stock", { b: 2, a: 1, c: 1 }], ["sizes", new Map([["z", 4]])], ["none", {}], ["x", 3]]);
    const listed = (of: "keys" | "values", map: string) => evalHost(fns(), decls, { v: "listing", of, map: v(map), k: of === "keys" ? STRING : NAT, at }, vars);
    expect(["stock", "sizes", "none"].map((map) => listed("keys", map))).toEqual([["b", "a", "c"], ["z"], []].map((value) => ({ kind: "value", value })));
    expect(["stock", "sizes", "none"].map((map) => listed("values", map))).toEqual([[2, 1, 1], [4], []].map((value) => ({ kind: "value", value })));
    expect(listed("keys", "x")).toEqual({ kind: "stuck", why: "the value read as a map isn't one (payments.ts)" });
  });

  test("a map has only its own keys, and a built one is of its type's shape, a later entry winning", () => {
    const mapOf = (style: "record" | "map"): K => ({ k: "map", value: NAT, style, helper: "map_of" });
    const vars = new Map<string, unknown>([["stock", { a: 1, b: 2 }], ["sizes", new Map([["a", 1]])], ["x", 3]]);
    const run = (value: Value) => evalHost(fns(), decls, value, vars);
    const read = (map: string, key: string) => run({ v: "lookup", map: v(map), key: lit(STRING, key), at });
    const built = (style: "record" | "map", entries: [string, number][], base?: string) =>
      run({ v: "entries", k: mapOf(style), entries: entries.map(([key, n]) => ({ key: lit(STRING, key), value: lit(NAT, n) })), ...(base !== undefined && { base: v(base) }), at });
    const gives = (value: unknown): HostRun => ({ kind: "value", value });
    expect(["a", "c", "toString", "constructor", "__proto__"].map((key) => read("stock", key))).toEqual([1, undefined, undefined, undefined, undefined].map(gives));
    expect(["a", "size"].map((key) => read("sizes", key))).toEqual([1, undefined].map(gives));
    expect([built("record", []), built("record", [["a", 1], ["a", 2]]), built("record", [["b", 9], ["c", 3]], "stock")]).toEqual([{}, { a: 2 }, { a: 1, b: 9, c: 3 }].map(gives));
    expect([built("map", []), built("map", [["a", 5], ["b", 2]], "sizes")]).toEqual([new Map(), new Map([["a", 5], ["b", 2]])].map(gives));
    expect(vars.get("sizes")).toEqual(new Map([["a", 1]]));
    const own = built("record", [["__proto__", 1]]);
    expect(own.kind === "value" && Object.entries(own.value ?? {})).toEqual([["__proto__", 1]]);
    const named = ["__proto__", "toString", "constructor", "hasOwnProperty"];
    vars.set("named", Object.fromEntries(named.map((key, n) => [key, n])));
    expect(named.map((key) => read("named", key))).toEqual(named.map((_, n) => gives(n)));
    const copied = built("record", [["__proto__", 9]], "named");
    expect(copied.kind === "value" && Object.entries(copied.value ?? {})).toEqual([["__proto__", 9], ["toString", 1], ["constructor", 2], ["hasOwnProperty", 3]]);
    expect(run({ v: "listing", of: "keys", map: v("named"), k: STRING, at })).toEqual(gives(named));
    expect(read("x", "a")).toEqual({ kind: "stuck", why: "the value read as a map isn't one (payments.ts)" });
  });

  test("a list literal is an array of its items", () => {
    const paidThenRefunded = call("replay", list(EVENT, pay, refund), make(STATE, "pending"));
    expect(evalHost(fns(step, replay), decls, paidThenRefunded, new Map())).toEqual({ kind: "value", value: { status: "refunded", amountCents: 5 } });
  });

  test("an operation JavaScript throws a RangeError for is stuck, and any other error is thrown on", () => {
    const repeated = fn("repeated", { s: STRING, a: NAT, b: NAT }, STRING, ret({ v: "op", op: "string.repeat", args: [v("s"), { v: "op", op: "nat.sub", args: [v("a"), v("b")], at }], at }));
    const run = (...args: readonly unknown[]) => runHost(fns(repeated), decls, "repeated", args);
    expect(run("ab", 3, 1)).toEqual({ kind: "value", value: "abab" });
    // The engine words the rest of the reason.
    for (const [a, b] of [[1, 3], [2 ** 48, 0]] as const) {
      const ended = run("ab", a, b);
      expect(ended.kind === "stuck" ? ended.why : ended.kind).toStartWith("`string.repeat` has no answer in JavaScript: ");
    }
    expect(() => run("ab", Symbol("a"), 1)).toThrow(TypeError);
  });

  test("a function calling itself forever is stuck", () => {
    const loop = fn("loop", { n: NAT }, NAT, ret(call("loop", v("n"))));
    expect(runHost(fns(loop), decls, "loop", [0])).toEqual({ kind: "stuck", why: "more than 10000 calls deep, at `loop`" });
  });

  describe("a field of any value, and a value picked by a condition: what the compiled Bend gives in translate.test.ts", () => {
    const ORDER: K = { k: "ref", name: "Order" };
    const SIZE: K = { k: "ref", name: "Size" };
    const TWO = { amount: NAT, limit: NAT };
    const field = (of: Value, name: string): Value => ({ v: "field", of, field: name, at });
    const pick = (cond: Value, yes: Value, no: Value): Value => ({ v: "pick", cond, yes, no, at });
    const op = (name: OpName, ...args: Value[]): Value => ({ v: "op", op: name, args, at });
    const order = (points: number, total: number) => ({ customer: { points }, total });
    const total = field(v("order"), "total");
    const points = field(field(v("order"), "customer"), "points");
    const over = op("nat.gt", v("amount"), v("limit"));
    const program = fns(
      fn("capped", { order: ORDER, limit: NAT }, ORDER, ret(make(ORDER, undefined, { customer: field(v("order"), "customer"), total: pick(op("nat.gt", total, v("limit")), v("limit"), total) }))),
      fn("cappedTotal", { order: ORDER, limit: NAT }, NAT, ret(field(call("capped", v("order"), v("limit")), "total"))),
      fn("points", { order: ORDER }, NAT, ret(points)),
      fn("size", TWO, SIZE, ret(pick(over, make(SIZE, "large"), make(SIZE, "small")))),
      fn("charge", { state: STATE, ...TWO }, NAT,
        { s: "let", name: "fee", k: NAT, value: pick(over, lit(NAT, 5), lit(NAT, 1)), at },
        { s: "branch", on: "state", at, otherwise: [], arms: [{ tags: ["paid"], body: [ret(op("nat.add", v("fee"), field(v("state"), "amountCents")))] }] },
        ret(v("fee")),
      ),
      fn("nested", { order: ORDER, ...TWO }, NAT, ret(pick(over, points, pick(op("nat.eq", points, lit(NAT, 0)), lit(NAT, 1), total)))),
    );
    const run = (name: string, ...args: unknown[]): unknown => {
      const got = runHost(program, decls, name, args);
      return got.kind === "value" ? got.value : got;
    };

    test("the same results", () => {
      expect(run("capped", order(4, 9), 5)).toEqual(order(4, 5));
      expect([run("cappedTotal", order(4, 9), 5), run("cappedTotal", order(4, 3), 5), run("points", order(4, 9))]).toEqual([5, 3, 4]);
      expect([run("size", 5, 3), run("size", 3, 5)]).toEqual(["large", "small"]);
      const paid = { status: "paid", amountCents: 7 };
      expect([run("charge", paid, 5, 3), run("charge", paid, 3, 5), run("charge", { status: "pending" }, 5, 3), run("charge", { status: "failed" }, 3, 5)]).toEqual([12, 8, 5, 1]);
      expect([run("nested", order(4, 9), 5, 3), run("nested", order(0, 9), 3, 5), run("nested", order(4, 9), 3, 5)]).toEqual([4, 1, 9]);
    });

    test("the side that isn't chosen isn't evaluated", () => {
      const either = (cond: boolean) => evalHost(program, decls, pick(lit(BOOL, cond), lit(NAT, 1), call("gone")), new Map());
      expect(either(true)).toEqual({ kind: "value", value: 1 });
      expect(either(false)).toEqual({ kind: "stuck", why: "no function `gone`" });
    });
  });

  test("a tag test as a value gives what the compiled Bend gives in translate.test.ts", () => {
    const ACTION: K = { k: "ref", name: "Action" };
    const SHIPMENT: K = { k: "ref", name: "Shipment" };
    const SIZE: K = { k: "ref", name: "Size" };
    const TWO = { amount: NAT, limit: NAT };
    const is = (of: Value, type: K, ...tags: string[]): Value => ({ v: "is", of, type, tags, at });
    const op = (name: OpName, ...args: Value[]): Value => ({ v: "op", op: name, args, at });
    const done = op("bool.or", is(v("state"), SHIPMENT, "shipped"), is(v("state"), SHIPMENT, "cancelled"));
    const program = fns(
      fn("allowed", { action: ACTION }, BOOL, ret(op("bool.not", is(v("action"), ACTION, "delete")))),
      fn("done", { state: SHIPMENT }, BOOL, ret(done)),
      fn("tier", TWO, SIZE, iff(op("nat.gt", v("amount"), v("limit")), [ret(make(SIZE, "large"))]), ret(make(SIZE, "small"))),
      fn("big", TWO, BOOL, iff(is(call("tier", v("amount"), v("limit")), SIZE, "large"), [ret(lit(BOOL, true))]), ret(lit(BOOL, false))),
      fn("fee", { state: SHIPMENT, ...TWO }, NAT, ret({ v: "pick", cond: done, yes: v("amount"), no: v("limit"), at })),
    );
    const run = (name: string, ...args: unknown[]): unknown => {
      const got = runHost(program, decls, name, args);
      return got.kind === "value" ? got.value : got;
    };
    const states = [{ status: "placed", total: 4 }, { status: "shipped", total: 4 }, { status: "cancelled" }];
    expect(["read", "edit", "delete"].map((action) => run("allowed", action))).toEqual([true, true, false]);
    expect(states.map((s) => run("done", s))).toEqual([false, true, true]);
    expect([run("big", 5, 3), run("big", 3, 5)]).toEqual([true, false]);
    expect(states.map((s) => run("fee", s, 5, 3))).toEqual([3, 5, 5]);
  });

  describe("a value computed from every item of a list", () => {
    const NATS: K = { k: "array", item: NAT };
    const op = (name: OpName, ...args: Value[]): Value => ({ v: "op", op: name, args, at });
    const above = (n: number): Value => op("nat.gt", v("x"), lit(NAT, n));
    const over = (how: "some" | "every" | "filter" | "find" | "findIndex", body: Value): Value => ({ v: "over", how, list: v("xs"), item: "x", k: NAT, body, at });
    const fold = (init: Value, body: Value): Value => ({ v: "over", how: "fold", list: v("xs"), item: "x", k: NAT, acc: "acc", init, to: NAT, body, at });
    const plusOne: Value = { v: "over", how: "map", list: v("xs"), item: "x", k: NAT, to: NAT, body: op("nat.add", v("x"), lit(NAT, 1)), at };
    const count: Value = { v: "over", how: "count", list: v("xs"), k: NAT, at };
    const run = (value: Value, xs: unknown): unknown => {
      const got = runHost(fns(fn("f", { xs: NATS }, NAT, ret(value))), decls, "f", [xs]);
      return got.kind === "value" ? got.value : got;
    };

    test("each of the eight, on no items and on a few", () => {
      // The last item counts most, so the order shows.
      const digits = fold(lit(NAT, 1), op("nat.add", op("nat.mul", v("acc"), lit(NAT, 10)), v("x")));
      const all = (xs: readonly number[]) => [over("some", above(4)), over("every", above(4)), over("filter", above(4)), over("find", above(4)), over("findIndex", above(4)), plusOne, digits, count].map((value) => run(value, xs));
      expect(all([])).toEqual([false, true, [], undefined, -1, [], 1, 0]);
      expect(all([3, 7, 5])).toEqual([true, false, [7, 5], 7, 1, [4, 8, 6], 1375, 3]);
      expect(all([5, 6])).toEqual([true, true, [5, 6], 5, 0, [6, 7], 156, 2]);
    });

    test("some, every, find and findIndex stop at the first item that settles them", () => {
      // The body calls a function that isn't there for every item past 1.
      const body = (first: boolean): Value => ({ v: "pick", cond: op("nat.eq", v("x"), lit(NAT, 1)), yes: lit(BOOL, first), no: call("gone"), at });
      expect([run(over("some", body(true)), [1, 2]), run(over("every", body(false)), [1, 2]), run(over("find", body(true)), [1, 2]), run(over("findIndex", body(true)), [1, 2])]).toEqual([true, false, 1, 0]);
      const gone = { kind: "stuck", why: "no function `gone`" };
      expect([run(over("some", body(false)), [1, 2]), run(over("every", body(true)), [1, 2]), run(over("find", body(false)), [1, 2]), run(over("findIndex", body(false)), [1, 2])]).toEqual([gone, gone, gone, gone]);
    });

    test("the item's position is seen in the body, from 0, and only there", () => {
      const first = op("nat.eq", v("i"), lit(NAT, 0));
      const late = op("nat.gt", v("i"), lit(NAT, 0));
      const placed = (how: "some" | "every" | "filter" | "find" | "findIndex", body: Value): Value => ({ v: "over", how, list: v("xs"), item: "x", index: "i", k: NAT, body, at });
      const places: Value = { v: "over", how: "map", list: v("xs"), item: "x", index: "i", k: NAT, to: NAT, body: v("i"), at };
      const sum: Value = { v: "over", how: "fold", list: v("xs"), item: "x", index: "i", k: NAT, acc: "acc", init: lit(NAT, 0), to: NAT, body: op("nat.add", v("acc"), v("i")), at };
      const all = (xs: readonly number[]) => [placed("some", late), placed("every", first), placed("filter", late), placed("find", late), placed("findIndex", late), places, sum].map((value) => run(value, xs));
      expect(all([])).toEqual([false, true, [], undefined, -1, [], 0]);
      expect(all([7])).toEqual([false, true, [], undefined, -1, [0], 0]);
      expect(all([7, 8, 9])).toEqual([true, false, [8, 9], 8, 1, [0, 1, 2], 3]);
      expect(run(op("bool.and", placed("some", first), first), [5])).toEqual({ kind: "stuck", why: "`i` isn't bound (payments.ts)" });
    });

    test("the item is seen only in the body, and a list that isn't an array is stuck", () => {
      expect(run(op("bool.and", over("some", above(1)), above(1)), [5])).toEqual({ kind: "stuck", why: "`x` isn't bound (payments.ts)" });
      expect(run(count, 5)).toEqual({ kind: "stuck", why: "the list isn't an array (payments.ts)" });
    });

    test("what a fold builds up is seen only in its body", () => {
      const unbound = { kind: "stuck", why: "`acc` isn't bound (payments.ts)" };
      expect(run(fold(v("acc"), v("x")), [5])).toEqual(unbound);
      expect(run(op("nat.add", fold(lit(NAT, 0), v("x")), v("acc")), [5])).toEqual(unbound);
    });
  });

  describe("optional values", () => {
    const optional = (style: "null" | "undefined" | "nullish"): K => ({ k: "maybe", inner: NAT, style });
    const or = (of: Value, none: Value): Value => ({ v: "when", of, name: "there", some: v("there"), none, at });
    const run = (f: HostFn, ...args: unknown[]): unknown => {
      const got = runHost(fns(f), decls, f.id, args);
      return got.kind === "value" ? got.value : got;
    };

    test("absent is what the type's style says, and either spelling is read as absent", () => {
      for (const [style, absent] of [["null", null], ["undefined", undefined], ["nullish", undefined]] as const) {
        const k = optional(style);
        const f = fn("f", { a: k }, k,
          { s: "branch", on: "a", at, otherwise: [], arms: [{ tags: ["none"], body: [ret({ v: "none", k, at })] }] },
          ret({ v: "some", k, value: { v: "op", op: "nat.add", args: [v("a"), lit(NAT, 1)], at }, at }));
        expect([run(f, undefined), run(f, null), run(f, 0)]).toEqual([absent, absent, 1]);
        const missing = fn("missing", { a: k }, BOOL, ret({ v: "is", of: v("a"), type: k, tags: ["none"], at }));
        expect([run(missing, undefined), run(missing, null), run(missing, 0)]).toEqual([true, true, false]);
      }
    });

    test("a fallback is evaluated only where the value is absent", () => {
      const f = fn("f", { a: optional("null") }, NAT, ret(or(v("a"), call("gone"))));
      expect([run(f, 0), run(f, null)]).toEqual([0, { kind: "stuck", why: "no function `gone`" }]);
      expect(run(fn("g", { a: optional("undefined") }, NAT, ret(or(v("a"), lit(NAT, 3)))), undefined)).toBe(3);
    });

    test("only the side for the value runs, and the inner value has its name only where it is present", () => {
      const next: Value = { v: "op", op: "nat.add", args: [v("there"), lit(NAT, 1)], at };
      const opens = (some: Value, none: Value): HostFn => fn("f", { a: optional("nullish") }, NAT, ret({ v: "when", of: v("a"), name: "there", some, none, at }));
      const f = opens(next, lit(NAT, 9));
      expect([run(f, 0), run(f, 4), run(f, null), run(f, undefined)]).toEqual([1, 5, 9, 9]);
      expect(run(opens(call("gone"), lit(NAT, 9)), null)).toBe(9);
      expect(run(opens(next, v("there")), null)).toEqual({ kind: "stuck", why: "`there` isn't bound (payments.ts)" });
    });
  });

  test("a value chosen by a union's case runs only its own side, with the value by its name", () => {
    const amount: Value = { v: "field", of: v("it"), field: "amountCents", at };
    const due = (arm: Value, otherwise: Value): HostFn => fn("due", { state: STATE }, NAT, ret({ v: "cases", on: v("state"), name: "it", type: STATE, arms: [{ tags: ["paid", "refunded"], value: arm }, { tags: ["paid", "failed"], value: lit(NAT, 2) }], otherwise, at }));
    const run = (f: HostFn, state: unknown) => runHost(fns(f), decls, f.id, [state]);
    const states = [{ status: "paid", amountCents: 7 }, { status: "refunded", amountCents: 9 }, { status: "failed" }, { status: "pending" }];
    expect(states.map((s) => run(due(amount, lit(NAT, 0)), s))).toEqual([7, 9, 2, 0].map((value) => ({ kind: "value", value })));
    expect(run(due(amount, call("gone")), states[0])).toEqual({ kind: "value", value: 7 });
    expect(run(due(call("gone"), lit(NAT, 0)), states[3])).toEqual({ kind: "value", value: 0 });
  });

  test("a value of an `either` is held bare, and told apart by its `typeof`", () => {
    const LABEL: K = { k: "ref", name: "Label" };
    const wrap = (is: "string" | "number", value: Value): Value => ({ v: "wrap", type: "Label", is, value, at });
    const next = fn("next", { label: LABEL }, LABEL, { s: "branch", on: "label", at, otherwise: [], arms: [{ tags: ["number"], body: [ret(wrap("number", { v: "op", op: "nat.add", args: [v("label"), lit(NAT, 1)], at }))] }] }, ret(wrap("string", v("label"))));
    expect([4, "4", ""].map((x) => runHost(fns(next), decls, "next", [x]))).toEqual([5, "4", ""].map((value) => ({ kind: "value", value })));
    const isText: Value = { v: "is", of: v("label"), type: LABEL, tags: ["string"], at };
    const size: Value = { v: "cases", on: v("label"), name: "it", type: LABEL, arms: [{ tags: ["string"], value: { v: "op", op: "string.length", args: [v("it")], at } }], otherwise: v("it"), at };
    const values = (x: unknown) => [isText, size].map((value) => evalHost(fns(), decls, value, new Map([["label", x]])));
    expect([values("home"), values(7)]).toEqual([[true, 4], [false, 7]].map((row) => row.map((value) => ({ kind: "value", value }))));
    expect(runHost(fns(fn("f", {}, LABEL, ret(make(LABEL, "string")))), decls, "f", [])).toEqual({ kind: "stuck", why: "Label is one of several plain values, and it is built by field names" });
  });

  test("an unknown function or variable is stuck", () => {
    expect(runHost(fns(), decls, "gone", [])).toEqual({ kind: "stuck", why: "no function `gone`" });
    expect(evalHost(fns(), decls, v("x"), new Map())).toEqual({ kind: "stuck", why: "`x` isn't bound (payments.ts)" });
  });
});

describe("a whole number JavaScript can't hold exactly", () => {
  const TOP = 2 ** 53 - 1;
  const lit = (value: number, k: K = NAT): Value => ({ v: "lit", k, value, at: "app.ts" });
  const run = (op: OpName, a: Value, b: Value): HostRun => evalHost(new Map(), new Map(), { v: "op", op, args: [a, b], at: "app.ts" }, new Map());

  test("ends the run at the operation that gave it, on either side of 0, and the last exact one doesn't", () => {
    const INT: K = { k: "num", bend: "Int" };
    expect(run("nat.add", lit(TOP - 1), lit(1))).toEqual({ kind: "value", value: TOP });
    expect(run("nat.add", lit(TOP), lit(1))).toEqual({ kind: "inexact", why: "`nat.add` gave 9007199254740992, past 2^53 - 1 (app.ts)" });
    expect(run("int.sub", lit(-TOP, INT), lit(1, INT))).toEqual({ kind: "inexact", why: "`int.sub` gave -9007199254740992, past 2^53 - 1 (app.ts)" });
  });
});

describe("calls deeper than the JavaScript stack has room for", () => {
  const op = (name: OpName, ...args: Value[]): Value => ({ v: "op", op: name, args, at });
  const less = op("nat.sub", v("n"), lit(NAT, 1));
  const zero = op("nat.eq", v("n"), lit(NAT, 0));
  const run = (f: HostFn, n: number, ...others: HostFn[]) => runHost(fns(f, ...others), decls, f.id, [n]);

  test("a function calls itself up to the limit, and one call more is stuck, however deep its code nests", () => {
    // `n` added to the answer for one less, inside as many additions of 0 as `padding`.
    const sum = (padding: number): HostFn => fn("sum", { n: NAT }, NAT, iff(zero, [ret(lit(NAT, 0))]), ret(Array.from({ length: padding }).reduce<Value>((x) => op("nat.add", x, lit(NAT, 0)), op("nat.add", v("n"), call("sum", less)))));
    for (const padding of [0, 5, 60, 1200]) {
      expect(run(sum(padding), 10_000)).toEqual({ kind: "value", value: 50_005_000 });
      expect(run(sum(padding), 10_001)).toEqual({ kind: "stuck", why: "more than 10000 calls deep, at `sum`" });
    }
  });

  test("each call of a function that makes several gets its own answer, in a loop and beside others", () => {
    const twice = fn("twice", { n: NAT }, NAT, ret(op("nat.add", v("n"), v("n"))));
    // At every depth: twice each of 0, 1 and 2, which are 6 in all, then the answer for one less, then twice `n`.
    const f = fn("f", { n: NAT }, NAT,
      iff(zero, [ret(lit(NAT, 0))]),
      { s: "let", name: "total", k: NAT, value: lit(NAT, 0), at },
      { s: "count", index: "i", from: lit(NAT, 0), to: lit(NAT, 3), body: [{ s: "set", name: "total", value: op("nat.add", v("total"), call("twice", v("i"))), at }], at },
      ret(op("nat.sub", op("nat.add", op("nat.add", v("total"), call("f", less)), call("twice", v("n"))), v("n"))),
    );
    for (const n of [1, 90, 1000, 5000]) expect(run(f, n, twice)).toEqual({ kind: "value", value: 6 * n + (n * (n + 1)) / 2 });
  });
});

describe("a program", () => {
  const op = (name: OpName, ...args: Value[]): Value => ({ v: "op", op: name, args, at });
  const small = fn("small", { n: NAT }, BOOL, ret(op("nat.lt", v("n"), lit(NAT, 10))));
  const name = fn("name", { n: NAT }, STRING, ret({ v: "pick", cond: call("small", v("n")), yes: lit(STRING, "small"), no: call("other", v("n")), at }));
  const other = fn("other", { n: NAT }, STRING, ret(lit(STRING, "large")));
  const program = hostProgram(fns(small, name, other), decls);

  test("with another function in place of one of its own is another program, and the first stays as it was", () => {
    const never = program.with({ ...small, body: [ret(lit(BOOL, false))] });
    expect([program.run("name", [3]), never.run("name", [3]), program.run("name", [3])]).toEqual(["small", "large", "small"].map((value) => ({ kind: "value", value })));
    const sides = hostValue(op("string.eq", call("name", v("a")), v("b")), ["b", "a"], decls);
    expect([program, never].map((p) => p.evaluate(sides, ["small", 3]))).toEqual([true, false].map((value) => ({ kind: "value", value })));
  });

  test("tells the functions a run calls, and only those", () => {
    const seen: string[] = [];
    const noted = program.noting((id) => seen.push(id));
    noted.run("name", [3]);
    expect(seen).toEqual(["name", "small"]);
    seen.length = 0;
    noted.run("name", [30]);
    expect(seen).toEqual(["name", "small", "other"]);
  });

  test("gives the numbers and strings a function and those it calls are written with", () => {
    expect(program.literals("name")).toEqual(new Set(["small", "large", 10]));
    expect(program.literals("other")).toEqual(new Set(["large"]));
    expect(program.literals("gone")).toEqual(new Set());
  });

  test("what a branch finds inside its variable is gone in the next round of a loop", () => {
    const MAYBE: K = { k: "maybe", inner: NAT, style: "null" };
    const last = fn("last", { xs: { k: "array", item: MAYBE } }, NAT,
      { s: "let", name: "last", k: NAT, value: lit(NAT, 0), at },
      { s: "each", item: "x", k: MAYBE, list: v("xs"), at, body: [{ s: "branch", on: "x", at, arms: [{ tags: ["none"], body: [] }], otherwise: [] }, { s: "set", name: "last", value: v("x present"), at }] },
      ret(v("last")),
    );
    const run = (...xs: (number | null)[]) => runHost(fns(last), decls, "last", [xs]);
    expect(run(4, 7)).toEqual({ kind: "value", value: 7 });
    expect(run(4, null)).toEqual({ kind: "stuck", why: "`x present` isn't bound (payments.ts)" });
  });
});
