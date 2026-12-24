// Mutants of a host function: each is one change, none gives what the function already gave, and
// every one is still a function Bend accepts.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { declsByName, emitBend, emitTranslatedModule, lowerFunctions, compileModule, type HostFn, type K, type Stmt, type TypeSet, type Value } from "../src/index.ts";
import { nodeBend, nodeFiles } from "../src/host.ts";
import { mutantsOf, type Mutant } from "../src/mutate.ts";
import type { OpName } from "../src/ops.ts";
import { runHost } from "../src/run-host.ts";

const T = { timeout: 600_000 };
const NAT: K = { k: "num", bend: "Nat" };
const BOOL: K = { k: "bool" };
const STATE: K = { k: "ref", name: "PaymentState" };
const EVENT: K = { k: "ref", name: "PaymentEvent" };
const SIZE: K = { k: "ref", name: "Size" };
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
    { kind: "enum", name: "Size", bendName: "Size", tsExpr: "App.Size", values: [{ value: "large", ctor: "Large" }, { value: "small", ctor: "Small" }] },
    { kind: "either", name: "Label", bendName: "Label", tsExpr: "App.Label", cases: [{ is: "string", ctor: "LabelString", type: { k: "string" } }, { is: "number", ctor: "LabelNumber", type: NAT }] },
    { kind: "tuple", name: "Span", bendName: "Span", tsExpr: "App.Span", ctor: "Span", items: [NAT, NAT] },
  ],
  problems: [], renames: [], maps: [], inline: [], aliases: [],
};
const decls = declsByName(types);
const at = "payments.ts";
const v = (name: string): Value => ({ v: "var", name, at });
const field = (of: string): Value => ({ v: "field", of: v(of), field: "amountCents", at });
const make = (type: K, tag: string, fields: Record<string, Value> = {}): Value => ({ v: "make", type, tag, fields: new Map(Object.entries(fields)), at });
const bool = (value: boolean): Value => ({ v: "lit", k: BOOL, value, at });
const ret = (value: Value, line = at): Stmt => ({ s: "return", value, at: line });
const on = (name: string, arms: Record<string, Stmt[]>, otherwise: Stmt[] = []): Stmt => ({ s: "branch", on: name, at, otherwise, arms: Object.entries(arms).map(([tags, body]) => ({ tags: tags.split(" "), body })) });
const fn = (name: string, params: Record<string, K>, r: K, ...body: Stmt[]): HostFn => ({ id: name, name, doc: [], at, params: Object.entries(params).map(([n, k]) => ({ name: n, k })), ret: r, body });

/** `step`, as translate.test.ts builds it, with each of its returns given. */
const returns = {
  pay: make(STATE, "paid", { amountCents: field("event") }),
  refund: v("state"),
  decline: make(STATE, "failed"),
  paidRefund: make(STATE, "refunded", { amountCents: field("state") }),
  paidOther: v("state"),
  done: v("state"),
};
const stepWith = (r: typeof returns): HostFn => ({
  id: "payments.ts#step", name: "step", doc: ["What one event does to a payment."], at,
  params: [{ name: "state", k: STATE }, { name: "event", k: EVENT }], ret: STATE,
  body: [on("state", {
    pending: [on("event", { pay: [ret(r.pay, "payments.ts:4")], refund: [ret(r.refund, "payments.ts:5")], decline: [ret(r.decline, "payments.ts:6")] })],
    paid: [on("event", { refund: [ret(r.paidRefund, "payments.ts:8")] }), ret(r.paidOther, "payments.ts:9")],
    "refunded failed": [ret(r.done, "payments.ts:10")],
  })],
});
const step = stepWith(returns);

/** The problems lowering finds in `mutants`, and what Bend says when it refuses the module they lower to. */
async function refused(mutants: readonly Mutant[], called: readonly HostFn[] = []): Promise<readonly unknown[]> {
  const fns = mutants.map((m, i): HostFn => ({ ...m.fn, id: `m${i}`, name: `m${i}` }));
  const all = [...called, ...fns];
  const { defs, problems } = lowerFunctions(all, decls, (id) => all.find((f) => f.id === id)?.name);
  if (problems.length) return problems;
  const dir = mkdtempSync(join(tmpdir(), "bend-bridge-mutate-"));
  writeFileSync(join(dir, "types.bend"), emitBend(types, "types.ts"));
  writeFileSync(join(dir, "m.bend"), emitTranslatedModule(defs, "x.ts", { types: "./types.bend", int: undefined, lemmas: undefined }));
  const compiled = await compileModule(nodeFiles(process.platform), nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform }).run, join(dir, "m.bend"));
  return compiled.ok ? [] : [compiled.output];
}

const changes = (f: HostFn): readonly string[] => mutantsOf(f, decls).map((m) => m.change);

test("a copy of what an optional was narrowed to keeps that value once the optional is set, so the two are different returns", () => {
  const MAYBE: K = { k: "maybe", inner: NAT, style: "undefined" };
  const absent = on("u", { none: [ret({ v: "lit", k: NAT, value: 0, at })] });
  const kept = fn("kept", { u: MAYBE, second: MAYBE }, NAT, absent, { s: "let", name: "held", k: NAT, value: v("u"), at }, { s: "set", name: "u", value: v("second"), at }, absent, ret(v("held")));
  expect(changes(kept)).toContain("returns u where it returned held");
});

