// Which parameters bound a counted loop, on host IR built by hand.
import { describe, expect, test } from "bun:test";
import type { HostFn, HostLaw, Stmt, Value } from "../src/host-ir.ts";
import type { K } from "../src/ir.ts";
import { loopBounds } from "../src/loop-bounds.ts";

const NAT: K = { k: "num", bend: "Nat" };
const ORDER: K = { k: "ref", name: "Order" };
const at = "loops.ts:1";
const v = (name: string): Value => ({ v: "var", name, at });
const lit = (value: number): Value => ({ v: "lit", k: NAT, value, at });
const field = (of: Value, name: string): Value => ({ v: "field", of, field: name, at });
const call = (fn: string, ...args: Value[]): Value => ({ v: "call", fn, args, at });
const plus = (a: Value, b: Value): Value => ({ v: "op", op: "nat.add", args: [a, b], at });
const ret = (value: Value): Stmt => ({ s: "return", value, at });
const bind = (name: string, value: Value): Stmt => ({ s: "let", name, k: NAT, value, at });
const rounds = (to: Value, body: readonly Stmt[] = [], from = lit(0)): Stmt => ({ s: "count", index: "i", from, to, body, at });
const fn = (id: string, params: readonly string[], ...body: Stmt[]): HostFn => ({ id, name: id, doc: [], params: params.map((name) => ({ name, k: NAT })), ret: NAT, body, at });
const law = (params: readonly string[], lhs: Value, given: readonly Value[] = []): HostLaw => ({ name: "l", doc: [], params: params.map((name) => ({ name, k: NAT })), given, lhs, rhs: lit(0), k: NAT, at });

/** The parameters of function `id` of `fns` that bound a loop. */
const boundsIn = (id: string, ...fns: HostFn[]): readonly string[] => [...(loopBounds(fns, []).fns.get(id) ?? [])];

/** Runs `n` rounds; `other` bounds nothing. */
const repeat = fn("repeat", ["other", "n"], rounds(v("n")), ret(v("other")));

