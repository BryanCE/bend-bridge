// Where JavaScript and Bend agree on arithmetic. Each function and law is host IR built in the test.
import { describe, expect, test } from "bun:test";
import type { HostFn, HostLaw, Stmt, Value } from "../src/host-ir.ts";
import type { Decl, K } from "../src/ir.ts";
import type { OpName } from "../src/ops.ts";
import { checkLawRanges, checkRanges, lawLimits } from "../src/ranges.ts";
import { SAFE_MAX } from "../src/ranges/intervals.ts";
import type { RangeFinding } from "../src/ranges/path.ts";

const NAT: K = { k: "num", bend: "Nat" };
const U32: K = { k: "num", bend: "U32" };
const INT: K = { k: "num", bend: "Int" };
const BOOL: K = { k: "bool" };
const NATS: K = { k: "array", item: NAT };
const COUNTER: K = { k: "ref", name: "Counter" };
const WAY: K = { k: "ref", name: "Way" };
const NAT_TOP = 2n ** 48n - 1n;
const decls = new Map<string, Decl>([
  ["Counter", { kind: "record", name: "Counter", bendName: "Counter", tsExpr: "App.Counter", ctor: "Counter", fields: [{ ts: "n", bend: "n", type: NAT }] }],
  ["Seat", { kind: "union", name: "Seat", bendName: "Seat", tsExpr: "App.Seat", tagKey: "status", cases: [{ tag: "held", ctor: "Held", fields: [{ ts: "n", bend: "n", type: NAT }] }, { tag: "sold", ctor: "Sold", fields: [{ ts: "n", bend: "n", type: NAT }] }, { tag: "free", ctor: "Free", fields: [] }] }],
  ["Label", { kind: "either", name: "Label", bendName: "Label", tsExpr: "App.Label", cases: [{ is: "string", ctor: "LabelString", type: { k: "string" } }, { is: "number", ctor: "LabelNumber", type: NAT }] }],
  ["Way", { kind: "enum", name: "Way", bendName: "Way", tsExpr: "App.Way", values: [{ value: "up", ctor: "Up" }, { value: "down", ctor: "Down" }] }],
]);

const at = "app.ts";
type Operand = Value | string | number;
/** A variable by its name, `of.field` for a field, or a number. */
const v = (x: Operand): Value => {
  if (typeof x === "number") return { v: "lit", k: NAT, value: x, at };
  if (typeof x !== "string") return x;
  const [of = x, field] = x.split(".");
  return field === undefined ? { v: "var", name: x, at } : { v: "field", of: { v: "var", name: of, at }, field, at };
};
const op = (name: OpName, ...args: Operand[]): Value => ({ v: "op", op: name, args: args.map(v), at });
const call = (fn: string, ...args: Operand[]): Value => ({ v: "call", fn, args: args.map(v), at });
const pick = (cond: Value, yes: Operand, no: Operand): Value => ({ v: "pick", cond, yes: v(yes), no: v(no), at });
const counter = (n: Operand): Value => ({ v: "make", type: COUNTER, tag: undefined, fields: new Map([["n", v(n)]]), at });
const ret = (x: Operand): Stmt => ({ s: "return", value: v(x), at });
const local = (name: string, x: Operand, k: K = NAT): Stmt => ({ s: "let", name, k, value: v(x), at });
const set = (name: string, x: Operand): Stmt => ({ s: "set", name, value: v(x), at });
/** `for (const x of list) body`, over Nats. */
const each = (list: Operand, ...body: Stmt[]): Stmt => ({ s: "each", item: "x", k: NAT, list: v(list), body, at });
const iff = (cond: Value, yes: Stmt[], no: Stmt[] = []): Stmt => ({ s: "if", cond, yes, no, at });
const fn = (name: string, params: Record<string, K>, body: Stmt[], r: K = NAT): HostFn => ({ id: name, name, doc: [], at, params: Object.entries(params).map(([n, k]) => ({ name: n, k })), ret: r, body });

const check = (...fns: HostFn[]) => checkRanges(fns, decls);
/** The findings on one function `f` of `Nat` parameters `a`, `b` and `c`. */
const f = (...body: Stmt[]) => check(fn("f", { a: NAT, b: NAT, c: NAT }, body));
const exceeds = (name: string, opName: OpName, hi: bigint, lo = 0n): RangeFinding => ({ kind: "may-exceed", fn: name, at, op: opName, range: { lo, hi }, what: expect.any(String) as string });
const guard = (opName: OpName, left: string, right: string): Extract<RangeFinding, { kind: "needs-guard" }> => ({ kind: "needs-guard", fn: "f", at, op: opName, guard: opName === "nat.sub" ? `${left} >= ${right}` : `${right} !== 0`, left, right });

const minus = op("nat.sub", "a", "b");
const over = op("nat.div", "a", "b");
const times = op("nat.mul", "a", "b");

describe("a number among the plain values of a type", () => {
  const LABEL: K = { k: "ref", name: "Label" };
  const wrapped = (n: Operand): Value => ({ v: "wrap", type: "Label", is: "number", value: v(n), at });
  const onText = (...body: Stmt[]): Stmt => ({ s: "branch", on: "label", arms: [{ tags: ["string"], body }], otherwise: [], at });
  const labelled = (...body: Stmt[]) => check(fn("f", { label: LABEL, b: NAT }, [onText(ret(0)), ...body]));

  test("an arm's number has the range of its case, and what a condition says of it", () => {
    expect(labelled(ret(op("nat.add", "label", "b")))).toEqual([]);
    expect(labelled(ret(op("nat.mul", "label", "b")))).toEqual([exceeds("f", "nat.mul", NAT_TOP ** 2n)]);
    expect(labelled(ret(op("nat.sub", "label", "b")))).toEqual([guard("nat.sub", "label", "b")]);
    expect(labelled(iff(op("nat.ge", "label", "b"), [ret(op("nat.sub", "label", "b"))]), ret(0))).toEqual([]);
  });

  test("a choice by case has it too, and its guard spells the value", () => {
    const less: Value = { v: "cases", on: v("label"), name: "it", type: LABEL, arms: [{ tags: ["string"], value: v(0) }], otherwise: op("nat.sub", "it", "b"), at };
    expect(check(fn("f", { label: LABEL, b: NAT }, [ret(less)]))).toEqual([guard("nat.sub", "label", "b")]);
    expect(check(fn("f", { label: LABEL, b: NAT }, [ret(op("nat.div", "b", less))]))).toContainEqual({ ...guard("nat.div", "b", '(typeof label === "string" ? 0 : (label - b))'), right: 'typeof label === "string" ? 0 : (label - b)' });
  });

  test("a wrapped number keeps its range, and one of two values has the range of both", () => {
    const amount = fn("amount", { label: LABEL }, [onText(ret(0)), ret(op("nat.mul", "label", 32))]);
    const wide = fn("f", { a: NAT, b: NAT }, [ret(call("amount", wrapped(op("nat.add", "a", "b"))))]);
    expect(check(amount)).toEqual([]);
    expect(check(amount, wide)).toEqual([exceeds("amount", "nat.mul", 64n * NAT_TOP)]);
    const picked = fn("f", { label: LABEL, c: BOOL }, [local("x", pick(v("c"), "label", wrapped(5)), LABEL), { s: "branch", on: "x", arms: [{ tags: ["number"], body: [ret(op("nat.mul", "x", "x"))] }], otherwise: [ret(0)], at }]);
    expect(check(picked)).toEqual([exceeds("f", "nat.mul", NAT_TOP ** 2n)]);
  });
});

describe("results past what JavaScript holds exactly", () => {
  test("a + b is exact; a * b may not be", () => {
    expect(f(ret(op("nat.add", "a", "b")))).toEqual([]);
    expect(f(ret(times))).toEqual([exceeds("f", "nat.mul", NAT_TOP ** 2n)]);
  });

  test("the last exact result is 2^53 - 1", () => {
    const room = Number(SAFE_MAX - NAT_TOP);
    expect(f(ret(op("nat.add", "a", room)))).toEqual([]);
    expect(f(ret(op("nat.add", "a", room + 1)))).toEqual([exceeds("f", "nat.add", SAFE_MAX + 1n, BigInt(room + 1))]);
  });

  test("a * b under a <= 1000 && b <= 1000 is exact", () => {
    expect(f(iff(op("bool.and", op("nat.le", "a", 1000), op("nat.le", "b", 1000)), [ret(times)]), ret(0))).toEqual([]);
  });

  test("a U32 is smaller than a Nat", () => {
    expect(check(fn("f", { a: U32, b: U32 }, [ret(op("nat.mul", "a", 2 ** 21))]))).toEqual([]);
    expect(check(fn("f", { a: U32, b: U32 }, [ret(times)]))).toEqual([exceeds("f", "nat.mul", (2n ** 32n - 1n) ** 2n)]);
  });

  test("a local has the range of its value", () => {
    const total = local("total", op("nat.add", "a", "b"));
    expect(f(total, ret(op("nat.mul", "total", 2)))).toEqual([]);
    expect(f(total, ret(op("nat.mul", "total", "total")))).toEqual([exceeds("f", "nat.mul", (2n * NAT_TOP) ** 2n)]);
  });

  test("a remainder is below its divisor", () => {
    const small = op("nat.mod", "a", 1000);
    expect(f(ret(op("nat.mul", small, small)))).toEqual([]);
  });

  test("findings are in source order, one per operation, the same every time", () => {
    const body = [local("x", op("nat.sub", times, "c")), ret(op("nat.add", op("nat.mod", over, 7), 1))];
    expect(f(...body)).toEqual([exceeds("f", "nat.mul", NAT_TOP ** 2n), guard("nat.sub", "a * b", "c"), guard("nat.div", "a", "b")]);
    expect(f(...body)).toEqual(f(...body));
  });
});