describe("mutants of `step`", () => {
  const mutants = mutantsOf(step, decls);

  test("one for each other value a return could give, in source order", () => {
    expect(mutants).toHaveLength(16);
    expect(mutants[1]).toEqual({ fn: stepWith({ ...returns, pay: make(STATE, "refunded", { amountCents: field("event") }) }), at: "payments.ts:4", change: 'returns { status: "refunded", ... } where it returned { status: "paid", ... }' });
    expect(mutants[6]).toEqual({ fn: stepWith({ ...returns, decline: v("state") }), at: "payments.ts:6", change: 'returns state where it returned { status: "failed" }' });
    expect(mutants[12]).toEqual({ fn: stepWith({ ...returns, paidOther: make(STATE, "refunded", { amountCents: field("state") }) }), at: "payments.ts:9", change: 'returns { status: "refunded", ... } where it returned state' });
    expect(mutantsOf(step, decls)).toEqual(mutants);
  });

  test("none is the original, in its code or in what it does", () => {
    for (const m of mutants) expect(m.fn).not.toEqual(step);
    const states = [{ status: "pending" }, { status: "paid", amountCents: 1 }, { status: "refunded", amountCents: 1 }, { status: "failed" }];
    const events = [{ type: "pay", amountCents: 2 }, { type: "refund" }, { type: "decline" }];
    const answers = (f: HostFn) => states.flatMap((s) => events.map((e) => runHost(new Map([[f.id, f]]), decls, f.id, [s, e])));
    const original = answers(step);
    expect(mutants.filter((m) => Bun.deepEquals(answers(m.fn), original)).map((m) => m.change)).toEqual([]);
  });

  test("each lowers and Bend accepts it", async () => {
    expect(await refused(mutants)).toEqual([]);
  }, T);
});

describe("mutants of the other shapes", () => {
  const over: Value = { v: "op", op: "nat.gt", args: [v("amount"), v("limit")], at };
  const iff = (cond: Value, yes: Stmt[], no: Stmt[] = []): Stmt => ({ s: "if", cond, yes, no, at });
  const size = fn("size", { amount: NAT, limit: NAT }, SIZE, iff(over, [ret(make(SIZE, "large"))]), ret(make(SIZE, "small")));
  const flag = fn("flag", { on: BOOL }, BOOL, iff(v("on"), [ret(bool(true))]), ret(bool(false)));
  const guard = fn("guard", { state: STATE }, STATE, on("state", { paid: [] }, [ret(v("state"))]), ret(make(STATE, "refunded", { amountCents: field("state") })));

  test("an `if` swaps its sides, and an enum value becomes each other one", () => {
    expect(changes(size)).toEqual(["takes the other side of the if", 'returns "small" where it returned "large"', 'returns "large" where it returned "small"']);
    expect(mutantsOf(size, decls)[0]?.fn.body[0]).toEqual(iff(over, [], [ret(make(SIZE, "large"))]));
  });

  test("a boolean literal is flipped, and a parameter that can only be that literal is no change", () => {
    expect(changes(flag)).toEqual(["takes the other side of the if", "returns false where it returned true", "returns true where it returned false"]);
  });

  test("after a guard, what is left of the variable decides the changes, and its fields fill them", () => {
    expect(changes(guard)).toEqual([
      'returns { status: "pending" } where it returned state',
      'returns { status: "failed" } where it returned state',
      'returns { status: "pending" } where it returned { status: "refunded", ... }',
      'returns { status: "paid", ... } where it returned { status: "refunded", ... }',
      'returns { status: "failed" } where it returned { status: "refunded", ... }',
      'returns state where it returned { status: "refunded", ... }',
    ]);
  });

  test("an alias is the variable it was bound to", () => {
    const alias = fn("alias", { state: STATE }, STATE, { s: "let", name: "s", k: STATE, value: v("state"), at }, ret(v("s")));
    expect(changes(alias)).toEqual(['returns { status: "pending" } where it returned s', 'returns { status: "failed" } where it returned s']);
  });

  test("a parameter the return only rebuilds is no change", () => {
    const same = fn("same", { state: STATE }, STATE, on("state", { paid: [ret(make(STATE, "paid", { amountCents: field("state") }))] }, [ret(v("state"))]));
    expect(changes(same).filter((c) => c.startsWith("returns state"))).toEqual([]);
  });

  const pick = (cond: Value, yes: Value, no: Value): Value => ({ v: "pick", cond, yes, no, at });
  const picked = fn("picked", { amount: NAT, limit: NAT }, SIZE, ret(pick(over, make(SIZE, "large"), make(SIZE, "small"))));
  const inField = fn("inField", { amount: NAT, limit: NAT }, STATE, { s: "let", name: "fee", k: NAT, value: pick(over, v("amount"), v("limit")), at }, ret(make(STATE, "paid", { amountCents: pick(over, v("fee"), v("limit")) })));

  test("a returned `pick` swaps its sides, and each side is a returned value", () => {
    expect(changes(picked)).toEqual(["picks the other side of the condition", 'returns "small" where it returned "large"', 'returns "large" where it returned "small"']);
    expect(mutantsOf(picked, decls)[0]?.fn.body).toEqual([ret(pick(over, make(SIZE, "small"), make(SIZE, "large")))]);
  });

  test("a `pick` anywhere in a value swaps its sides once, unless they are the same", () => {
    expect(changes(inField).filter((c) => c.startsWith("picks"))).toHaveLength(2);
    expect(changes(fn("same", { amount: NAT, limit: NAT }, SIZE, ret(pick(over, make(SIZE, "large"), make(SIZE, "large"))))).filter((c) => c.startsWith("picks"))).toEqual([]);
  });

  const isPaid: Value = { v: "is", of: v("state"), type: STATE, tags: ["paid"], at };
  const not = (x: Value): Value => ({ v: "op", op: "bool.not", args: [x], at });
  const unpaid = fn("unpaid", { state: STATE }, BOOL, ret(not(isPaid)));
  const settled = fn("settled", { state: STATE }, STATE, iff(isPaid, [ret(v("state"))]), ret(pick(not(isPaid), v("state"), make(STATE, "failed"))));

  test("a tag test is negated, once, wherever it is", () => {
    expect(mutantsOf(unpaid, decls)).toEqual([{ fn: { ...unpaid, body: [ret(not(not(isPaid)))] }, at, change: "tests for the other tags" }]);
    expect(changes(settled).filter((c) => c === "tests for the other tags")).toHaveLength(2);
  });

  test("a tag test narrows its variable on each side, and its fields still aren't read", () => {
    // `state` is paid in the `if`, so the amount a refunded one needs isn't known to be there.
    expect(changes(settled).filter((c) => c.endsWith("it returned state"))).toEqual([
      'returns { status: "pending" } where it returned state',
      'returns { status: "failed" } where it returned state',
      'returns { status: "pending" } where it returned state',
      'returns { status: "failed" } where it returned state',
    ]);
  });

  test("every one of them lowers and Bend accepts it", async () => {
    expect(await refused([size, flag, guard, picked, inField, unpaid, settled].flatMap((f) => mutantsOf(f, decls)))).toEqual([]);
  }, T);
});

