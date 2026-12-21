// Mutants of a host function: each is one change, none gives what the function already gave, and
// every one is still a function Bend accepts.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { declsByName, emitBend, emitTranslatedModule, lowerFunctions, compileModule, nodeBend, nodeFiles, type HostFn, type K, type Stmt, type TypeSet, type Value } from "../src/index.ts";
import { mutantsOf, type Mutant } from "../src/mutate.ts";
import { runHost } from "../src/run-host.ts";

const T = { timeout: 120_000 };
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
  ],
  problems: [], renames: [], maps: [], inline: [], aliases: [],
};
const decls = declsByName(types);
const at = "payments.ts";
const v = (name: string): Value => ({ v: "var", name, at });
const field = (of: string): Value => ({ v: "field", of, field: "amountCents", at });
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
function refused(mutants: readonly Mutant[]): readonly unknown[] {
  const fns = mutants.map((m, i): HostFn => ({ ...m.fn, id: `m${i}`, name: `m${i}` }));
  const { defs, problems } = lowerFunctions(fns, decls, (id) => id);
  if (problems.length) return problems;
  const dir = mkdtempSync(join(tmpdir(), "bend-bridge-mutate-"));
  writeFileSync(join(dir, "types.bend"), emitBend(types, "types.ts"));
  writeFileSync(join(dir, "m.bend"), emitTranslatedModule(defs, "x.ts", { types: "./types.bend", int: undefined }));
  const compiled = compileModule(nodeFiles(process.platform), nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform }), join(dir, "m.bend"));
  return compiled.ok ? [] : [compiled.output];
}

const changes = (f: HostFn): readonly string[] => mutantsOf(f, decls).map((m) => m.change);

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

  test("each lowers and Bend accepts it", () => {
    expect(refused(mutants)).toEqual([]);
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

  test("every one of them lowers and Bend accepts it", () => {
    expect(refused([size, flag, guard].flatMap((f) => mutantsOf(f, decls)))).toEqual([]);
  }, T);
});