describe("subtraction needs a >= b", () => {
  test("unguarded", () => {
    expect(f(ret(minus))).toEqual([guard("nat.sub", "a", "b")]);
  });

  test("guarded by the condition it is under", () => {
    for (const cond of [op("nat.ge", "a", "b"), op("nat.gt", "a", "b"), op("nat.le", "b", "a"), op("nat.eq", "a", "b"), op("bool.not", op("nat.lt", "a", "b"))]) {
      expect(f(iff(cond, [ret(minus)]), ret(0))).toEqual([]);
    }
  });

  test("a condition that says something else is no guard", () => {
    for (const cond of [op("nat.le", "a", "b"), op("nat.ne", "a", "b"), op("bool.or", op("nat.ge", "a", "b"), op("nat.ge", "c", "b"))]) {
      expect(f(iff(cond, [ret(minus)]), ret(0))).toEqual([guard("nat.sub", "a", "b")]);
    }
  });

  test("guarded by an early return", () => {
    expect(f(iff(op("nat.gt", "b", "a"), [ret(0)]), ret(minus))).toEqual([]);
    expect(f(iff(op("bool.or", op("nat.gt", "b", "a"), op("nat.gt", "c", "a")), [ret(0)]), ret(minus))).toEqual([]);
  });

  test("a guard ends with the side it holds on", () => {
    expect(f(iff(op("nat.ge", "a", "b"), [local("x", 1)]), ret(minus))).toEqual([guard("nat.sub", "a", "b")]);
  });

  test("a `pick` narrows each side by its condition", () => {
    const enough = op("nat.ge", "a", "b");
    expect(f(ret(pick(enough, minus, 0)))).toEqual([]);
    expect(f(ret(pick(enough, 0, minus)))).toEqual([guard("nat.sub", "a", "b")]);
    expect(f(local("ok", enough, BOOL), ret(pick(v("ok"), minus, 0)))).toEqual([]);
  });

  test("a `pick` holds what either side does", () => {
    const small = pick(op("nat.le", "a", 1000), "a", 1000);
    expect(f(ret(op("nat.mul", small, small)))).toEqual([]);
    expect(f(ret(op("nat.mul", pick(op("nat.le", "a", 1000), 1000, "a"), "b")))).toEqual([exceeds("f", "nat.mul", NAT_TOP ** 2n, 0n)]);
    expect(f(local("least", pick(op("nat.lt", "a", "b"), "a", "b")), ret(op("nat.sub", "a", "least")))).toEqual([]);
  });

  test("a - 1 needs a >= 1", () => {
    expect(f(iff(op("nat.ge", "a", 1), [ret(op("nat.sub", "a", 1))]), ret(0))).toEqual([]);
    expect(f(ret(op("nat.sub", "a", 1)))).toEqual([guard("nat.sub", "a", "1")]);
  });

  test("another name for a variable, or for a condition, says the same", () => {
    const enough = local("enough", op("nat.ge", "a", "b"), BOOL);
    expect(f(local("x", "a"), iff(op("nat.ge", "x", "b"), [ret(minus)]), ret(0))).toEqual([]);
    expect(f(enough, iff(v("enough"), [ret(minus)]), ret(0))).toEqual([]);
    expect(f(enough, { s: "branch", on: "enough", at, arms: [{ tags: ["false"], body: [ret(0)] }], otherwise: [] }, ret(minus))).toEqual([]);
  });

  test("the guard it asks for clears it, on a field and on a sum", () => {
    const pairs: readonly (readonly [Value, Value, string, string])[] = [[v("s.n"), v("a"), "s.n", "a"], [op("nat.add", "a", "b"), v("s.n"), "a + b", "s.n"]];
    for (const [big, small, left, right] of pairs) {
      const g = (...body: Stmt[]) => check(fn("f", { s: COUNTER, a: NAT, b: NAT }, body));
      expect(g(ret(op("nat.sub", big, small)))).toEqual([guard("nat.sub", left, right)]);
      expect(g(iff(op("nat.ge", big, small), [ret(op("nat.sub", big, small))]), ret(0))).toEqual([]);
    }
  });

  test("a finding carries its condition and its two operands as the host writes them", () => {
    expect(f(ret(op("nat.sub", times, 1)))).toContainEqual({ kind: "needs-guard", fn: "f", at, op: "nat.sub", guard: "a * b >= 1", left: "a * b", right: "1" });
    expect(f(ret(op("nat.div", 10, "b")))).toEqual([{ kind: "needs-guard", fn: "f", at, op: "nat.div", guard: "b !== 0", left: "10", right: "b" }]);
  });

  test("a tag test has no number of its own, and the value it tests is checked", () => {
    const wayOf = fn("wayOf", { n: NAT }, [ret({ v: "make", type: WAY, tag: "up", fields: new Map(), at })], WAY);
    const isUp = (of: Value): Value => ({ v: "is", of, type: WAY, tags: ["up"], at });
    expect(check(wayOf, fn("f", { a: NAT, b: NAT }, [ret(isUp(call("wayOf", minus)))], BOOL))).toEqual([guard("nat.sub", "a", "b")]);
    expect(check(fn("f", { way: WAY, a: NAT, b: NAT }, [ret(op("nat.sub", pick(isUp(v("way")), "a", 1), "b"))]))).toEqual([{ ...guard("nat.sub", '(way === "up") ? a : 1', "b"), guard: '((way === "up") ? a : 1) >= b' }]);
  });

  test("a test of what a string holds is spelled as the method the host calls", () => {
    const less = (test: Value) => check(fn("f", { s: { k: "string" }, p: { k: "string" }, a: NAT }, [ret(op("nat.sub", pick(test, "a", 1), 1))]));
    const tests = [op("string.starts_with", "s", "p"), op("string.ends_with", "s", "p"), op("string.includes", op("string.concat", "s", "p"), "p")];
    expect(tests.flatMap(less).map((x) => (x.kind === "needs-guard" ? x.left : x.kind))).toEqual(["(s.startsWith(p)) ? a : 1", "(s.endsWith(p)) ? a : 1", "((s + p).includes(p)) ? a : 1"]);
    const joined = op("string.join", { v: "list", k: { k: "string" }, items: [v("s"), v("p")], at }, "p");
    expect(less(op("string.eq", joined, "s")).map((x) => (x.kind === "needs-guard" ? x.left : x.kind))).toEqual(["(([s, p].join(p)) === s) ? a : 1"]);
  });

  test("a string's length is 0 to 2^32 - 1, needs no guard of its own, and is spelled as the host writes it", () => {
    const g = (x: Value) => check(fn("f", { s: { k: "string" }, a: NAT }, [ret(x)]));
    const size = op("string.length", "s");
    expect(g(size)).toEqual([]);
    expect(g(op("nat.mul", size, 2 ** 21))).toEqual([]);
    expect(g(op("nat.mul", size, 2 ** 22))).toEqual([exceeds("f", "nat.mul", (2n ** 32n - 1n) * 2n ** 22n)]);
    expect(g(op("nat.sub", size, 1))).toEqual([guard("nat.sub", "s.length", "1")]);
    expect(g(op("nat.sub", op("nat.mul", size, 2), op("string.length", op("string.concat", "s", "s"))))).toEqual([guard("nat.sub", "s.length * 2", "(s + s).length")]);
  });

  test("a string written so many times over is refused unless it is a literal whose count keeps it within the longest string", () => {
    const LONGEST = 2 ** 29 - 24;
    const text = (value: string): Value => ({ v: "lit", k: { k: "string" }, value, at });
    const g = (...body: Stmt[]) => check(fn("f", { s: { k: "string" }, a: NAT }, body, { k: "string" }));
    const tooLong: RangeFinding = { kind: "too-long", fn: "f", at, op: "string.repeat" };
    expect(g(ret(op("string.repeat", text("#"), "a")))).toEqual([tooLong]);
    expect(g(iff(op("nat.le", "a", 1000), [ret(op("string.repeat", text("#"), "a"))]), ret("s"))).toEqual([]);
    expect(g(ret(op("string.repeat", text("#"), LONGEST)))).toEqual([]);
    expect(g(ret(op("string.repeat", text("#"), LONGEST + 1)))).toEqual([tooLong]);
    // A character past U+FFFF is two units.
    expect(g(ret(op("string.repeat", text("😀"), LONGEST / 2)))).toEqual([]);
    expect(g(ret(op("string.repeat", text("😀"), LONGEST / 2 + 1)))).toEqual([tooLong]);
    expect(g(ret(op("string.repeat", "s", 2)))).toEqual([tooLong]);
    expect(g(ret(op("string.repeat", text(""), "a")))).toEqual([]);
  });

  test("a number as text has no finding of its own, its operand is checked, and it is spelled as the host writes it", () => {
    for (const show of ["nat.show", "u32.show", "int.show"] as const) expect(f(ret(op(show, "a")))).toEqual([]);
    expect(f(ret(op("nat.show", minus)))).toEqual([guard("nat.sub", "a", "b")]);
    const isSeven = op("string.eq", op("nat.show", "a"), { v: "lit", k: { k: "string" }, value: "7", at });
    expect(f(ret(op("nat.sub", pick(isSeven, "a", 1), 1)))).toMatchObject([{ left: '(String(a) === "7") ? a : 1' }]);
    expect(f(ret(op("nat.sub", pick(op("string.includes", op("nat.show", "a"), op("nat.show", "b")), "a", 1), 1)))).toMatchObject([{ left: "(String(a).includes(String(b))) ? a : 1" }]);
  });

  test("the second part of && and || runs where the first doesn't settle it", () => {
    expect(f(iff(op("bool.and", op("nat.ge", "a", "b"), op("nat.gt", minus, 5)), [ret(1)]), ret(0))).toEqual([]);
    expect(f(iff(op("bool.or", op("nat.lt", "a", "b"), op("nat.gt", minus, 5)), [ret(1)]), ret(0))).toEqual([]);
  });

  test("a guard in every case of a branch holds after it", () => {
    const early = iff(op("nat.lt", "a", "b"), [ret(0)]);
    const g = (down: Stmt[]) => check(fn("f", { way: WAY, a: NAT, b: NAT }, [{ s: "branch", on: "way", at, arms: [{ tags: ["up"], body: [early] }, { tags: ["down"], body: down }], otherwise: [] }, ret(minus)]));
    expect(g([early])).toEqual([]);
    expect(g([])).toEqual([guard("nat.sub", "a", "b")]);
  });
});

describe("minimum and maximum", () => {
  test("their ranges use the lower or higher end of each operand", () => {
    expect(f(iff(op("nat.le", "a", 10), [ret(op("nat.min", "a", "b"))]), ret(0))).toEqual([]);
    expect(f(iff(op("bool.and", op("nat.le", "a", 10), op("nat.le", "b", 20)), [ret(op("nat.max", "a", "b"))]), ret(0))).toEqual([]);
  });

  test("their conditions prove the corresponding subtractions safe", () => {
    const minimum = op("nat.min", "a", "b");
    const maximum = op("nat.max", "a", "b");
    expect(f(iff(op("nat.ge", "a", minimum), [ret(op("nat.sub", "a", minimum))]), ret(0))).toEqual([]);
    expect(f(iff(op("nat.ge", maximum, "a"), [ret(op("nat.sub", maximum, "a"))]), ret(0))).toEqual([]);
  });

  test("a minimum is at most each operand and a maximum at least each, with no condition", () => {
    const minimum = op("nat.min", "a", "b");
    const maximum = op("nat.max", "a", "b");
    for (const exact of [op("nat.sub", "a", minimum), op("nat.sub", "b", minimum), op("nat.sub", maximum, "a"), op("nat.sub", maximum, "b")]) expect(f(ret(exact))).toEqual([]);
    expect(f(local("least", minimum), ret(op("nat.sub", "a", "least")))).toEqual([]);
  });

  test("the other way round, or for another value, still needs a guard", () => {
    const minimum = op("nat.min", "a", "b");
    expect(f(ret(op("nat.sub", minimum, "a")))).toEqual([guard("nat.sub", "Math.min(a, b)", "a")]);
    expect(f(ret(op("nat.sub", "c", minimum)))).toEqual([guard("nat.sub", "c", "Math.min(a, b)")]);
    expect(f(local("least", minimum), set("a", "c"), ret(op("nat.sub", "a", "least")))).toEqual([guard("nat.sub", "a", "least")]);
  });
});