describe("mutants of loops", () => {
  const events: K = { k: "array", item: EVENT };
  const call = (state: string): Value => ({ v: "call", fn: step.id, args: [v(state), v("e")], at });
  const set = (name: string, value: Value): Stmt => ({ s: "set", name, value, at });
  const each = (...body: Stmt[]): Stmt => ({ s: "each", item: "e", k: EVENT, list: v("events"), body, at });
  const local = (name: string, value: Value): Stmt => ({ s: "let", name, k: STATE, value, at });
  const replayWith = (...body: Stmt[]): HostFn => fn("replay", { events, start: STATE }, STATE, local("state", v("start")), each(...body), ret(v("state")));
  const replay = replayWith(set("state", call("state")));
  const anyRefund = fn("anyRefund", { events }, BOOL, each(on("e", { refund: [ret(bool(true))] })), ret(bool(false)));
  const kept = fn("kept", { state: STATE }, STATE, local("was", v("state")), set("state", make(STATE, "failed")), ret(v("was")));
  const stays = fn("stays", { state: STATE }, STATE, local("end", make(STATE, "failed")), set("end", make(STATE, "failed")), ret(v("end")));
  const moved = fn("moved", { events }, STATE, local("state", make(STATE, "pending")), each(set("state", make(STATE, "failed"))), ret(v("state")));

  test("a `set` of a call can be left out", () => {
    expect(changes(replay)[0]).toBe("leaves state unchanged where it was set");
    expect(mutantsOf(replay, decls)[0]?.fn).toEqual(replayWith(set("state", v("state"))));
  });

  test("a `return` inside a loop body is mutated", () => {
    expect(changes(anyRefund)).toEqual(["returns false where it returned true", "returns true where it returned false"]);
  });

  test("a local that went by a variable keeps the old value when the variable is set", () => {
    expect(changes(kept)).toContain("returns state where it returned was");
  });

  test("a `set` of what the local already is gives no mutant, and its case is known after it", () => {
    expect(changes(stays)).toEqual(['returns { status: "pending" } where it returned end', "returns state where it returned end"]);
  });

  test("after a loop, a local it sets can be what any number of passes left", () => {
    expect(changes(moved).filter((c) => c.startsWith("returns"))).toEqual([
      'returns { status: "pending" } where it returned state',
      'returns { status: "failed" } where it returned state',
    ]);
  });

  const next: Stmt = { s: "continue", at };
  const stop: Stmt = { s: "break", at };
  const untilRefund = (jump: Stmt): HostFn => fn("untilRefund", { events, start: STATE }, STATE, local("state", v("start")), each(on("e", { refund: [jump] }), set("state", call("state"))), ret(v("state")));
  // The state is failed after the loop only where the `break` or the `continue` left it so.
  const leaves = (jump: Stmt): HostFn => fn("leaves", { events }, STATE, local("state", make(STATE, "pending")), each(on("e", { pay: [set("state", make(STATE, "failed")), jump] }), set("state", make(STATE, "pending"))), ret(v("state")));

  test("a `break` gets one that goes on with the loop, and a `continue` none", () => {
    expect(mutantsOf(untilRefund(stop), decls)[0]).toEqual({ fn: untilRefund(next), at, change: "goes on with the loop where it stopped" });
    expect(changes(untilRefund(next))).toEqual(changes(untilRefund(stop)).slice(1));
  });

  test("after a loop, a local can be what a path that left early gave it", () => {
    for (const jump of [stop, next]) expect(changes(leaves(jump)).filter((c) => c.startsWith("returns"))).toEqual([
      'returns { status: "pending" } where it returned state',
      'returns { status: "failed" } where it returned state',
    ]);
  });

  test("lists joined together are changed only in their parts", () => {
    const events2 = (...parts: Value[]): HostFn => fn("more", { events, other: events }, events, ret({ v: "join", k: EVENT, parts, at }));
    expect(changes(events2(v("events"), v("other")))).toEqual(["returns events where it returned [ ... ]", "returns other where it returned [ ... ]"]);
    const picked: Value = { v: "pick", cond: bool(true), yes: v("events"), no: v("other"), at };
    expect(changes(events2(picked, v("other")))[0]).toBe("picks the other side of the condition");
  });

  test("an item read by position and part of a list are changed only in their parts", async () => {
    const index: Value = { v: "pick", cond: bool(true), yes: v("n"), no: v("m"), at };
    const swap = "picks the other side of the condition";
    const item: K = { k: "maybe", inner: EVENT, style: "undefined" };
    const itemAt = fn("itemAt", { events, n: NAT, m: NAT, other: item }, item, ret({ v: "at", list: v("events"), index, at }));
    const part = fn("part", { events, n: NAT, m: NAT }, events, ret({ v: "slice", list: v("events"), from: index, to: index, at }));
    expect(changes(itemAt)).toEqual([swap, "returns undefined where it returned an item read by position", "returns other where it returned an item read by position"]);
    expect(changes(part)).toEqual([swap, swap, "returns events where it returned part of a list"]);
    expect(await refused([itemAt, part].flatMap((f) => mutantsOf(f, decls)))).toEqual([]);
  }, T);

  test("a value read by key and a map are changed only in their parts", () => {
    const stock: K = { k: "map", value: EVENT, style: "record", helper: "map_of" };
    const text: K = { k: "string" };
    const found: K = { k: "maybe", inner: EVENT, style: "undefined" };
    const swap = "picks the other side of the condition";
    const key: Value = { v: "pick", cond: bool(true), yes: v("a"), no: v("b"), at };
    const params = { stock, a: text, b: text, event: EVENT };
    const read = fn("read", { ...params, other: found }, found, ret({ v: "lookup", map: v("stock"), key, at }));
    const put = fn("put", params, stock, ret({ v: "entries", k: stock, base: v("stock"), entries: [{ key: v("a"), value: v("event") }, { key, value: v("event") }], at }));
    expect(changes(read)).toEqual([swap, "returns undefined where it returned a value read by key", "returns event where it returned a value read by key", "returns other where it returned a value read by key"]);
    expect(changes(put)).toEqual([swap, "returns stock where it returned a map"]);
    const [swapped] = mutantsOf(put, decls);
    expect(swapped?.fn.body).toEqual([ret({ v: "entries", k: stock, base: v("stock"), entries: [{ key: v("a"), value: v("event") }, { key: { ...key, yes: v("b"), no: v("a") }, value: v("event") }], at })]);
  });

  test("a tuple and a tuple's item are changed only in their parts, and one a parameter already is gets no change", async () => {
    const SPAN: K = { k: "ref", name: "Span" };
    const span = (...items: Value[]): Value => ({ v: "tuple", items, k: SPAN, at });
    const item = (of: Value, index: number): Value => ({ v: "item", of, index, at });
    const swap = "picks the other side of the condition";
    const picked: Value = { v: "pick", cond: bool(true), yes: v("n"), no: v("m"), at };
    const params = { span: SPAN, n: NAT, m: NAT };
    const built = fn("built", params, SPAN, ret(span(picked, v("m"))));
    const read = fn("read", params, NAT, ret(item(span(picked, v("m")), 0)));
    const turned = fn("turned", params, SPAN, ret(span(item(v("span"), 1), item(v("span"), 0))));
    const reset = fn("reset", params, SPAN, { s: "let", name: "end", k: SPAN, value: v("span"), at }, set("end", span(v("n"), v("m"))), ret(v("end")));
    expect(changes(built)).toEqual([swap, "returns span where it returned a tuple"]);
    expect(changes(read)).toEqual([swap, "returns n where it returned a tuple's item", "returns m where it returned a tuple's item"]);
    expect(changes(turned)).toEqual(["returns span where it returned a tuple"]);
    expect(changes(fn("same", params, SPAN, ret(span(item(v("span"), 0), item(v("span"), 1)))))).toEqual([]);
    expect(changes(reset)[0]).toBe("leaves end unchanged where it was set");
    expect(await refused([built, read, turned, reset].flatMap((f) => mutantsOf(f, decls)))).toEqual([]);
  }, T);

  const nat = (value: number): Value => ({ v: "lit", k: NAT, value, at });
  const oneMore: Value = { v: "op", op: "nat.add", args: [v("c"), nat(1)], at };
  const counting = (to: Value, value: Value = oneMore): HostFn =>
    fn("counting", { n: NAT }, NAT, { s: "let", name: "c", k: NAT, value: nat(0), at }, { s: "count", index: "i", from: nat(0), to, body: [set("c", value)], at }, ret(v("c")));

  test("a counted loop gets one that runs one round fewer, and its body is mutated too", () => {
    const [first] = mutantsOf(counting(v("n")), decls);
    expect(first).toEqual({ fn: counting({ v: "op", op: "nat.sub", args: [v("n"), nat(1)], at }), at, change: "stops one round early" });
    expect([0, 1, 5].map((n) => runHost(new Map([[first!.fn.id, first!.fn]]), decls, first!.fn.id, [n]))).toEqual([0, 0, 4].map((value) => ({ kind: "value", value })));
    expect(changes(counting(v("n"), { v: "call", fn: "more", args: [v("c")], at }))).toContain("leaves c unchanged where it was set");
  });

  test("an item's position isn't mutated, and a body that reads it is", () => {
    const events: K = { k: "array", item: EVENT };
    const set = (name: string, value: Value): Stmt => ({ s: "set", name, value, at });
    const placed = (value: Value): HostFn =>
      fn("placed", { events }, NAT, { s: "let", name: "c", k: NAT, value: nat(0), at }, { s: "each", item: "e", index: "i", k: EVENT, list: v("events"), body: [set("c", value)], at }, ret(v("c")));
    expect(mutantsOf(placed(v("i")), decls)).toEqual([]);
    const isFirst: Value = { v: "op", op: "nat.eq", args: [v("i"), nat(0)], at };
    const [only, ...others] = mutantsOf(placed({ v: "pick", cond: isFirst, yes: v("i"), no: v("c"), at }), decls);
    expect(only).toEqual({ fn: placed({ v: "pick", cond: isFirst, yes: v("c"), no: v("i"), at }), at, change: "picks the other side of the condition" });
    expect(others).toEqual([]);
    const some = (how: "some" | "every"): HostFn => fn("some", { events }, BOOL, ret({ v: "over", how, list: v("events"), item: "e", index: "i", k: EVENT, body: isFirst, at }));
    expect(mutantsOf(some("some"), decls)).toEqual([{ fn: some("every"), at, change: "asks for every item where it asked for some" }]);
  });

  test("each end of a counted loop is mutated in its own place", () => {
    const picked = (yes: number, no: number): Value => ({ v: "pick", cond: { v: "op", op: "nat.gt", args: [v("n"), nat(3)], at }, yes: nat(yes), no: nat(no), at });
    const ends = (from: Value, to: Value): HostFn => fn("ends", { n: NAT }, NAT, { s: "count", index: "i", from, to, body: [ret(v("i"))], at }, ret(nat(0)));
    const swaps = mutantsOf(ends(picked(1, 2), picked(3, 4)), decls).filter((m) => m.change === "picks the other side of the condition").map((m) => m.fn);
    expect(swaps).toEqual([ends(picked(2, 1), picked(3, 4)), ends(picked(1, 2), picked(4, 3))]);
  });

  test("every one of them lowers and Bend accepts it", async () => {
    expect(await refused([replay, anyRefund, kept, stays, moved, untilRefund(stop), leaves(stop), leaves(next), counting(v("n"))].flatMap((f) => mutantsOf(f, decls)), [step])).toEqual([]);
  }, T);
});