describe("loopBounds of a function", () => {
  test("a parameter read as either end of a loop, and not one that is only returned", () => {
    expect(boundsIn("repeat", repeat)).toEqual(["n"]);
    expect(boundsIn("f", fn("f", ["a", "b", "c"], rounds(v("b"), [], v("a")), ret(v("c"))))).toEqual(["a", "b"]);
  });

  test("no parameter when the loop's ends are literals", () => {
    expect(boundsIn("f", fn("f", ["a"], rounds(lit(3)), ret(v("a"))))).toEqual([]);
  });

  test("through locals, whichever path assigned them", () => {
    const byLocal = fn("f", ["a", "b", "c"],
      bind("half", plus(v("a"), lit(1))),
      bind("end", v("half")),
      { s: "if", cond: { v: "op", op: "nat.lt", args: [v("c"), lit(5)], at }, yes: [{ s: "set", name: "end", value: v("b"), at }], no: [], at },
      rounds(v("end")),
      ret(v("c")));
    expect(boundsIn("f", byLocal)).toEqual(["a", "b"]);
  });

  test("through a field path, and a field of a list's item", () => {
    const order = { name: "order", k: ORDER };
    const byField: HostFn = { ...fn("f", [], rounds(field(field(v("order"), "limits"), "tries")), ret(lit(0))), params: [order, { name: "n", k: NAT }] };
    expect(boundsIn("f", byField)).toEqual(["order"]);
    const byItem: HostFn = { ...fn("f", [], { s: "each", item: "o", k: ORDER, list: v("orders"), body: [rounds(field(v("o"), "qty"))], at }, ret(lit(0))), params: [{ name: "orders", k: { k: "array", item: ORDER } }] };
    expect(boundsIn("f", byItem)).toEqual(["orders"]);
  });

  test("the count of a list made from one, in a function and in a law", () => {
    const series = (count: Value): Value => ({ v: "series", count, index: "i", to: NAT, body: plus(v("i"), v("b")), at });
    const size = (count: Value): Value => ({ v: "over", how: "count", k: NAT, list: series(count), at });
    expect(boundsIn("f", fn("f", ["a", "b"], ret(size(v("a")))))).toEqual(["a"]);
    expect([...(loopBounds([], [law(["a", "b"], size(v("a")))]).laws.get("l") ?? [])]).toEqual(["a"]);
  });

  test("the number a function counts down where it calls itself, by any test, and what a caller passes for it", () => {
    const less: Value = { v: "op", op: "nat.sub", args: [v("n"), lit(1)], at };
    const isZero: Value = { v: "op", op: "nat.eq", args: [v("n"), lit(0)], at };
    const down = fn("down", ["sum", "n"], { s: "if", cond: isZero, yes: [ret(v("sum"))], no: [], at }, ret(call("down", plus(v("sum"), v("n")), less)));
    expect(boundsIn("down", down)).toEqual(["n"]);
    const local = fn("local", ["n"], bind("m", less), { s: "if", cond: isZero, yes: [ret(lit(0))], no: [], at }, ret(call("local", v("m"))));
    expect(boundsIn("local", local)).toEqual(["n"]);
    expect(boundsIn("f", fn("f", ["a", "b"], ret(call("down", v("a"), v("b")))), down)).toEqual(["b"]);
    expect([...(loopBounds([down], [law(["a", "b"], call("down", v("a"), v("b")))]).laws.get("l") ?? [])]).toEqual(["b"]);
    // One that isn't seen to count down may still, so each number it passes changed is one.
    expect(boundsIn("odd", fn("odd", ["n", "k"], ret(call("odd", { v: "op", op: "nat.div", args: [v("n"), lit(2)], at }, v("k")))))).toEqual(["n"]);
  });

  test("in a loop inside a loop or a branch", () => {
    const nested = fn("f", ["a", "b", "on"], { s: "branch", on: "on", arms: [{ tags: ["x"], body: [rounds(v("a"), [rounds(v("b"))])] }], otherwise: [], at }, ret(lit(0)));
    expect(boundsIn("f", nested)).toEqual(["a", "b"]);
  });

  test("through a call, only at the arguments that bound a loop there", () => {
    const outer = fn("outer", ["a", "b"], ret(call("middle", v("a"), v("b"))));
    const middle = fn("middle", ["x", "y"], ret(call("repeat", v("y"), v("x"))));
    // Callers first, so one pass over the functions isn't enough.
    expect(boundsIn("outer", outer, middle, repeat)).toEqual(["a"]);
    expect(boundsIn("middle", outer, middle, repeat)).toEqual(["x"]);
  });

  test("through a call on each item of a list", () => {
    const each = fn("f", ["ns", "b"], ret({ v: "over", how: "count", k: NAT, at, list: { v: "over", how: "map", list: v("ns"), item: "n", k: NAT, to: NAT, body: call("repeat", v("b"), v("n")), at } }));
    expect(boundsIn("f", each, repeat)).toEqual(["ns"]);
  });

  test("through an item's position, which comes from the list", () => {
    const inLoop = fn("f", ["ns", "b"], { s: "each", item: "n", index: "p", k: NAT, list: v("ns"), body: [rounds(v("p"))], at }, ret(v("b")));
    expect(boundsIn("f", inLoop)).toEqual(["ns"]);
    const inMap = fn("f", ["ns", "b"], ret({ v: "over", how: "some", list: v("ns"), item: "n", index: "p", k: NAT, body: call("repeat", v("b"), v("p")), at }));
    expect(boundsIn("f", inMap, repeat)).toEqual(["ns"]);
  });

  test("through the inner value of an optional, and what stands in when it is absent", () => {
    const opened = fn("f", ["limit", "b", "other"], rounds({ v: "when", of: v("limit"), name: "n", some: v("n"), none: v("other"), at }), ret(v("b")));
    expect(boundsIn("f", opened)).toEqual(["limit", "other"]);
    const passed = fn("f", ["limit", "b"], ret({ v: "when", of: v("limit"), name: "n", some: call("repeat", v("b"), v("n")), none: v("b"), at }));
    expect(boundsIn("f", passed, repeat)).toContain("limit");
  });

  test("through the value a union's case is known of", () => {
    const by = (arm: Value, otherwise: Value): Value => ({ v: "cases", on: v("state"), name: "it", type: ORDER, arms: [{ tags: ["paid"], value: arm }], otherwise, at });
    expect(boundsIn("f", fn("f", ["state", "b", "other"], rounds(by(field(v("it"), "tries"), v("other"))), ret(v("b"))))).toEqual(["state", "other"]);
    expect(boundsIn("f", fn("f", ["state", "b"], ret(by(call("repeat", v("b"), field(v("it"), "tries")), lit(0)))), repeat)).toEqual(["state"]);
  });

  test("through what a fold's body adds to the value it builds", () => {
    const LIST: K = { k: "array", item: NAT };
    const fold: Value = { v: "over", how: "fold", list: v("xs"), item: "x", k: NAT, acc: "sum", init: lit(0), to: NAT, body: call("repeat", v("step"), v("sum")), at };
    const f: HostFn = { ...fn("f", ["xs", "step", "other"], ret(fold)), params: [{ name: "xs", k: LIST }, { name: "step", k: NAT }, { name: "other", k: NAT }] };
    // `sum` bounds the loop in repeat, and each round's result, which reads `step`, becomes `sum`.
    const viaOther = fn("repeat", ["other", "n"], rounds(v("n")), ret(v("other")));
    expect(boundsIn("f", f, viaOther)).toEqual(["xs", "step"]);
  });

  test("through recursion, which ends", () => {
    const f = fn("f", ["a", "b"], ret(call("g", v("b"), v("a"))));
    const g = fn("g", ["x", "y"], rounds(v("x")), ret(call("f", v("x"), v("y"))));
    expect(boundsIn("f", f, g)).toEqual(["a", "b"]);
    expect(boundsIn("g", f, g)).toEqual(["x", "y"]);
  });
});

describe("loopBounds of a law", () => {
  const boundsOf = (l: HostLaw): readonly string[] => [...(loopBounds([repeat], [l]).laws.get(l.name) ?? [])];

  test("a parameter it passes as a bound, in what it claims or in a condition", () => {
    expect(boundsOf(law(["a", "b"], call("repeat", v("a"), v("b"))))).toEqual(["b"]);
    expect(boundsOf(law(["a", "b"], v("a"), [call("repeat", v("a"), plus(v("b"), lit(1)))]))).toEqual(["b"]);
  });

  test("no parameter when it passes none as a bound", () => {
    expect(boundsOf(law(["a"], call("repeat", v("a"), lit(2))))).toEqual([]);
  });
});