describe("a list made from a count", () => {
  const series = (count: Operand, body: Operand, index = "i"): Value => ({ v: "series", count: v(count), index, to: NAT, body: v(body), at });
  const many: RangeFinding = { kind: "too-many", fn: "f", at };
  const listed = (...body: Stmt[]) => check(fn("f", { a: NAT, b: NAT, c: NAT }, body, NATS));
  const none: Value = { v: "list", k: NAT, items: [], at };

  test("has no more items than a list can: its count needs a top", () => {
    expect(listed(ret(series("a", "i")))).toEqual([many]);
    expect(listed(ret(series(2 ** 32, 0)))).toEqual([many]);
    expect(listed(ret(series(2 ** 32 - 1, 0)))).toEqual([]);
    expect(listed(iff(op("nat.gt", "a", 1000), [ret(none)]), ret(series("a", "i")))).toEqual([]);
    expect(listed(ret(series(op("nat.min", "a", 1000), "i")))).toEqual([]);
  });

  test("its index is below its count, its body is checked under that, and its items reach what the body does", () => {
    const short = (body: Operand) => listed(iff(op("nat.gt", "a", 1000), [ret(none)]), ret(series("a", body)));
    expect(short(op("nat.sub", op("nat.sub", "a", 1), "i"))).toEqual([guard("nat.sub", "a", "1")]);
    expect(short(op("nat.sub", "a", op("nat.add", "i", 1)))).toEqual([]);
    expect(short(op("nat.sub", "i", 1))).toEqual([guard("nat.sub", "i", "1")]);
    expect(listed(ret(series(0, minus)))).toEqual([]);
    const wide = (body: Operand) => f(each(series(9, body), ret(op("nat.mul", "x", 2))), ret(0));
    expect(wide(op("nat.mul", "a", 32))).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
    expect(wide("a")).toEqual([]);
  });

  test("its count needs a guard, as any difference does, and a guard spells it", () => {
    expect(listed(iff(op("nat.gt", "a", 1000), [ret(none)]), ret(series(minus, "i")))).toEqual([guard("nat.sub", "a", "b")]);
    const size: Value = { v: "over", how: "count", list: series(9, op("nat.add", "i", 1)), k: NAT, at };
    expect(f(ret(op("nat.sub", size, "b")))).toEqual([guard("nat.sub", "Array.from({ length: 9 }, (_, i) => i + 1).length", "b")]);
  });
});

describe("a value named inside an expression", () => {
  const bind = (value: Operand, body: Operand, name = "x"): Value => ({ v: "bind", name, k: NAT, value: v(value), body: v(body), at });

  test("has the range of what it holds, and what a condition says of either is known of both", () => {
    expect(f(ret(bind(op("nat.add", "a", "b"), op("nat.mul", "x", "x"))))).toEqual([exceeds("f", "nat.mul", (2n * NAT_TOP) ** 2n)]);
    expect(f(iff(op("nat.gt", op("nat.add", "a", "b"), 100), [ret(0)]), ret(bind(op("nat.add", "a", "b"), op("nat.mul", "x", "x"))))).toEqual([]);
    expect(f(ret(bind(op("nat.add", "a", "b"), pick(op("nat.ge", "x", "c"), op("nat.sub", "x", "c"), 0))))).toEqual([]);
    expect(f(iff(bind("a", op("nat.ge", "x", "b")), [ret(minus)]), ret(0))).toEqual([]);
  });

  test("is checked where it is computed, once, and a guard spells what it holds", () => {
    expect(f(ret(bind(minus, op("nat.add", "x", "x"))))).toEqual([guard("nat.sub", "a", "b")]);
    expect(f(ret(bind(op("nat.add", "a", "b"), op("nat.sub", "x", "c"))))).toEqual([guard("nat.sub", "a + b", "c")]);
  });
});

describe("a value chosen by a union's case", () => {
  const SEAT: K = { k: "ref", name: "Seat" };
  const cases = (arm: Operand, otherwise: Operand, name = "it", tag = "held"): Value => ({ v: "cases", on: v("seat"), name, type: SEAT, arms: [{ tags: [tag], value: v(arm) }], otherwise: v(otherwise), at });
  const g = (...body: Stmt[]) => check(fn("f", { seat: SEAT, a: NAT }, body));
  const less = op("nat.sub", "it.n", "a");

  test("a comparison on a field of the case guards a subtraction in its arm, and a guard names the union's own field", () => {
    expect(g(ret(cases(pick(op("nat.ge", "it.n", "a"), less, 0), 0)))).toEqual([]);
    expect(g(ret(cases(0, pick(op("nat.ge", "it.n", "a"), less, 0))))).toEqual([]);
    expect(g(ret(cases(less, 0)))).toEqual([guard("nat.sub", "seat.n", "a")]);
    expect(g(ret(cases(0, less)))).toEqual([guard("nat.sub", "seat.n", "a")]);
  });

  test("the value has the range of any arm, and is one value wherever it is written", () => {
    expect(g(ret(op("nat.mul", cases("it.n", 1), "a")))).toEqual([exceeds("f", "nat.mul", NAT_TOP ** 2n)]);
    expect(g(ret(op("nat.mul", cases(3, 7), "a")))).toEqual([]);
    const whole = (name: string) => cases(`${name}.n`, 0, name);
    expect(g(iff(op("nat.ge", "a", whole("x")), [ret(op("nat.sub", "a", whole("y")))]), ret(0))).toEqual([]);
    expect(g(ret(op("nat.sub", "a", whole("it"))))).toEqual([
      { ...guard("nat.sub", "a", 'seat.status === "held" ? seat.n : 0'), guard: 'a >= (seat.status === "held" ? seat.n : 0)' },
    ]);
  });

  test("a local set to it knows what every arm does, and an arm no case is left for is not checked", () => {
    expect(g(local("least", cases(op("nat.min", "a", "it.n"), 0)), ret(op("nat.sub", "a", "least")))).toEqual([]);
    expect(g(ret({ v: "cases", on: v("seat"), name: "it", type: SEAT, arms: [{ tags: ["held", "sold", "free"], value: v(0) }], otherwise: less, at }))).toEqual([]);
  });
});

describe("optional numbers", () => {
  const maybe = (inner: K): K => ({ k: "maybe", inner, style: "undefined" });
  const opens = (of: Operand, name: string, some: Operand, none: Operand): Value => ({ v: "when", of: v(of), name, some: v(some), none: v(none), at });
  // A frontend names each inner value anew.
  let named = 0;
  const or = (of: Operand, none: Operand): Value => {
    const name = `there${named++}`;
    return opens(of, name, name, none);
  };
  const g = (...body: Stmt[]) => check(fn("f", { total: NAT, discount: maybe(NAT), small: maybe(U32) }, body));
  const present = (on: string, ...body: Stmt[]): Stmt => ({ s: "branch", on, at, arms: [{ tags: ["none"], body: [ret(0)] }, { tags: ["some"], body }], otherwise: [] });

  test("total - (discount ?? 0) asks for its guard, which clears it", () => {
    const less = op("nat.sub", "total", or("discount", 0));
    expect(g(ret(less))).toEqual([{ kind: "needs-guard", fn: "f", at, op: "nat.sub", guard: "total >= (discount ?? 0)", left: "total", right: "discount ?? 0" }]);
    expect(g(iff(op("nat.ge", "total", or("discount", 0)), [ret(less)]), ret(0))).toEqual([]);
  });

  test("where it is present, it is a number of its inner type, by its own name", () => {
    const less = op("nat.sub", "total", "discount");
    expect(g(present("small", ret(op("nat.mul", "small", 2 ** 21))))).toEqual([]);
    expect(g(present("discount", ret(op("nat.mul", "discount", "discount"))))).toEqual([exceeds("f", "nat.mul", NAT_TOP ** 2n)]);
    expect(g(present("discount", ret(less)))).toEqual([guard("nat.sub", "total", "discount")]);
    expect(g({ s: "branch", on: "discount", at, arms: [{ tags: ["none"], body: [ret(0)] }], otherwise: [] }, iff(op("nat.ge", "total", "discount"), [ret(less)]), ret(0))).toEqual([]);
  });

  test("a value with a fallback holds what either side does", () => {
    expect(g(ret(op("nat.mul", or("small", 7), 2 ** 21)))).toEqual([]);
    expect(g(ret(op("nat.mul", or("small", 2 ** 40), 2 ** 21)))).toEqual([exceeds("f", "nat.mul", 2n ** 61n)]);
  });

  test("where a value opens an optional, a comparison on its inner value guards a subtraction, and a guard names the optional", () => {
    const less = op("nat.sub", "total", "d");
    expect(g(ret(opens("discount", "d", pick(op("nat.ge", "total", "d"), less, 0), 0)))).toEqual([]);
    expect(g(ret(opens("discount", "d", pick(op("nat.ge", "d", 1), less, 0), 0)))).toEqual([guard("nat.sub", "total", "discount")]);
    expect(g(iff(op("nat.ge", "total", opens("discount", "e", op("nat.add", "e", 1), 1)), [ret(op("nat.sub", "total", opens("discount", "d", op("nat.add", "d", 1), 1)))]), ret(0))).toEqual([]);
    expect(g(ret(op("nat.sub", "total", opens("discount", "d", op("nat.add", "d", 1), 0))))).toEqual([
      { ...guard("nat.sub", "total", "discount == null ? 0 : (discount + 1)"), guard: "total >= (discount == null ? 0 : (discount + 1))" },
    ]);
  });

  test("an inner value has the range of the optional's type, and each side is checked", () => {
    expect(g(ret(opens("small", "s", op("nat.mul", "s", 2 ** 21), 0)))).toEqual([]);
    expect(g(ret(opens("discount", "d", op("nat.mul", "d", "d"), 0)))).toEqual([exceeds("f", "nat.mul", NAT_TOP ** 2n)]);
    expect(g(ret(opens("discount", "d", "d", op("nat.sub", "total", 1))))).toEqual([guard("nat.sub", "total", "1")]);
  });

  test("a test for absence is spelled as the host does", () => {
    const missing: Value = { v: "is", of: v("discount"), type: maybe(NAT), tags: ["none"], at };
    expect(g(ret(op("nat.sub", pick(missing, 0, "total"), 1)))).toEqual([{ ...guard("nat.sub", "(discount === undefined) ? 0 : total", "1"), guard: "((discount === undefined) ? 0 : total) >= 1" }]);
  });
});

describe("division and remainder need b !== 0", () => {
  test("unguarded", () => {
    expect(f(ret(over))).toEqual([guard("nat.div", "a", "b")]);
    expect(f(ret(op("nat.mod", "a", "b")))).toEqual([guard("nat.mod", "a", "b")]);
  });

  test("guarded", () => {
    for (const cond of [op("nat.ne", "b", 0), op("nat.gt", "b", 0), op("nat.gt", "b", "a")]) expect(f(iff(cond, [ret(over)]), ret(0))).toEqual([]);
    expect(f(iff(op("nat.eq", "b", 0), [ret(0)]), ret(over))).toEqual([]);
    expect(f(ret(op("nat.div", "a", 100)))).toEqual([]);
  });

  test("a division rounded up needs the same guard, and is spelled as the host writes it", () => {
    const up = op("nat.div_ceil", "a", "b");
    expect(f(ret(up))).toEqual([guard("nat.div_ceil", "a", "b")]);
    expect(f(iff(op("nat.ne", "b", 0), [ret(up)]), ret(0))).toEqual([]);
    expect(f(ret(op("nat.sub", op("nat.div_ceil", "a", 2), "c")))).toEqual([guard("nat.sub", "Math.ceil(a / 2)", "c")]);
  });

  test("a division rounded up is between its ends rounded up", () => {
    const near = (cond: Value, ...body: Stmt[]) => f(iff(cond, body), ret(0));
    const up = op("nat.div_ceil", "a", "b");
    // From 7 / 3 up to 9 / 2: at least 3, and at most 5.
    const ends = [op("nat.ge", "a", 7), op("nat.le", "a", 9), op("nat.ge", "b", 2), op("nat.le", "b", 3)].reduce((all, one) => op("bool.and", all, one));
    expect(near(ends, ret(op("nat.sub", up, 3)))).toEqual([]);
    expect(near(ends, ret(op("nat.sub", up, 4)))).toEqual([guard("nat.sub", "Math.ceil(a / b)", "4")]);
    expect(near(ends, ret(op("nat.sub", 5, up)))).toEqual([]);
    expect(near(ends, ret(op("nat.sub", 4, up)))).toEqual([guard("nat.sub", "4", "Math.ceil(a / b)")]);
  });
});