describe("mutants of a value computed from every item of a list", () => {
  const events: K = { k: "array", item: EVENT };
  const isPay: Value = { v: "is", of: v("e"), type: EVENT, tags: ["pay"], at };
  const not = (x: Value): Value => ({ v: "op", op: "bool.not", args: [x], at });
  const same: Value = { v: "op", op: "nat.eq", args: [v("limit"), v("limit")], at };
  const over = (how: "some" | "every" | "filter", body: Value): Value => ({ v: "over", how, list: v("events"), item: "e", k: EVENT, body, at });
  const ask = (how: "some" | "every", body = isPay): HostFn => fn(how, { events }, BOOL, ret(over(how, body)));
  const keep = (body: Value): HostFn => fn("keep", { events, limit: NAT }, events, ret(over("filter", body)));
  const sizes = fn("sizes", { events }, { k: "array", item: NAT }, ret({ v: "over", how: "map", list: v("events"), item: "e", k: EVENT, to: NAT, body: { v: "pick", cond: isPay, yes: { v: "lit", k: NAT, value: 1, at }, no: { v: "lit", k: NAT, value: 0, at }, at }, at }));
  const count = fn("count", { events }, NAT, ret({ v: "over", how: "count", list: v("events"), k: EVENT, at }));

  test("some and every swap for each other, and what the body tests is mutated too", () => {
    expect(mutantsOf(ask("some"), decls)).toEqual([
      { fn: { ...ask("some"), body: [ret(over("every", isPay))] }, at, change: "asks for every item where it asked for some" },
      { fn: { ...ask("some"), body: [ret(over("some", not(isPay)))] }, at, change: "tests for the other tags" },
    ]);
    expect(changes(ask("every"))).toEqual(["asks for some item where it asked for every", "tests for the other tags"]);
  });

  test("a filter keeps the other items, once even when its body is one tag test", () => {
    expect(mutantsOf(keep(same), decls)[0]).toEqual({ fn: keep(not(same)), at, change: "keeps the other items" });
    const others = mutantsOf(keep(isPay), decls).filter((m) => Bun.deepEquals(m.fn, keep(not(isPay))));
    expect(others.map((m) => m.change)).toEqual(["keeps the other items"]);
  });

  test("a find and a fold are changed in their bodies, and named in what is returned in their place", async () => {
    const found: K = { k: "maybe", inner: EVENT, style: "undefined" };
    const first = fn("first", { events }, found, ret({ v: "over", how: "find", list: v("events"), item: "e", k: EVENT, body: isPay, at }));
    expect(changes(first)).toEqual(["tests for the other tags", "returns undefined where it returned the first item that matches"]);
    const body: Value = { v: "pick", cond: isPay, yes: v("n"), no: v("limit"), at };
    const last = fn("last", { events, limit: NAT }, NAT, ret({ v: "over", how: "fold", list: v("events"), item: "e", k: EVENT, acc: "n", init: v("limit"), to: NAT, body, at }));
    expect(changes(last)).toEqual(["picks the other side of the condition", "tests for the other tags", "returns limit where it returned a value built up over a list"]);
    expect(await refused([first, last].flatMap((f) => mutantsOf(f, decls)))).toEqual([]);
  }, T);

  test("a position, an absolute value and a reversed list are changed inside, and named in what is returned in their place", () => {
    const INT: K = { k: "num", bend: "Int" };
    const where = fn("where", { events, other: INT }, INT, ret({ v: "over", how: "findIndex", list: v("events"), item: "e", k: EVENT, body: isPay, at }));
    expect(changes(where)).toEqual(["tests for the other tags", "returns other where it returned the position of the first match"]);
    const size = fn("size", { a: INT }, INT, ret({ v: "op", op: "int.abs", args: [v("a")], at }));
    expect(changes(size)).toEqual(["returns a where it returned an absolute value"]);
    const back = fn("back", { events }, events, ret({ v: "reverse", list: over("filter", isPay), at }));
    expect(changes(back)).toEqual(["keeps the other items", "returns events where it returned a list reversed"]);
    expect(runHost(new Map([[back.id, mutantsOf(back, decls)[0]!.fn]]), decls, back.id, [[{ type: "refund" }, { type: "pay", amountCents: 1 }, { type: "decline" }]])).toEqual({ kind: "value", value: [{ type: "decline" }, { type: "refund" }] });
  });

  test("a sort goes the other way, once even when its rule is one tag test, is changed inside, and is named in what is returned in its place", async () => {
    const sorted = (list: Value, body: Value): Value => ({ v: "sort", list, first: "e", second: "f", k: EVENT, body, at });
    const inOrder = (list: Value, body: Value) => fn("inOrder", { events, limit: NAT }, events, ret(sorted(list, body)));
    const back = "returns events where it returned a list sorted";
    expect(mutantsOf(inOrder(v("events"), isPay), decls)).toEqual([
      { fn: inOrder(v("events"), not(isPay)), at, change: "sorts the other way" },
      { fn: { ...inOrder(v("events"), isPay), body: [ret(v("events"))] }, at, change: back },
    ]);
    const rule: Value = { v: "pick", cond: isPay, yes: same, no: { v: "lit", k: BOOL, value: false, at }, at };
    const filtered = inOrder(over("filter", isPay), rule);
    expect(changes(filtered)).toEqual(["sorts the other way", "keeps the other items", "picks the other side of the condition", "tests for the other tags", back]);
    expect(await refused([inOrder(v("events"), isPay), filtered].flatMap((f) => mutantsOf(f, decls)))).toEqual([]);
  }, T);

  test("a number as text and a list of lists flattened are changed inside, and named in what is returned in their place", async () => {
    const TEXT: K = { k: "string" };
    const label = fn("label", { n: NAT, m: NAT, other: TEXT }, TEXT, ret({ v: "op", op: "nat.show", args: [{ v: "pick", cond: same, yes: v("n"), no: v("m"), at }], at }));
    expect(changes(label)).toEqual(["picks the other side of the condition", "returns other where it returned a number as text"]);
    const flat = fn("flat", { events, limit: NAT }, events, ret({ v: "flat", list: { v: "list", k: events, items: [v("events"), over("filter", isPay)], at }, at }));
    expect(changes(flat)).toEqual(["keeps the other items", "returns events where it returned a list of lists flattened"]);
    expect(await refused(mutantsOf(flat, decls))).toEqual([]);
  }, T);

  test("a map is changed in its body, and a count has nothing to change", () => {
    expect(changes(sizes)).toEqual(["picks the other side of the condition", "tests for the other tags"]);
    expect(changes(count)).toEqual([]);
  });

  test("every one of them lowers and Bend accepts it", async () => {
    expect(await refused([ask("some"), ask("every"), keep(same), keep(isPay), sizes].flatMap((f) => mutantsOf(f, decls)))).toEqual([]);
  }, T);
});

