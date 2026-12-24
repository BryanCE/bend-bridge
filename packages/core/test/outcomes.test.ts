// Functions that can throw as functions that return an outcome: which they are, and where each call that may throw is held.
import { describe, expect, test } from "bun:test";
import { threw, withOutcomes, type HostFn, type HostLaw, type K, type Outcomes, type Stmt, type Value } from "../src/index.ts";

const at = "app.ts:1";
const NAT: K = { k: "num", bend: "Nat" };
const OUT: K = { k: "ref", name: "NatOutcome" };
const outcomes: Outcomes = { of: () => OUT, has: (k) => k.k === "ref" && k.name === "NatOutcome" };
const v = (name: string): Value => ({ v: "var", name, at });
const ret = (value: Value): Stmt => ({ s: "return", value, at });
const call = (fn: string, ...args: Value[]): Value => ({ v: "call", fn, args, at });
const add = (a: Value, b: Value): Value => ({ v: "op", op: "nat.add", args: [a, b], at });
const more = (a: Value, b: Value): Value => ({ v: "op", op: "nat.gt", args: [a, b], at });
const fn = (name: string, ...body: Stmt[]): HostFn => ({ id: name, name, doc: [], params: [{ name: "n", k: NAT }], ret: NAT, body, at });
const returned = (value: Value): Value => ({ v: "make", type: OUT, tag: "returned", fields: new Map([["value", value]]), at });
const held = (name: string, value: Value): Stmt[] => [{ s: "let", name, k: OUT, value, at }, { s: "branch", on: name, arms: [{ tags: ["threw"], body: [ret(threw(OUT, at))] }], otherwise: [], at }];
const inside = (name: string): Value => ({ v: "field", of: v(name), field: "value", at });

const need = fn("need", { s: "if", cond: more(v("n"), v("n")), yes: [ret(threw(OUT, at))], no: [], at }, ret(v("n")));
const bodyOf = (...body: Stmt[]) => withOutcomes([need, fn("f", ...body)], [], outcomes).fns[1]!;

describe("a function that can throw", () => {
  test("is one that throws or calls one, at any depth, and no other changes", () => {
    const plain = fn("plain", ret(v("n")));
    const { fns, throwing, problems } = withOutcomes([fn("outer", ret(call("middle", v("n")))), fn("middle", ret(call("need", v("n")))), need, plain], [], outcomes);
    expect([...throwing].toSorted()).toEqual(["middle", "need", "outer"]);
    expect(fns.map((f) => f.ret)).toEqual([OUT, OUT, OUT, NAT]);
    expect(fns[3]).toBe(plain);
    expect(problems).toEqual([]);
  });

  test("gives what a call gives as it is, and holds a call whose result it uses", () => {
    expect(bodyOf(ret(call("need", v("n")))).body).toEqual([ret(call("need", v("n")))]);
    expect(bodyOf(ret(add(call("need", v("n")), call("need", v("n"))))).body).toEqual([...held("outcome", call("need", v("n"))), ...held("outcome2", call("need", v("n"))), ret(returned(add(inside("outcome"), inside("outcome2"))))]);
  });

  test("throws only on the side of a chosen result that is taken", () => {
    const zero: Value = { v: "lit", k: NAT, value: 0, at };
    const pick: Value = { v: "pick", cond: more(v("n"), zero), yes: zero, no: call("need", v("n")), at };
    expect(bodyOf(ret(pick)).body).toEqual([{ s: "if", cond: more(v("n"), zero), yes: [ret(returned(zero))], no: [ret(call("need", v("n")))], at }]);
  });

  test("holds a call in a loop's round, inside the round", () => {
    const loop = (body: Stmt[]): Stmt => ({ s: "each", item: "x", k: NAT, list: v("xs"), body, at });
    expect(bodyOf(loop([{ s: "set", name: "sum", value: call("need", v("x")), at }]), ret(v("sum"))).body).toEqual([loop([...held("outcome", call("need", v("x"))), { s: "set", name: "sum", value: inside("outcome"), at }]), ret(returned(v("sum")))]);
  });

  test("takes a name for the outcome that nothing in it has", () => {
    expect(bodyOf({ s: "let", name: "outcome", k: NAT, value: v("n"), at }, ret(add(call("need", v("n")), v("outcome")))).body[1]).toMatchObject({ s: "let", name: "outcome2" });
  });
});

describe("a law", () => {
  const law = (lhs: Value, rhs: Value): HostLaw => ({ name: "says", doc: [], params: [{ name: "n", k: NAT }], given: [], lhs, rhs, k: NAT, at });
  const elaborated = (l: HostLaw) => withOutcomes([need, fn("plain", ret(v("n")))], [l], outcomes).laws[0]!;

  test("compares outcomes when a side can throw, and is left as it is when none can", () => {
    expect(elaborated(law(call("need", v("n")), v("n")))).toMatchObject({ k: OUT, lhs: call("need", v("n")), rhs: returned(v("n")) });
    expect(elaborated(law(call("need", v("n")), threw(OUT, at)))).toMatchObject({ k: OUT, lhs: call("need", v("n")), rhs: threw(OUT, at) });
    const plain = law(call("plain", v("n")), v("n"));
    expect(elaborated(plain)).toBe(plain);
  });

  test("reads a field of what a call returns from the call's value, not from one that threw before it", () => {
    const boxed = call("plain", call("need", v("n")));
    const total: Value = { v: "field", of: boxed, field: "total", at };
    const read = elaborated(law(total, v("n"))).lhs;
    expect(read).toEqual({ v: "cases", on: call("need", v("n")), name: "outcome", type: OUT, arms: [{ tags: ["threw"], value: threw(OUT, at) }], otherwise: returned({ ...total, of: call("plain", inside("outcome")) }), at });
    // A function that returns the same reads it the same way.
    expect(bodyOf(ret(total)).body).toEqual([...held("outcome", call("need", v("n"))), ret(returned({ ...total, of: call("plain", inside("outcome")) }))]);
  });

  test("gives what its last call gives as it is, after the calls before it", () => {
    expect(elaborated(law(call("need", call("need", v("n"))), v("n"))).lhs).toEqual({ v: "cases", on: call("need", v("n")), name: "outcome", type: OUT, arms: [{ tags: ["threw"], value: threw(OUT, at) }], otherwise: call("need", inside("outcome")), at });
  });

  test("goes no further on a side where a call in it threw", () => {
    expect(elaborated(law(add(call("need", v("n")), v("n")), v("n"))).lhs).toEqual({ v: "cases", on: call("need", v("n")), name: "outcome", type: OUT, arms: [{ tags: ["threw"], value: threw(OUT, at) }], otherwise: returned(add(inside("outcome"), v("n"))), at });
  });
});