describe("calls", () => {
  const add = fn("add", { a: NAT, b: NAT }, [ret(op("nat.add", "a", "b"))]);
  const sum = call("add", "a", "b");
  const caller = (body: Value) => fn("caller", { a: NAT, b: NAT }, [ret(body)]);

  test("a call has the range of the function's own result", () => {
    expect(check(add, caller(op("nat.mul", sum, call("add", "b", "a"))))).toEqual([exceeds("caller", "nat.mul", (2n * NAT_TOP) ** 2n)]);
    expect(check(add, caller(op("nat.mul", sum, 2)))).toEqual([]);
    expect(check(add, caller(call("add", sum, sum)))).toEqual([]);
  });

  test("an argument past its parameter's type is followed into the function", () => {
    const scale = fn("scale", { a: NAT }, [ret(op("nat.mul", "a", 32))]);
    expect(check(scale)).toEqual([]);
    expect(check(caller(call("scale", op("nat.add", "a", "b"))), scale)).toEqual([exceeds("scale", "nat.mul", 64n * NAT_TOP)]);
  });

  test("a field past its type is followed through calls", () => {
    const grow = fn("grow", { s: COUNTER }, [ret(counter(op("nat.mul", "s.n", 32)))], COUNTER);
    expect(check(grow)).toEqual([]);
    expect(check(grow, fn("twice", { s: COUNTER }, [ret(call("grow", call("grow", "s")))], COUNTER))).toEqual([exceeds("grow", "nat.mul", 1024n * NAT_TOP)]);
  });

  test("a field of what a call returns is followed too, and spelled in the guard", () => {
    const grow = fn("grow", { s: COUNTER }, [ret(counter(op("nat.mul", "s.n", 32)))], COUNTER);
    const grown: Value = { v: "field", of: call("grow", "s"), field: "n", at };
    expect(check(grow, fn("f", { s: COUNTER }, [ret(op("nat.mul", grown, 2))]))).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
    expect(check(grow, fn("f", { s: COUNTER }, [ret(op("nat.sub", grown, 1))]))).toEqual([guard("nat.sub", "grow(s).n", "1")]);
  });

  test("recursion that stays in its type is exact; recursion that adds up may not be", () => {
    const again = (step: Value) => check(fn("f", { a: NAT, b: NAT }, [iff(op("nat.eq", "a", 0), [ret("b")]), ret(step)]));
    const less = op("nat.sub", "a", 1);
    expect(again(call("f", less, "b"))).toEqual([]);
    expect(again(op("nat.add", "b", call("f", less, "b")))).toEqual([exceeds("f", "nat.add", SAFE_MAX + NAT_TOP)]);
    expect(again(call("f", less, op("nat.add", "b", 1)))).toEqual([exceeds("f", "nat.add", SAFE_MAX + 1n, 1n)]);
  });

  describe("that count a number down", () => {
    const less = op("nat.sub", "a", 1);
    const isZero = op("nat.eq", "a", 0);
    const plus = (x: Operand, y: Operand) => op("nat.add", x, y);
    const f1 = (...body: Stmt[]) => fn("f", { a: NAT }, body);
    const past = (bound: number) => iff(op("bool.or", isZero, op("nat.gt", "a", bound)), [ret(0)]);
    /** `f` returns at most `hi`, and no less. */
    const reaches = (hi: bigint, one: HostFn) => {
      const caller = (room: bigint) => fn("g", { a: NAT }, [ret(plus(call("f", "a"), Number(room)))]);
      expect(check(one, caller(SAFE_MAX - hi))).toEqual([]);
      expect(check(one, caller(SAFE_MAX - hi + 1n))).toEqual([exceeds("g", "nat.add", SAFE_MAX + 1n, SAFE_MAX - hi + 1n)]);
    };

    test("a result that grows by a fixed step is at most the step for each number it can count", () => {
      reaches(NAT_TOP, f1(iff(isZero, [ret(0)]), ret(plus(1, call("f", less)))));
      reaches(100n, f1(past(100), ret(plus(1, call("f", less)))));
      reaches(700n, f1(past(100), ret(plus(plus(3, call("f", less)), 4))));
      reaches(105n, f1(iff(isZero, [ret(5)]), iff(op("nat.gt", "a", 100), [ret(0)]), local("r", call("f", less)), ret(plus("r", 1))));
      reaches(100n, f1(ret(pick(op("bool.and", op("nat.gt", "a", 0), op("nat.le", "a", 100)), plus(call("f", less), 1), 0))));
    });

    test("a step too large for the numbers it can count may exceed, and passes under a bound", () => {
      const step = 100;
      const by = (...tests: Stmt[]) => check(f1(...tests, ret(plus(step, call("f", less)))));
      expect(by(iff(isZero, [ret(0)]))).toEqual([exceeds("f", "nat.add", SAFE_MAX + BigInt(step), BigInt(step))]);
      expect(by(past(1000))).toEqual([]);
    });

    test("one that multiplies its own result, or adds it to itself, may exceed under a bound too", () => {
      const kinds = (x: Value) => check(f1(past(15), ret(x))).map((found) => found.kind);
      expect(kinds(op("nat.mul", "a", call("f", less)))).toEqual(["may-exceed"]);
      expect(kinds(plus(call("f", less), call("f", less)))).toEqual(["may-exceed"]);
      expect(check(f1(iff(isZero, [ret(0)]), ret(op("nat.min", 100, plus(1, op("nat.min", 100, call("f", less)))))))).toEqual([]);
    });
  });
});

describe("locals given a new value", () => {
  const n = local("n", "a");

  test("a guard is about the value a name had", () => {
    const enough = local("enough", op("nat.ge", "n", "b"), BOOL);
    const left = op("nat.sub", "n", "b");
    expect(f(n, iff(op("nat.ge", "n", "b"), [ret(left)]), ret(0))).toEqual([]);
    expect(f(n, iff(op("nat.ge", "n", "b"), [set("n", "c"), ret(left)]), ret(0))).toEqual([guard("nat.sub", "n", "b")]);
    expect(f(n, enough, set("n", "c"), iff(v("enough"), [ret(left)]), ret(0))).toEqual([guard("nat.sub", "n", "b")]);
    expect(f(n, enough, set("n", "c"), iff(v("enough"), [ret(minus)]), ret(0))).toEqual([]);
  });

  test("after an if, a name holds what either side left in it", () => {
    expect(f(n, iff(op("nat.lt", "n", "b"), [set("n", "b")]), ret(op("nat.sub", "n", "b")))).toEqual([]);
    expect(f(n, iff(op("nat.eq", "n", 0), [set("n", 1)]), ret(op("nat.div", "b", "n")))).toEqual([]);
    expect(f(local("n", 1), iff(op("nat.lt", "a", "b"), [set("n", 0)]), ret(op("nat.div", "b", "n")))).toEqual([guard("nat.div", "b", "n")]);
  });
});