describe("mutants of a value chosen by a union's case", () => {
  const nat = (value: number): Value => ({ v: "lit", k: NAT, value, at });
  const cases = (arms: Record<string, Value>, otherwise: Value, of = v("state")): Value => ({ v: "cases", on: of, name: "it", type: STATE, arms: Object.entries(arms).map(([tags, value]) => ({ tags: tags.split(" "), value })), otherwise, at });
  const params = { state: STATE, limit: NAT };
  const due = (value: Value): HostFn => fn("due", params, NAT, ret(value));
  const flip = fn("flip", params, STATE, ret(cases({ paid: make(STATE, "refunded", { amountCents: field("it") }) }, v("it"))));
  const inside = fn("inside", params, NAT, ret({ v: "op", op: "nat.add", args: [cases({ paid: field("it"), failed: nat(1) }, nat(0)), v("limit")], at }));

  test("an arm gives what any other case does, and each side returns another value of its type", () => {
    expect(mutantsOf(due(cases({ paid: field("it") }, nat(0))), decls)).toEqual([
      { fn: due(cases({ paid: nat(0) }, nat(0))), at, change: 'takes "paid" as any other case' },
      { fn: due(cases({ paid: v("limit") }, nat(0))), at, change: "returns limit where it returned it.amountCents" },
      { fn: due(cases({ paid: field("it") }, v("limit"))), at, change: "returns limit where it returned 0" },
    ]);
    expect(changes(inside)).toEqual(['takes "paid" as any other case', 'takes "failed" as any other case', "returns limit where it returned a computed value"]);
    expect(changes(fn("some", { state: STATE }, { k: "maybe", inner: NAT, style: "undefined" }, ret({ v: "some", k: { k: "maybe", inner: NAT, style: "undefined" }, value: cases({ paid: field("it") }, nat(0)), at })))).toContain("returns undefined where it returned a choice by case");
  });

  test("an arm with the same value, or whose case lacks a field the other value reads, is left", () => {
    expect(mutantsOf(fn("same", { state: STATE }, NAT, ret(cases({ paid: nat(0) }, nat(0)))), decls)).toEqual([]);
    expect(changes(fn("other", { state: STATE }, NAT, ret(cases({ "pending failed": nat(0) }, field("it")))))).toEqual([]);
  });

  test("an arm whose other value is a parameter is changed to it once", () => {
    expect(changes(due(cases({ paid: field("it") }, v("limit"))))).toEqual(["returns limit where it returned it.amountCents"]);
  });

  test("every one of them lowers and Bend accepts it, and none does what the original does", async () => {
    const all = [due(cases({ paid: field("it") }, nat(0))), due(cases({ "pending failed": nat(3) }, field("it"))), flip, inside];
    expect(await refused(all.flatMap((f) => mutantsOf(f, decls)))).toEqual([]);
    const states = [{ status: "pending" }, { status: "paid", amountCents: 1 }, { status: "refunded", amountCents: 2 }, { status: "failed" }];
    const answers = (f: HostFn) => states.map((s) => runHost(new Map([[f.id, f]]), decls, f.id, [s, 5]));
    for (const f of all) expect(mutantsOf(f, decls).filter((m) => Bun.deepEquals(answers(m.fn), answers(f))).map((m) => m.change)).toEqual([]);
  }, T);
});