describe("loops", () => {
  const g = (...body: Stmt[]) => check(fn("f", { xs: NATS, a: NAT, b: NAT }, body));
  const total = local("total", 0);
  const add = set("total", op("nat.add", "total", "x"));
  /** The findings on `body` where `total` has to be at most `hi` after it. */
  const most = (hi: bigint, ...body: Stmt[]) => g(...body, ret(op("nat.add", "total", { v: "lit", k: NAT, value: Number(SAFE_MAX - hi), at })));

  test("a sum over a list may exceed; one that stops at a limit doesn't", () => {
    expect(g(total, each("xs", add), ret("total"))).toEqual([exceeds("f", "nat.add", SAFE_MAX + NAT_TOP)]);
    expect(g(total, each("xs", iff(op("nat.le", "total", 1000), [add])), ret(op("nat.mul", "total", 2)))).toEqual([]);
  });

  test("a loop that only sets a local to a parameter is exact", () => {
    expect(g(total, each("xs", set("total", "a")), ret(op("nat.add", "total", "b")))).toEqual([]);
  });

  test("a guard before the loop doesn't hold for a local the loop lowers", () => {
    const lower = set("n", op("nat.sub", "n", "x"));
    expect(g(local("n", "a"), iff(op("nat.lt", "n", "b"), [ret(0)]), each("xs", iff(op("nat.ge", "n", "x"), [lower])), ret(op("nat.sub", "n", "b")))).toEqual([guard("nat.sub", "n", "b")]);
    expect(g(iff(op("nat.lt", "a", "b"), [ret(0)]), each("xs", iff(op("nat.gt", "x", 5), [ret("x")])), ret(minus))).toEqual([]);
  });

  describe("that only add to a local", () => {
    const LIST_TOP = 2n ** 32n - 1n;
    const plus = (n: Operand) => set("total", op("nat.add", "total", n));
    /** `body` in a loop, where `total` is at most `hi` after it, and no less. */
    const reaches = (hi: bigint, ...body: Stmt[]) => {
      expect(most(hi, total, each("xs", ...body))).toEqual([]);
      expect(most(hi - 1n, total, each("xs", ...body))).toEqual([exceeds("f", "nat.add", SAFE_MAX + 1n, SAFE_MAX - hi + 1n)]);
    };

    test("it is at most what the most items a list has add to it, either way round", () => {
      reaches(LIST_TOP, plus(1));
      reaches(2n * LIST_TOP, plus(2));
      reaches(LIST_TOP, set("total", op("nat.add", 1, "total")));
      expect(g(total, each("xs", plus("x")), ret("total"))).toEqual([exceeds("f", "nat.add", SAFE_MAX + NAT_TOP)]);
    });

    test("each place that adds to it counts once a round, a `continue` or a `break` among them", () => {
      const is = (n: number) => op("nat.eq", "x", n);
      reaches(3n * LIST_TOP, plus(1), iff(is(7), [{ s: "continue", at }]), iff(is(8), [plus(2), { s: "break", at }]));
    });

    test("a list a condition keeps short adds less", () => {
      const size: Value = { v: "over", how: "count", list: v("xs"), k: NAT, at };
      const short = (hi: bigint) => most(hi, total, iff(op("nat.gt", size, 5), [ret(0)]), each("xs", plus(1)));
      expect(short(5n)).toEqual([]);
      expect(short(4n)).toHaveLength(1);
    });

    test("one that adds up another is at most what the other's most adds; two that add each other up may exceed", () => {
      const other = local("other", 0);
      expect(g(total, other, each("xs", set("other", op("nat.add", "other", 1)), iff(op("nat.le", "other", 1000), [plus("other")])), ret("total"))).toEqual([]);
      const crossed = each("xs", plus("other"), set("other", op("nat.add", "other", "total")));
      expect(g(local("total", 1), other, crossed, ret("total")).map((x) => x.kind)).toEqual(["may-exceed", "may-exceed"]);
    });

    test("one added to in a loop inside it, or also set to something else, may exceed", () => {
      const past = [exceeds("f", "nat.add", SAFE_MAX + 1n, 1n)];
      expect(g(total, each("xs", { s: "each", item: "y", k: NAT, list: v("xs"), body: [plus(1)], at }), ret("total"))).toEqual(past);
      expect(g(total, each("xs", plus(1), iff(op("nat.eq", "x", 7), [set("total", "x")])), ret("total"))).toEqual(past);
    });

    test("an Int added to goes as far below what it starts at as the loop takes it", () => {
      const steps = (by: number) => g(local("n", 0, INT), each("xs", set("n", op("int.add", "n", { v: "lit", k: INT, value: by, at }))), ret(op("int.mul", "n", 2 ** 21)));
      expect(steps(-1)).toEqual([]);
      expect(steps(-2)).toEqual([exceeds("f", "int.mul", 0n, -(2n ** 22n) * LIST_TOP)]);
    });
  });

  describe("left early", () => {
    const next: Stmt = { s: "continue", at };
    const stop: Stmt = { s: "break", at };
    const large = op("nat.gt", "total", 1000);
    const sumTo = (jump: Stmt) => each("xs", iff(large, [jump]), add);

    test("the statements after a `break` or `continue` run where its condition doesn't hold", () => {
      for (const jump of [next, stop]) expect(g(total, sumTo(jump), ret(op("nat.mul", "total", 2)))).toEqual([]);
    });

    test("what a path set before it left holds after the loop, and only a `continue` brings it to the next item", () => {
      const left = (jump: Stmt) => g(total, each("xs", iff(op("nat.eq", "x", 7), [set("total", op("nat.mul", "a", 32)), jump]), set("total", op("nat.mul", "total", 1))), ret(op("nat.mul", "total", 2)));
      expect(left(stop)).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
      expect(left(next)).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
      const inBody = (jump: Stmt) => g(total, each("xs", local("twice", op("nat.mul", "total", 2)), iff(op("nat.eq", "x", 7), [set("total", op("nat.mul", "a", 32)), jump])), ret(0));
      expect(inBody(stop)).toEqual([]);
      expect(inBody(next)).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
    });

    test("a `break` under a guard doesn't hold it after a loop that can also end", () => {
      const loop = each("xs", iff(op("nat.ge", "a", "b"), [stop]));
      expect(g(loop, ret(minus))).toEqual([guard("nat.sub", "a", "b")]);
      expect(g(each("xs", iff(op("nat.lt", "a", "b"), [next]), ret(minus)), ret(0))).toEqual([]);
    });
  });

  describe("that count", () => {
    const count = (from: Operand, to: Operand, ...body: Stmt[]): Stmt => ({ s: "count", index: "i", from: v(from), to: v(to), body, at });
    const oneMore = set("total", op("nat.add", "total", 1));

    test("the index is from the low of `from` to one below the high of `to`, and a loop with no round is never walked", () => {
      const wide = 2 ** 52;
      expect(g(count(5, 10, ret(op("nat.mul", "i", wide))), ret(0))).toEqual([exceeds("f", "nat.mul", 9n * BigInt(wide), 5n * BigInt(wide))]);
      expect(g(count(0, "a", ret(op("nat.mul", "i", 64))), ret(0))).toEqual([exceeds("f", "nat.mul", 64n * (NAT_TOP - 1n))]);
      expect(g(count(0, 2, ret(op("nat.mul", "i", wide))), ret(0))).toEqual([]);
      expect(g(count(10, 10, ret(times)), ret(0))).toEqual([]);
    });

    test("the index is at least `from` and at most `to`, as they were before the loop", () => {
      expect(g(count("b", "a", ret(op("nat.sub", "i", "b"))), ret(0))).toEqual([]);
      expect(g(count("b", "a", ret(op("nat.sub", "a", "i"))), ret(0))).toEqual([]);
      expect(g(count(0, "a", ret(op("nat.sub", "i", 1))), ret(0))).toEqual([guard("nat.sub", "i", "1")]);
      expect(g(local("n", "a"), count(0, "n", set("n", op("nat.sub", "n", "i"))), ret("n"))).toEqual([guard("nat.sub", "n", "i")]);
    });

    test("the index is below `to`, and below what a difference that is `to` takes from", () => {
      const next = op("nat.add", "i", 1);
      expect(g(count(0, "a", ret(op("nat.sub", "a", next))), ret(0))).toEqual([]);
      expect(g(count(0, "a", ret(op("nat.sub", "a", op("nat.add", "i", 2)))), ret(0))).toEqual([guard("nat.sub", "a", "i + 2")]);
      for (const to of [minus, op("nat.sub", minus, 1)]) {
        expect(g(count(0, to, ret(op("nat.sub", "a", "i"))), ret(0))).toEqual([]);
        expect(g(count(0, to, ret(op("nat.sub", "a", next))), ret(0))).toEqual([]);
        expect(g(count(0, to, ret(minus)), ret(0))).toEqual([]);
        expect(g(count(0, to, ret(op("nat.sub", "b", "i"))), ret(0))).toEqual([guard("nat.sub", "b", "i")]);
      }
    });

    test("a difference needs no guard as `to`, where below zero is no round; it does as `from`, inside `to`, and as what `to` takes away", () => {
      expect(g(count(0, minus), ret(0))).toEqual([]);
      expect(g(count(0, minus), ret(minus))).toEqual([guard("nat.sub", "a", "b")]);
      expect(g(count(0, op("nat.sub", minus, 1)), ret(0))).toEqual([]);
      expect(g(count(minus, "a"), ret(0))).toEqual([guard("nat.sub", "a", "b")]);
      expect(g(count(0, op("nat.add", minus, 1)), ret(0))).toEqual([guard("nat.sub", "a", "b")]);
      expect(g(count(0, op("nat.sub", 9, minus)), ret(0))).toEqual([guard("nat.sub", "a", "b")]);
    });

    test("where `to` is a division rounded up, the index times its divisor is below what it divides", () => {
      const top = 2 ** 52;
      const times5 = op("nat.mul", "i", 5);
      const inFives = (amount: Operand): Value => op("nat.div_ceil", amount, 5);
      expect(g(count(0, inFives("a"), ret(op("nat.sub", "a", times5))), ret(0))).toEqual([]);
      expect(g(count(0, inFives("a"), ret(op("nat.sub", "a", op("nat.add", times5, 1)))), ret(0))).toEqual([]);
      expect(g(count(0, inFives("a"), ret(op("nat.sub", "a", op("nat.mul", "i", 6)))), ret(0))).toEqual([guard("nat.sub", "a", "i * 6")]);
      expect(g(count(0, op("nat.div", "a", 5), ret(op("nat.sub", "a", times5))), ret(0))).toEqual([guard("nat.sub", "a", "i * 5")]);
      // The difference it divides needs no guard: neither does what a step up or down from its ends gives.
      expect(g(count(0, inFives(minus), ret(op("nat.sub", "a", times5))), ret(0))).toEqual([]);
      expect(g(count(0, inFives(minus), ret(op("nat.sub", "a", op("nat.add", "b", times5)))), ret(0))).toEqual([]);
      expect(g(count(0, inFives(op("nat.sub", 9, minus))), ret(0))).toEqual([guard("nat.sub", "a", "b")]);
      // What is stepped to stays below the bound, where the two added on their own could go past it.
      const near = (n: Operand): Stmt => local("from", op("nat.add", "a", n));
      expect(g(near(top), count(0, inFives(op("nat.sub", op("nat.add", "b", top), "from")), ret(op("nat.add", op("nat.add", "from", times5), top - 2 ** 49))), ret(0))).toEqual([]);
    });

    test("a divisor that can be 0 says nothing of the index, and one the loop sets is what it was before", () => {
      const inBs = op("nat.div_ceil", "a", "b");
      const less = op("nat.sub", "a", op("nat.mul", "i", "k"));
      expect(g(count(0, inBs), ret(0))).toEqual([guard("nat.div_ceil", "a", "b")]);
      const by = (...body: Stmt[]) => g(local("k", 5), count(0, op("nat.div_ceil", "a", "k"), ...body), ret(0));
      expect(by(ret(less))).toEqual([]);
      expect(by(set("k", 6), ret(less))).toEqual([guard("nat.sub", "a", "i * k")]);
    });

    test("a local that stops at a limit doesn't exceed, nor one a `break` stops there", () => {
      const large = op("nat.gt", "total", 1000);
      expect(g(total, count(0, "a", iff(op("nat.le", "total", 1000), [oneMore])), ret("total"))).toEqual([]);
      expect(g(total, count(0, "a", iff(large, [{ s: "break", at }]), oneMore), ret("total"))).toEqual([]);
    });

    test("a local it adds 1 to is at most how many rounds it can have", () => {
      expect(most(NAT_TOP, total, count(0, "a", oneMore))).toEqual([]);
      expect(most(6n, local("total", 1), count(5, 10, oneMore))).toEqual([]);
      expect(most(1n, total, count(5, 6, oneMore))).toEqual([]);
      expect(most(NAT_TOP - 1n, total, count(0, "a", oneMore))).toHaveLength(1);
    });

    test("its ends are checked, once each", () => {
      expect(g(count(minus, times, ret("i")), ret(0))).toEqual([guard("nat.sub", "a", "b"), exceeds("f", "nat.mul", NAT_TOP ** 2n)]);
    });
  });

  test("an item past its type keeps its range through lists joined together", () => {
    const wide: Value = { v: "list", k: NAT, items: [op("nat.mul", "a", 32)], at };
    const joined = (...parts: Value[]): Value => ({ v: "join", k: NAT, parts, at });
    const twice = (list: Value) => g(each(list, ret(op("nat.mul", "x", 2))), ret(0));
    for (const list of [joined(wide, v("xs")), joined(v("xs"), wide)]) expect(twice(list)).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
    expect(twice(joined(v("xs"), v("xs")))).toEqual([]);
    const count: Value = { v: "over", how: "count", list: joined({ v: "list", k: NAT, items: [v("a")], at }, v("xs")), k: NAT, at };
    expect(g(ret(op("nat.sub", count, 1)))).toEqual([guard("nat.sub", "[a, ...xs].length", "1")]);
  });

  test("an item made past its type keeps its range", () => {
    const items: Value = { v: "list", k: NAT, items: [op("nat.mul", "a", 32)], at };
    expect(g(each(items, ret(op("nat.mul", "x", 2))), ret(0))).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
    expect(g(each("xs", ret(op("nat.mul", "x", 2))), ret(0))).toEqual([]);
  });
});