test("a value named inside an expression is changed where it is computed and where it is read, and is shown as what it gives", () => {
  const nat = (value: number): Value => ({ v: "lit", k: NAT, value, at });
  const op = (name: OpName, ...args: Value[]): Value => ({ v: "op", op: name, args, at });
  const larger: Value = { v: "pick", cond: op("nat.gt", v("a"), v("b")), yes: v("a"), no: v("b"), at };
  const squared = (value: Value, body: Value): HostFn => fn("squared", { a: NAT, b: NAT }, NAT, ret({ v: "bind", name: "most", k: NAT, value, body, at }));
  const body: Value = { v: "pick", cond: op("nat.gt", v("most"), nat(9)), yes: nat(9), no: op("nat.mul", v("most"), v("most")), at };
  const swapped = (x: Value): Value => (x.v === "pick" ? { ...x, yes: x.no, no: x.yes } : x);
  const found = mutantsOf(squared(larger, body), decls);
  expect(found.map((m) => m.fn)).toContainEqual(squared(swapped(larger), body));
  expect(found.map((m) => m.fn)).toContainEqual(squared(larger, swapped(body)));
  expect(found.map((m) => m.change)).toContain("returns a where it returned a value picked by a condition");
}, T);

describe("mutants of optional values", () => {
  const MAYBE_NAT: K = { k: "maybe", inner: NAT, style: "undefined" };
  const nat = (value: number): Value => ({ v: "lit", k: NAT, value, at });
  const some = (value: Value): Value => ({ v: "some", value, k: MAYBE_NAT, at });
  const none: Value = { v: "none", k: MAYBE_NAT, at };
  const or: Value = { v: "when", of: v("discount"), name: "there", some: v("there"), none: nat(0), at };
  const params = { discount: MAYBE_NAT, limit: NAT };
  const less = fn("less", params, SIZE, { s: "if", cond: { v: "op", op: "nat.gt", args: [or, v("limit")], at }, yes: [ret(make(SIZE, "large"))], no: [], at }, ret(make(SIZE, "small")));
  const capped = fn("capped", params, MAYBE_NAT, on("discount", { none: [ret(none)] }), ret(some(v("discount"))));
  const inner = fn("inner", params, NAT, on("discount", { none: [ret(nat(0))], some: [ret(nat(1))] }));
  const kept = fn("kept", params, MAYBE_NAT, { s: "let", name: "d", k: MAYBE_NAT, value: v("discount"), at }, on("d", { some: [{ s: "set", name: "d", value: some(v("limit")), at }] }), ret(v("d")));

  test("a value that falls back gets one that always gives its fallback", () => {
    expect(changes(less).filter((c) => c === "always uses the fallback")).toHaveLength(1);
    const fee = (value: Value): HostFn => fn("fee", { discount: MAYBE_NAT }, NAT, ret(value));
    expect(mutantsOf(fee(or), decls)).toEqual([{ fn: fee(nat(0)), at, change: "always uses the fallback" }]);
  });

  test("a value that opens an optional gets one that takes it as absent, unless both sides are the same", () => {
    const opens = (present: Value): Value => ({ v: "when", of: v("discount"), name: "there", some: present, none: nat(0), at });
    const fee = (value: Value): HostFn => fn("fee", { discount: MAYBE_NAT }, NAT, ret(value));
    expect(mutantsOf(fee(opens({ v: "op", op: "nat.add", args: [v("there"), nat(1)], at })), decls)).toEqual([{ fn: fee(nat(0)), at, change: "always takes the value as absent" }]);
    expect(mutantsOf(fee(opens(nat(0))), decls)).toEqual([]);
    expect(changes(fn("off", { limit: NAT, discount: MAYBE_NAT }, NAT, ret(opens(v("there")))))).toContain("returns limit where it returned a value that may be absent");
  });

  test("each arm of a branch returns another value of its type, and what the arm already gives is no change", () => {
    expect(changes(capped)).toEqual(["returns limit where it returned undefined", "returns undefined where it returned discount"]);
    expect(changes(inner)).toEqual(["returns limit where it returned 0", "returns discount where it returned 1", "returns limit where it returned 1"]);
  });

  test("a `set` of an optional can be left out", () => {
    expect(changes(kept)).toContain("leaves d unchanged where it was set");
  });

  test("every one of them lowers and Bend accepts it, and none does what the original does", async () => {
    const all = [less, capped, inner, kept];
    expect(await refused(all.flatMap((f) => mutantsOf(f, decls)))).toEqual([]);
    const answers = (f: HostFn) => [undefined, 0, 1, 5].flatMap((discount) => [0, 3].map((limit) => runHost(new Map([[f.id, f]]), decls, f.id, [discount, limit])));
    for (const f of all) expect(mutantsOf(f, decls).filter((m) => Bun.deepEquals(answers(m.fn), answers(f))).map((m) => m.change)).toEqual([]);
  }, T);
});