describe("values computed from every item of a list", () => {
  const ITEM: K = { k: "ref", name: "Item" };
  const withItem = new Map(decls).set("Item", { kind: "record", name: "Item", bendName: "Item", tsExpr: "App.Item", ctor: "Item", fields: ["qty", "priceCents"].map((name) => ({ ts: name, bend: name, type: NAT })) });
  const g = (...body: Stmt[]) => checkRanges([fn("f", { items: { k: "array", item: ITEM }, xs: NATS, a: NAT }, body)], withItem);
  const over = (how: "some" | "every" | "filter", list: Operand, body: Value): Value => ({ v: "over", how, list: v(list), item: "x", k: NAT, body, at });
  const mapped = (list: Operand, item: string, k: K, body: Value): Value => ({ v: "over", how: "map", list: v(list), item, k, to: NAT, body, at });
  const count = (list: Operand): Value => ({ v: "over", how: "count", list: v(list), k: NAT, at });
  const fold = (init: Operand, body: Operand): Value => ({ v: "over", how: "fold", list: v("xs"), item: "x", k: NAT, acc: "sum", init: v(init), to: NAT, body: v(body), at });
  const find = (list: Operand, body: Value): Value => ({ v: "over", how: "find", list: v(list), item: "x", k: NAT, body, at });

  test("a fold is found as the loop that sets one local is", () => {
    const sum = op("nat.add", "sum", "x");
    const asLoop = (body: Operand) => g(local("sum", 0), each("xs", set("sum", body)), ret("sum"));
    expect(g(ret(fold(0, sum)))).toEqual([exceeds("f", "nat.add", SAFE_MAX + NAT_TOP)]);
    expect(g(ret(fold(0, sum)))).toEqual(asLoop(sum));
    const upTo = pick(op("nat.le", "sum", 1000), sum, "sum");
    expect(g(ret(op("nat.mul", fold(0, upTo), 2)))).toEqual([]);
    expect(asLoop(upTo)).toEqual([]);
  });

  test("a fold's start and body are checked, and what it gives keeps its range", () => {
    expect(g(ret(fold(op("nat.sub", "a", 1), "sum")))).toEqual([guard("nat.sub", "a", "1")]);
    expect(g(ret(fold("a", op("nat.sub", "sum", "x"))))).toEqual([guard("nat.sub", "sum", "x")]);
    expect(g(ret(op("nat.add", fold(1, 2), 1)))).toEqual([]);
    expect(g(ret(op("nat.sub", fold("a", "x"), 1)))).toEqual([guard("nat.sub", "xs.reduce((sum, x) => x, a)", "1")]);
    expect(g(iff(op("nat.ge", fold("a", "x"), 1), [ret(op("nat.sub", fold("a", "x"), 1))]), ret(0))).toEqual([]);
    expect(g(iff(op("nat.ge", fold("a", "x"), 1), [ret(op("nat.sub", fold(0, "x"), 1))]), ret(0))).toEqual([guard("nat.sub", "xs.reduce((sum, x) => x, 0)", "1")]);
  });

  test("a find's body is checked like a some's, and it gives an item of the list", () => {
    expect(g(ret(find("xs", op("nat.gt", op("nat.sub", "a", "x"), 0))))).toEqual([guard("nat.sub", "a", "x")]);
    const orNone = (list: Operand): Value => ({ v: "when", of: find(list, op("nat.gt", "x", 0)), name: "got", some: v("got"), none: v(0), at });
    expect(g(ret(op("nat.mul", orNone("xs"), 2)))).toEqual([]);
    expect(g(ret(op("nat.mul", orNone(mapped("xs", "x", NAT, op("nat.mul", "x", 32))), 2)))).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
    expect(g(ret(op("nat.sub", orNone("xs"), 1)))).toEqual([{ ...guard("nat.sub", "xs.find((x) => x > 0) ?? 0", "1"), guard: "(xs.find((x) => x > 0) ?? 0) >= 1" }]);
  });

  test("an item's position is from 0 to one below the most items a list has", () => {
    const LAST = 2n ** 32n - 2n;
    const times = (by: number) => op("nat.mul", "i", by);
    const placed = (body: Value): Value => ({ v: "over", how: "map", list: v("xs"), item: "x", index: "i", k: NAT, to: NAT, body, at });
    const inLoop = (...body: Stmt[]): Stmt => ({ s: "each", item: "x", index: "i", k: NAT, list: v("xs"), body, at });
    const inFold = (body: Value): Value => ({ v: "over", how: "fold", list: v("xs"), item: "x", index: "i", k: NAT, acc: "sum", init: v(0), to: NAT, body, at });
    const past = [exceeds("f", "nat.mul", LAST * 2n ** 22n)];
    expect([g(ret(placed(times(2 ** 21)))), g(inLoop(ret(times(2 ** 21))), ret(0)), g(ret(inFold(times(2 ** 21))))]).toEqual([[], [], []]);
    expect([g(ret(placed(times(2 ** 22)))), g(inLoop(ret(times(2 ** 22))), ret(0)), g(ret(inFold(times(2 ** 22))))]).toEqual([past, past, past]);
    expect(g(inLoop(ret(op("nat.sub", "i", 1))), ret(0))).toEqual([guard("nat.sub", "i", "1")]);
    expect(g(inLoop(iff(op("nat.gt", "i", 0), [ret(op("nat.sub", "i", 1))])), ret(0))).toEqual([]);
    expect(g(ret(op("nat.sub", count(placed(v("i"))), 1)))).toEqual([guard("nat.sub", "xs.map((x, i) => i).length", "1")]);
    expect(g(ret(op("nat.sub", inFold(v("i")), 1)))).toEqual([guard("nat.sub", "xs.reduce((sum, x, i) => i, 0)", "1")]);
  });

  test("a position is -1 to 2^32 - 1, and its body is checked like a some's", () => {
    const position = (body: Value): Value => ({ v: "over", how: "findIndex", list: v("xs"), item: "x", k: NAT, body, at });
    expect(g(ret(position(op("nat.gt", op("nat.sub", "a", "x"), 0))))).toEqual([guard("nat.sub", "a", "x")]);
    const first = position(op("nat.gt", "x", 4));
    expect(g(ret(op("int.mul", first, 2 ** 21)))).toEqual([]);
    expect(g(ret(op("int.mul", first, 2 ** 22)))).toEqual([exceeds("f", "int.mul", (2n ** 32n - 1n) * 2n ** 22n, -(2n ** 22n))]);
    // It is one value wherever it is written, and is spelled as the host does.
    const less = op("nat.sub", first, 1);
    expect(g(ret(less))).toEqual([guard("nat.sub", "xs.findIndex((x) => x > 4)", "1")]);
    expect(g(iff(op("int.ge", first, 1), [ret(less)]), ret(0))).toEqual([]);
  });

  test("a reversed list holds what the list does", () => {
    const reversed = (list: Operand): Value => ({ v: "reverse", list: v(list), at });
    const twice = (list: Operand) => mapped(list, "x", NAT, op("nat.mul", "x", 2));
    expect(g(ret(twice(reversed("xs"))))).toEqual([]);
    expect(g(ret(twice(reversed(mapped("xs", "x", NAT, op("nat.mul", "x", 32))))))).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
    expect(g(ret(op("nat.sub", count(reversed("xs")), 1)))).toEqual([guard("nat.sub", "[...xs].reverse().length", "1")]);
    expect(g(ret(reversed(mapped("xs", "x", NAT, op("nat.sub", "a", "x")))))).toEqual([guard("nat.sub", "a", "x")]);
  });

  test("a sorted list holds what the list does, and its rule is checked with both names over the items", () => {
    const sorted = (list: Operand, body: Value): Value => ({ v: "sort", list: v(list), first: "p", second: "q", k: NAT, body, at });
    const rising = op("nat.le", "p", "q");
    const wide = mapped("xs", "x", NAT, op("nat.mul", "x", 32));
    const twice = (list: Operand) => mapped(list, "x", NAT, op("nat.mul", "x", 2));
    expect(g(ret(twice(sorted("xs", rising))))).toEqual([]);
    expect(g(ret(twice(sorted(wide, rising))))).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
    for (const name of ["p", "q"]) expect(g(ret(sorted(wide, op("nat.le", op("nat.mul", name, 2), "a"))))).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
    expect(g(ret(sorted("xs", op("nat.le", op("nat.sub", "p", "q"), "a"))))).toEqual([guard("nat.sub", "p", "q")]);
    expect(g(ret(sorted(mapped("xs", "x", NAT, op("nat.sub", "a", "x")), rising)))).toEqual([guard("nat.sub", "a", "x")]);
    // It is one value only for the same list and rule.
    const less = op("nat.sub", count(sorted("xs", rising)), 1);
    expect(g(ret(less))).toEqual([guard("nat.sub", "[...xs].sort(...).length", "1")]);
    expect(g(iff(op("nat.ge", count(sorted("xs", rising)), 1), [ret(less)]), ret(0))).toEqual([]);
    expect(g(iff(op("nat.ge", count(sorted("xs", op("nat.ge", "p", "q"))), 1), [ret(less)]), ret(0))).toEqual([guard("nat.sub", "[...xs].sort(...).length", "1")]);
  });

  test("a list of lists flattened holds what its lists do", () => {
    const flat = (...lists: Operand[]): Value => ({ v: "flat", list: { v: "list", k: NATS, items: lists.map(v), at }, at });
    const twice = (list: Operand) => mapped(list, "x", NAT, op("nat.mul", "x", 2));
    expect(g(ret(twice(flat("xs", "xs"))))).toEqual([]);
    expect(g(ret(twice(flat("xs", mapped("xs", "x", NAT, op("nat.mul", "x", 32))))))).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
    expect(g(ret(op("nat.sub", count(flat("xs")), 1)))).toEqual([guard("nat.sub", "[xs].flat().length", "1")]);
    expect(g(ret(flat(mapped("xs", "x", NAT, op("nat.sub", "a", "x")))))).toEqual([guard("nat.sub", "a", "x")]);
  });

  test("a count is 0 to 2^32 - 1", () => {
    expect(g(ret(op("nat.add", count("xs"), 1)))).toEqual([]);
    expect(g(ret(op("nat.mul", count("xs"), 2 ** 21)))).toEqual([]);
    expect(g(ret(op("nat.mul", count("xs"), 2 ** 22)))).toEqual([exceeds("f", "nat.mul", (2n ** 32n - 1n) * 2n ** 22n)]);
  });

  test("a guard on a count clears the subtraction it asks for", () => {
    const less = op("nat.sub", count("xs"), 1);
    expect(g(ret(less))).toEqual([guard("nat.sub", "xs.length", "1")]);
    expect(g(iff(op("nat.ge", count("xs"), 1), [ret(less)]), ret(0))).toEqual([]);
  });

  test("a body is checked with its item over its type, under what the path knows", () => {
    expect(g(ret(mapped("items", "i", ITEM, op("nat.mul", "i.qty", "i.priceCents"))))).toEqual([exceeds("f", "nat.mul", NAT_TOP ** 2n)]);
    const some = over("some", "xs", op("nat.gt", op("nat.sub", "a", "x"), 0));
    expect(g(ret(some))).toEqual([guard("nat.sub", "a", "x")]);
    expect(g(iff(op("nat.ge", "a", 5), [ret(over("every", "xs", op("nat.gt", op("nat.sub", "a", 5), "x")))]), ret(0))).toEqual([]);
  });

  test("an item mapped past its type keeps its range, through a filter too", () => {
    const wide = mapped("xs", "x", NAT, op("nat.mul", "x", 32));
    const twice = (list: Operand) => mapped(list, "x", NAT, op("nat.mul", "x", 2));
    expect(g(ret(twice("xs")))).toEqual([]);
    expect(g(ret(twice(wide)))).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
    expect(g(each(over("filter", wide, op("nat.gt", "x", 0)), ret(op("nat.mul", "x", 2))), ret(0))).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
  });

  test("two values are one only when their bodies are the same", () => {
    const above = (n: number) => count(over("filter", "xs", op("nat.gt", "x", n)));
    const less = op("nat.sub", above(1), 1);
    expect(g(iff(op("nat.ge", above(1), 1), [ret(less)]), ret(0))).toEqual([]);
    expect(g(iff(op("nat.ge", above(2), 1), [ret(less)]), ret(0))).toEqual([guard("nat.sub", "xs.filter((x) => x > 1).length", "1")]);
  });
});

describe("a list read by position", () => {
  const item = (list: Operand, index: Operand): Value => ({ v: "at", list: v(list), index: v(index), at });
  const part = (list: Operand, from: Operand, to?: Operand): Value => ({ v: "slice", list: v(list), from: v(from), ...(to !== undefined && { to: v(to) }), at });
  const orZero = (of: Value): Value => ({ v: "when", of, name: "there", some: v("there"), none: v(0), at });
  const g = (...body: Stmt[]) => check(fn("f", { xs: NATS, small: { k: "array", item: U32 }, a: NAT, b: NAT }, body, NATS));

  test("a slice needs no guard, whatever its ends", () => {
    for (const value of [part("xs", "a", "b"), part("xs", 2, 1), part("xs", "a"), part("xs", 0, "a"), part("xs", 1, 2)]) expect(g(ret(value))).toEqual([]);
    expect(g(iff(op("nat.le", "a", "b"), [ret(part("xs", "a", "b"))]), ret("xs"))).toEqual([]);
  });

  test("the list and each position are checked", () => {
    const less = op("nat.sub", "a", "b");
    const found = [guard("nat.sub", "a", "b")];
    for (const value of [item("xs", less), item(part("xs", less), 0), part("xs", less), part("xs", 0, less), part("xs", less, 0)]) expect(g(ret(value))).toEqual(found);
  });

  test("an item has the range of the list's items, through a slice too, and any position needs no guard", () => {
    expect(g(ret(item("xs", "a")))).toEqual([]);
    expect(g(ret(op("nat.mul", orZero(item("small", "a")), 2 ** 21)))).toEqual([]);
    expect(g(ret(op("nat.mul", orZero(item(part("xs", 1), "a")), 2 ** 21)))).toEqual([exceeds("f", "nat.mul", NAT_TOP * 2n ** 21n)]);
    const wide: Value = { v: "over", how: "map", list: v("xs"), item: "x", k: NAT, to: NAT, body: op("nat.mul", "x", 32), at };
    expect(g(ret(op("nat.mul", orZero(item(part(wide, 1), "a")), 2)))).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
  });

  test("both are spelled as the host does, and are one value only for the same list and positions", () => {
    const first = orZero(item("xs", "a"));
    expect(g(ret(op("nat.sub", first, "b")))).toEqual([guard("nat.sub", "(xs[a] ?? 0)", "b")].map((x) => ({ ...x, left: "xs[a] ?? 0" })));
    expect(g(iff(op("nat.ge", first, "b"), [ret(op("nat.sub", first, "b"))]), ret(0))).toEqual([]);
    expect(g(iff(op("nat.ge", orZero(item("xs", "b")), "b"), [ret(op("nat.sub", first, "b"))]), ret(0))).toHaveLength(1);
    const size = (list: Value): Value => ({ v: "over", how: "count", list, k: NAT, at });
    expect(g(ret(op("nat.sub", size(part("xs", 1, 2)), 1)))).toEqual([guard("nat.sub", "xs.slice(1, 2).length", "1")]);
    expect(g(ret(op("nat.sub", size(part("xs", 1)), 1)))).toEqual([guard("nat.sub", "xs.slice(1).length", "1")]);
  });
});

describe("a tuple", () => {
  const SPAN: K = { k: "ref", name: "Span" };
  const withSpan = new Map(decls).set("Span", { kind: "tuple", name: "Span", bendName: "Span", tsExpr: "App.Span", ctor: "Span", items: [NAT, U32] });
  const span = (...items: Operand[]): Value => ({ v: "tuple", items: items.map(v), k: SPAN, at });
  const item = (of: Operand, index: number): Value => ({ v: "item", of: v(of), index, at });
  const g = (...body: Stmt[]) => checkRanges([fn("f", { s: SPAN, a: NAT, b: NAT }, body)], withSpan);

  test("each of its items is checked", () => {
    const less = op("nat.sub", "a", "b");
    for (const value of [span(less, 1), span(1, less), item(span(less, 1), 1)]) expect(g(ret(value))).toEqual([guard("nat.sub", "a", "b")]);
  });

  test("an element has the range of its own type, and one made past it keeps its range", () => {
    expect(g(ret(op("nat.mul", item("s", 1), 2 ** 21)))).toEqual([]);
    expect(g(ret(op("nat.mul", item("s", 0), 2 ** 21)))).toEqual([exceeds("f", "nat.mul", NAT_TOP * 2n ** 21n)]);
    const wide = local("w", span(op("nat.mul", "a", 32), 1), SPAN);
    expect(g(wide, ret(op("nat.mul", item("w", 0), 2)))).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
    expect(g(wide, ret(op("nat.mul", item("w", 1), 2 ** 21)))).toEqual([]);
  });

  test("an element is spelled as the host does, and is one value only for the same tuple and position", () => {
    const less = op("nat.sub", item("s", 0), item("s", 1));
    expect(g(ret(less))).toEqual([guard("nat.sub", "s[0]", "s[1]")]);
    expect(g(iff(op("nat.ge", item("s", 0), item("s", 1)), [ret(less)]), ret(0))).toEqual([]);
    expect(g(iff(op("nat.ge", item("s", 1), item("s", 0)), [ret(less)]), ret(0))).toHaveLength(1);
    expect(g(ret(op("nat.sub", item(span("a", "b"), 0), 1)))).toEqual([guard("nat.sub", "[a, b][0]", "1")]);
  });
});

describe("a map read and built by key", () => {
  const mapOf = (value: K, style: "record" | "map" = "record"): K => ({ k: "map", value, style, helper: "map_of" });
  const STOCK = mapOf(NAT);
  const read = (map: Operand, key: Operand): Value => ({ v: "lookup", map: v(map), key: v(key), at });
  const built = (entries: [Operand, Operand][], base?: Operand, k = STOCK): Value => ({ v: "entries", k, entries: entries.map(([key, value]) => ({ key: v(key), value: v(value) })), ...(base !== undefined && { base: v(base) }), at });
  const orZero = (of: Value): Value => ({ v: "when", of, name: "there", some: v("there"), none: v(0), at });
  const g = (...body: Stmt[]) => check(fn("f", { stock: STOCK, small: mapOf(U32), sizes: mapOf(NAT, "map"), sku: { k: "string" }, other: { k: "string" }, a: NAT, b: NAT }, body));

  test("the map, the key, the base, and each entry's key and value are checked", () => {
    const less = op("nat.sub", "a", "b");
    const picked = pick(op("nat.gt", less, 0), "sku", "other");
    const found = [guard("nat.sub", "a", "b")];
    for (const value of [read("stock", picked), read(built([["sku", less]]), "sku"), built([[picked, "a"]]), built([["sku", less]]), built([], built([["sku", less]]))]) expect(g(ret(value))).toEqual(found);
    expect(g(ret(read("stock", "sku")))).toEqual([]);
  });

  test("a value read has the range of the map's values, those set and those of the base", () => {
    const times = (map: Value | string, n: number) => g(ret(op("nat.mul", orZero(read(map, "sku")), n)));
    expect(times("small", 2 ** 21)).toEqual([]);
    expect(times("stock", 2 ** 21)).toEqual([exceeds("f", "nat.mul", NAT_TOP * 2n ** 21n)]);
    const wide = op("nat.mul", "a", 32);
    for (const map of [built([["sku", wide]]), built([["sku", "a"], ["other", wide]], "stock"), built([["other", "a"]], built([["sku", wide]]))]) expect(times(map, 2)).toEqual([exceeds("f", "nat.mul", 64n * NAT_TOP)]);
  });

  test("both are spelled as the host does, and are one value only for the same map and key", () => {
    const less = (map: Operand, key: Operand) => op("nat.sub", orZero(read(map, key)), "b");
    const spelled = (map: Operand) => g(ret(less(map, "sku"))).map((x) => (x.kind === "needs-guard" ? x.guard : x.kind));
    expect(["stock", "sizes", built([]), built([["sku", "a"]], "stock"), built([], undefined, mapOf(NAT, "map"))].map(spelled)).toEqual([
      ["(stock[sku] ?? 0) >= b"], ["(sizes.get(sku) ?? 0) >= b"], ["({}[sku] ?? 0) >= b"], ["({ ... }[sku] ?? 0) >= b"], ["(new Map(...).get(sku) ?? 0) >= b"],
    ]);
    const guarded = (map: Operand, key: Operand) => g(iff(op("nat.ge", orZero(read(map, key)), "b"), [ret(less("stock", "sku"))]), ret(0));
    expect(guarded("stock", "sku")).toEqual([]);
    expect([guarded("stock", "other"), guarded("sizes", "sku"), guarded(built([["sku", "a"]], "stock"), "sku")].map((found) => found.length)).toEqual([1, 1, 1]);
  });
});