describe("mutants of a function on one of several plain values", () => {
  const STRING: K = { k: "string" };
  const LABEL: K = { k: "ref", name: "Label" };
  const wrap = (is: "string" | "number", value: Value): Value => ({ v: "wrap", type: "Label", is, value, at });
  const nat = (value: number): Value => ({ v: "lit", k: NAT, value, at });
  const cases = (arm: Value, otherwise: Value): Value => ({ v: "cases", on: v("label"), name: "it", type: LABEL, arms: [{ tags: ["string"], value: arm }], otherwise, at });
  /** The number in `label`, else `n`. */
  const amount = fn("amount", { label: LABEL, n: NAT }, NAT, on("label", { string: [ret(v("n"))] }), ret(v("label")));
  const held = fn("held", { label: LABEL, name: STRING }, LABEL, on("label", { string: [ret(wrap("string", v("name")))] }), ret(wrap("number", nat(3))));

  test("an arm returns the plain value where it has the type, and the other case where a parameter fills it", () => {
    expect(changes(amount)).toEqual(["returns n where it returned label"]);
    expect(changes(held)).toEqual(["returns label where it returned name", "returns name where it returned 3", "returns label where it returned 3"]);
  });

  test("a tag test is negated, and an arm takes the value of any other case only where that reads no plain value", () => {
    const isText: Value = { v: "is", of: v("label"), type: LABEL, tags: ["string"], at };
    expect(changes(fn("f", { label: LABEL }, BOOL, ret(isText)))).toEqual(["tests for the other tags"]);
    expect(changes(fn("f", { label: LABEL }, NAT, ret(cases(nat(1), nat(2)))))).toEqual(['takes "string" as any other case']);
    expect(changes(fn("f", { label: LABEL }, NAT, ret(cases(nat(1), v("it")))))).toEqual([]);
  });

  test("every one of them lowers and Bend accepts it, and none does what the original does", async () => {
    const whole = fn("whole", { label: LABEL, other: LABEL }, LABEL, on("label", { string: [ret(v("other"))] }), ret(wrap("number", v("label"))));
    const given = new Map([[amount, [["a", 2], [1, 2]]], [held, [["a", "b"], [1, "b"]]], [whole, [["a", 2], [1, "b"], [1, 2], ["a", "b"]]]]);
    expect(await refused([...given.keys()].flatMap((f) => mutantsOf(f, decls)))).toEqual([]);
    for (const [f, inputs] of given) {
      const answers = (g: HostFn) => inputs.map((args) => runHost(new Map([[g.id, g]]), decls, g.id, args));
      expect(mutantsOf(f, decls).filter((m) => Bun.deepEquals(answers(m.fn), answers(f))).map((m) => m.change)).toEqual([]);
    }
  }, T);

  describe("where the value is optional too, so a variable is narrowed twice", () => {
    const MAYBE_LABEL: K = { k: "maybe", inner: LABEL, style: "undefined" };
    const some = (value: Value): Value => ({ v: "some", value, k: MAYBE_LABEL, at });
    const none: Value = { v: "none", k: MAYBE_LABEL, at };
    const params = { label: MAYBE_LABEL, n: NAT };
    const same = fn("same", params, MAYBE_LABEL, on("label", { none: [ret(none)] }), on("label", { string: [ret(some(wrap("string", v("label"))))] }), ret(some(wrap("number", v("label")))));
    const amountOr = fn("amountOr", params, NAT, on("label", { none: [ret(v("n"))] }), on("label", { string: [ret(v("n"))] }), ret(v("label")));
    /** `label` is set where it is a string, and then is any case again. */
    const again = fn("again", params, NAT,
      on("label", { none: [ret(nat(0))] }),
      on("label", { string: [{ s: "set", name: "label", value: some(wrap("number", v("n"))), at }, on("label", { none: [ret(nat(1))] }), on("label", { number: [ret(v("n"))] }), ret(nat(2))] }),
      ret(nat(3)));

    test("each return gives what the variable holds there, and what it already gives is no change", () => {
      expect(changes(same)).toEqual(["returns undefined where it returned label", "returns undefined where it returned label"]);
      expect(changes(amountOr)).toEqual(["returns n where it returned label"]);
    });

    test("a variable set again is no longer known to be the case it was", () => {
      expect(changes(again).filter((c) => c === "returns label where it returned n")).toHaveLength(1);
    });

    test("every one of them lowers and Bend accepts it, and none does what the original does", async () => {
      expect(await refused([same, amountOr, again].flatMap((f) => mutantsOf(f, decls)))).toEqual([]);
      const answers = (f: HostFn) => [undefined, "", "a", 0, 7].flatMap((label) => [2, 5].map((n) => runHost(new Map([[f.id, f]]), decls, f.id, [label, n])));
      for (const f of [same, amountOr]) expect(mutantsOf(f, decls).filter((m) => Bun.deepEquals(answers(m.fn), answers(f))).map((m) => m.change)).toEqual([]);
    }, T);
  });
});