describe("an Int goes below zero", () => {
  const BALANCE: K = { k: "ref", name: "Balance" };
  const withBalance = new Map(decls).set("Balance", { kind: "record", name: "Balance", bendName: "Balance", tsExpr: "App.Balance", ctor: "Balance", fields: [{ ts: "cents", bend: "cents", type: INT }] });
  const g = (...body: Stmt[]) => checkRanges([fn("f", { a: INT, b: INT, xs: { k: "array", item: INT }, s: BALANCE }, body, INT)], withBalance);
  const product = op("int.mul", "a", "b");
  const within = (name: string) => op("bool.and", op("int.le", name, 1000), op("int.ge", name, -1000));

  test("a + b, a - b and -a are exact, with no guard; a * b may not be", () => {
    for (const exact of [op("int.add", "a", "b"), op("int.sub", "a", "b"), op("int.neg", "a")]) expect(g(ret(exact))).toEqual([]);
    expect(g(ret(product))).toEqual([exceeds("f", "int.mul", NAT_TOP ** 2n, -(NAT_TOP ** 2n))]);
  });

  test("a * b is exact when both are kept near zero, on both sides of it", () => {
    expect(g(iff(op("bool.and", within("a"), within("b")), [ret(product)]), ret(0))).toEqual([]);
    expect(g(iff(op("bool.and", op("int.le", "a", 1000), op("int.le", "b", 1000)), [ret(product)]), ret(0))).toEqual([exceeds("f", "int.mul", NAT_TOP ** 2n, -1000n * NAT_TOP)]);
  });

  test("a result past the exact range only below zero is found", () => {
    const below = op("int.mul", op("int.neg", "a"), "b");
    expect(g(iff(op("bool.and", op("int.ge", "a", 0), op("int.ge", "b", 0)), [ret(below)]), ret(0))).toEqual([exceeds("f", "int.mul", 0n, -(NAT_TOP ** 2n))]);
  });

  test("an absolute value goes from zero up to the larger magnitude of its operand's ends", () => {
    const size = op("int.abs", "a");
    const between = (lo: number, hi: number) => op("bool.and", op("int.ge", "a", lo), op("int.le", "a", hi));
    const scaled = ret(op("int.mul", size, 2 ** 50));
    expect(g(ret(size))).toEqual([]);
    expect(g(iff(between(-9, 3), [scaled]), ret(0))).toEqual([exceeds("f", "int.mul", 9n * 2n ** 50n)]);
    expect(g(iff(between(-3, 9), [scaled]), ret(0))).toEqual([exceeds("f", "int.mul", 9n * 2n ** 50n)]);
    expect(g(iff(between(-7, 7), [scaled]), ret(0))).toEqual([]);
    expect(g(ret(op("nat.sub", size, "b")))).toEqual([guard("nat.sub", "Math.abs(a)", "b")]);
  });

  const DIVISIONS = ["int.div_trunc", "int.div_floor", "int.rem"] as const;
  const quotient = op("int.div_trunc", "a", "b");

  test("each division and the remainder need a divisor that is not 0", () => {
    for (const name of DIVISIONS) expect(g(ret(op(name, "a", "b")))).toEqual([guard(name, "a", "b")]);
    for (const name of DIVISIONS) expect(g(ret(op(name, "a", -2)))).toEqual([]);
  });

  test("a divisor is not 0 above it, below it, and where a condition says so with numbers left on both sides", () => {
    for (const cond of [op("int.gt", "b", 0), op("int.lt", "b", 0), op("int.ne", "b", 0), op("int.ne", 0, "b")]) expect(g(iff(cond, [ret(quotient)]), ret(0))).toEqual([]);
    expect(g(iff(op("int.eq", "b", 0), [ret(0)]), ret(quotient))).toEqual([]);
    // Another number, another condition, and a new value for the name say nothing of it.
    for (const cond of [op("int.ne", "a", 0), op("int.ne", "b", 1), op("int.eq", "b", 0)]) expect(g(iff(cond, [ret(quotient)]), ret(0))).toEqual([guard("int.div_trunc", "a", "b")]);
    expect(g(local("by", "b", INT), iff(op("int.ne", "by", 0), [set("by", op("int.sub", "by", 1)), ret(op("int.rem", "a", "by"))]), ret(0))).toEqual([guard("int.rem", "a", "by")]);
  });

  test("where paths come back together, a divisor is not 0 when none of them leaves it 0", () => {
    const by = (instead: number) => g(local("by", "b", INT), iff(op("int.eq", "by", 0), [set("by", instead)]), ret(op("int.div_floor", "a", "by")));
    expect(by(-1)).toEqual([]);
    expect(by(0)).toEqual([guard("int.div_floor", "a", "by")]);
    expect(g(iff(op("int.ne", "b", 0), [local("x", 1)]), ret(quotient))).toEqual([guard("int.div_trunc", "a", "b")]);
    expect(g(iff(op("int.ne", "b", 0), [iff(op("int.gt", "a", 0), [local("x", 1)]), ret(quotient)]), ret(0))).toEqual([]);
  });

  test("what a division and a remainder can give", () => {
    const between = (name: string, lo: number, hi: number) => op("bool.and", op("int.ge", name, lo), op("int.le", name, hi));
    const near = (a: readonly [number, number], b: readonly [number, number], name: OpName) => g(iff(op("bool.and", between("a", ...a), between("b", ...b)), [ret(op("int.mul", op(name, "a", "b"), 2 ** 53))]), ret(0));
    const reaches = (lo: bigint, hi: bigint) => [exceeds("f", "int.mul", hi * 2n ** 53n, lo * 2n ** 53n)];
    expect(near([-7, 9], [2, 3], "int.div_trunc")).toEqual(reaches(-3n, 4n));
    expect(near([-7, 9], [2, 3], "int.div_floor")).toEqual(reaches(-4n, 4n));
    expect(near([-7, 9], [-3, -2], "int.div_floor")).toEqual(reaches(-5n, 3n));
    expect(near([-7, 9], [2, 5], "int.rem")).toEqual(reaches(-4n, 4n));
    expect(near([-7, 2], [-5, -3], "int.rem")).toEqual(reaches(-4n, 2n));
    // On either side of a 0 the divisor isn't, 1 and -1 give the most.
    const around = op("bool.and", op("bool.and", between("a", -7, 9), between("b", -2, 5)), op("int.ne", "b", 0));
    expect(g(iff(around, [ret(op("int.mul", quotient, 2 ** 53))]), ret(0))).toEqual(reaches(-9n, 9n));
  });

  test("a division is spelled as the host writes it", () => {
    const spelledBy = (name: OpName) => g(iff(op("int.gt", "b", 0), [ret(op("int.rem", "a", op(name, "a", "b")))]), ret(0));
    expect(DIVISIONS.map(spelledBy)).toEqual(["Math.trunc(a / b)", "Math.floor(a / b)", "a % b"].map((right) => [guard("int.rem", "a", right)]));
  });

  test("a negation is spelled as a prefix", () => {
    const size = fn("size", { a: INT }, [ret(0)]);
    const twice = call("size", op("int.neg", op("int.neg", "a")));
    expect(check(size, fn("f", { a: INT }, [ret(op("nat.sub", twice, 1))]))).toEqual([guard("nat.sub", "size(-(-a))", "1")]);
  });

  test("an Int made from a Nat is that number: its range, what is known of it, and its name", () => {
    const h = (...body: Stmt[]) => check(fn("f", { n: NAT, m: NAT }, body, INT));
    const int = op("int.from_nat", "n");
    expect(h(ret(op("int.mul", int, -32)))).toEqual([]);
    expect(h(ret(op("int.mul", int, -64)))).toEqual([exceeds("f", "int.mul", 0n, -64n * NAT_TOP)]);
    expect(h(iff(op("int.le", int, 1000), [ret(op("nat.mul", "n", "n"))]), ret(0))).toEqual([]);
    // The product is reported once, where it is computed.
    expect(h(ret(op("int.from_nat", op("nat.mul", "n", "m"))))).toEqual([exceeds("f", "nat.mul", NAT_TOP ** 2n)]);
    const size = fn("size", { a: INT }, [ret(0)]);
    expect(check(size, fn("f", { n: NAT }, [ret(op("nat.sub", call("size", int), 1))]))).toEqual([guard("nat.sub", "size(n)", "1")]);
  });

  test("a loop that takes from a balance may go past the exact range", () => {
    const fromInts: Stmt = { s: "each", item: "x", k: INT, list: v("xs"), body: [set("n", op("int.sub", "n", "x"))], at };
    expect(g(local("n", 0, INT), fromInts, ret("n"))).toEqual([exceeds("f", "int.sub", SAFE_MAX + NAT_TOP, -(SAFE_MAX + NAT_TOP))]);
  });

  test("a field holding less than its type does keeps how low it goes", () => {
    const made: Value = { v: "make", type: BALANCE, tag: undefined, fields: new Map([["cents", op("int.sub", "a", "b")]]), at };
    expect(g(local("made", made, BALANCE), ret(op("int.mul", "made.cents", 16)))).toEqual([]);
    expect(g(local("made", made, BALANCE), ret(op("int.mul", "made.cents", 32)))).toEqual([exceeds("f", "int.mul", 64n * NAT_TOP, -64n * NAT_TOP)]);
  });
});

describe("laws", () => {
  const law = (lhs: Operand, rhs: Operand, ...given: Value[]): HostLaw => ({ name: "holds", doc: [], at, params: ["a", "b", "p"].map((name) => ({ name, k: NAT })), given, lhs: v(lhs), rhs: v(rhs), k: NAT });
  const checkLaw = (l: HostLaw, ...fns: HostFn[]) => checkLawRanges([l], fns, decls);
  const needs = (left: string, right: string): RangeFinding => ({ kind: "needs-guard", fn: "holds", at, op: "nat.sub", guard: `${left} >= ${right}`, left, right });
  const square = op("nat.mul", "p", "p");

  test("p * p may exceed, on either side; under p <= 1000 it is exact", () => {
    expect(checkLaw(law(square, "p"))).toEqual([exceeds("holds", "nat.mul", NAT_TOP ** 2n)]);
    expect(checkLaw(law("p", square))).toEqual([exceeds("holds", "nat.mul", NAT_TOP ** 2n)]);
    expect(checkLaw(law(square, op("nat.mul", "p", "p"), op("nat.le", "p", 1000)))).toEqual([]);
  });

  test("a - b needs the condition a >= b", () => {
    expect(checkLaw(law(minus, 0))).toEqual([needs("a", "b")]);
    expect(checkLaw(law(minus, minus, op("nat.ge", "a", "b")))).toEqual([]);
  });

  test("a condition is checked under the ones before it", () => {
    const positive = op("nat.gt", minus, 0);
    expect(checkLaw(law("a", "a", positive))).toEqual([needs("a", "b")]);
    expect(checkLaw(law("a", "a", op("nat.ge", "a", "b"), positive))).toEqual([]);
  });

  test("a law that only calls functions has no findings, even where a function has its own", () => {
    const add = fn("add", { a: NAT, b: NAT }, [ret(op("nat.add", "a", "b"))]);
    // This function has the law's name, and a finding that checkRanges reports.
    const product = fn("holds", { a: NAT, b: NAT }, [ret(op("nat.mul", "a", "b"))]);
    expect(checkLaw(law(call("add", "a", "b"), call("add", "b", "a")), add)).toEqual([]);
    expect(checkLaw(law(call("holds", "a", "b"), call("holds", "b", "a")), product)).toEqual([]);
  });

  test("a call has the range of the function's result", () => {
    const add = fn("add", { a: NAT, b: NAT }, [ret(op("nat.add", "a", "b"))]);
    expect(checkLaw(law(op("nat.mul", call("add", "a", "b"), 32), 0), add)).toEqual([exceeds("holds", "nat.mul", 64n * NAT_TOP)]);
  });

  test("an argument past its parameter's type is found in the function, for each law that gives it", () => {
    const scale = fn("scale", { a: NAT }, [ret(op("nat.mul", "a", 32))]);
    const wide = law(call("scale", op("nat.add", "a", "b")), 0);
    const found = exceeds("holds", "nat.mul", 64n * NAT_TOP);
    expect(checkRanges([scale], decls)).toEqual([]);
    expect(checkLawRanges([wide, { ...wide, name: "again" }], [scale], decls)).toEqual([found, { ...found, fn: "again" }]);
  });
});

describe("what a law needs to stay exact", () => {
  const LAW: Omit<HostLaw, "name" | "lhs" | "rhs"> = { doc: [], params: [{ name: "a", k: NAT }, { name: "b", k: NAT }], given: [], k: NAT, at };
  const said = (laws: readonly HostLaw[], ...fns: HostFn[]) => [...lawLimits(laws, fns, decls)].map(([name, limits]) => [name, limits.map((limit) => limit.what)]);
  const product = fn("product", { a: NAT, b: NAT }, [ret(times)]);

  test("is each operation it reaches that can leave the exact range, its own and those of what it calls, as the host writes it", () => {
    const swaps: HostLaw = { ...LAW, name: "swaps", lhs: call("product", "a", "b"), rhs: call("product", "b", "a") };
    const own: HostLaw = { ...LAW, name: "own", lhs: op("nat.mul", op("nat.add", "a", "b"), "b"), rhs: v(0) };
    expect(said([swaps, own], product)).toEqual([["swaps", ["a * b"]], ["own", ["(a + b) * b"]]]);
  });

  test("is nothing where its conditions, or the function's own, keep every result in range", () => {
    const kept: HostLaw = { ...LAW, name: "kept", given: [op("nat.le", "a", 1000), op("nat.le", "b", 1000)], lhs: times, rhs: v(0) };
    const guarded = fn("guarded", { a: NAT, b: NAT }, [iff(op("nat.gt", "a", 1000), [ret(0)]), iff(op("nat.gt", "b", 1000), [ret(0)]), ret(times)]);
    const calls: HostLaw = { ...LAW, name: "calls", lhs: call("guarded", "a", "b"), rhs: v(0) };
    expect(said([kept, calls], guarded, product)).toEqual([["kept", []], ["calls", []]]);
  });

  test("is the same whichever laws are checked with it, also through a function that calls itself", () => {
    const down = fn("down", { n: NAT, by: NAT }, [iff(op("nat.eq", "n", 0), [ret(0)]), ret(op("nat.add", "by", call("down", op("nat.sub", "n", 1), "by")))]);
    const law = (name: string, lhs: Value, ...given: Value[]): HostLaw => ({ ...LAW, name, given, lhs, rhs: v(0) });
    const laws = [law("wide", call("down", op("nat.mul", "a", "b"), "b")), law("plain", call("down", "a", "b")), law("small", call("down", "a", "b"), op("nat.le", "a", 10), op("nat.le", "b", 10)), law("both", op("nat.add", call("down", "a", "b"), call("product", "a", "b")))];
    const fns = [down, product];
    // Each list of functions is a check of its own.
    const alone = laws.flatMap((one) => [...lawLimits([one], [...fns], decls)]);
    expect([...lawLimits(laws, [...fns], decls)]).toEqual(alone);
    expect([...lawLimits(laws.toReversed(), [...fns], decls)].toReversed()).toEqual(alone);
    expect(checkLawRanges(laws, [...fns], decls)).toEqual(laws.flatMap((one) => checkLawRanges([one], [...fns], decls)));
  });

  test("is a running total in a loop, once", () => {
    const sum = fn("sum", { ns: NATS }, [local("total", 0), each("ns", set("total", op("nat.add", "total", "x"))), ret("total")]);
    const twice: HostLaw = { ...LAW, name: "twice", params: [{ name: "ns", k: NATS }], lhs: call("sum", "ns"), rhs: call("sum", "ns") };
    expect(said([twice], sum)).toEqual([["twice", ["total + x"]]]);
  });
});
