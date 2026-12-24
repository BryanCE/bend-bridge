// Block form run in TypeScript, with the limits and results that run-host.test.ts has for the host IR.
import { describe, expect, test } from "bun:test";
import type { BlockFn, Exp, Term } from "../../src/compiler/block.ts";
import { blockProgram, type BlockRunner } from "../../src/compiler/run.ts";
import { BOOL, INT, type K, NAT, STRING } from "../../src/ir.ts";
import type { HostRun } from "../../src/run/calls.ts";
import { arm, b, bind, block, bool, call, doing, each, fn, int, item, jump, law, list, listOf, loop, match, nat, numbers, op, optional, over, programOf, ret, SIZE, stop, text, v, when } from "./build.ts";
import { cases, everyNode } from "./every-node.ts";

const ready = (...fns: readonly BlockFn[]): BlockRunner => {
  const { program, types } = programOf(fns);
  return blockProgram(program, types);
};
/** What `first` gives, which may call `others`. */
const run = (args: readonly unknown[], first: BlockFn, ...others: readonly BlockFn[]): HostRun => ready(first, ...others).run(first.id, args);
const value = (x: unknown): HostRun => ({ kind: "value", value: x });
const n = v("n");

test.each(cases.flatMap(({ fn: { name }, gives }) => gives.map(([args, given]): [string, readonly unknown[], unknown] => [name, args, given])))("%s of %j", (name, args, given) => {
  expect(blockProgram(everyNode.program, everyNode.types).run(name, args)).toEqual(value(given));
});

describe("jumps", () => {
  test("the arguments of one are all computed before any is put in its place", () => {
    const fib = fn("fib", [b("n", NAT)], NAT, loop("next", numbers(nat(0), n, b("i", NAT)), [[b("a", NAT), nat(0)], [b("c", NAT), nat(1)]], jump("next", v("c"), op("nat.add", v("a"), v("c"))), ret(v("a"))));
    expect([0, 1, 10, 50].map((times) => run([times], fib))).toEqual([0, 1, 55, 12_586_269_025].map(value));
  });

  test("one goes out of two loops, and one inside goes on with the outer loop", () => {
    const f = (atZero: Term): BlockFn => fn("f", [b("rows", listOf(listOf(NAT)))], NAT, block("out", [b("hit", NAT)],
      loop("outer", each(v("rows"), b("row", listOf(NAT))), [[b("seen", NAT), nat(0)]],
        loop("inner", each(v("row"), b("x", NAT)), [], when(op("nat.eq", v("x"), nat(0)), atZero, jump("inner")), jump("outer", op("nat.add", v("seen"), nat(1)))),
        jump("out", v("seen"))),
      ret(op("nat.add", v("hit"), nat(100)))));
    const rows = [[1], [2, 0, 3], [4]];
    expect(run([rows], f(jump("out", nat(7))))).toEqual(value(107));
    expect(run([rows], f(jump("outer", v("seen"))))).toEqual(value(102));
  });

  test("the code after a block runs whichever path jumps to it, and a path that returns skips it", () => {
    const f = fn("f", [b("n", NAT)], NAT, block("on", [b("p", NAT)],
      when(op("nat.eq", n, nat(0)), ret(nat(9)), when(op("nat.eq", n, nat(1)), jump("on", nat(10)), jump("on", n))),
      ret(op("nat.add", v("p"), nat(1)))));
    expect([0, 1, 2].map((x) => run([x], f))).toEqual([9, 11, 3].map(value));
  });

  test("a `do` in a loop gives its own value, and its blocks are its own", () => {
    const twice = doing(NAT, block("on", [b("p", NAT)], jump("on", v("x")), ret(op("nat.mul", v("p"), nat(2)))));
    const f = fn("f", [b("xs", listOf(NAT))], NAT, loop("next", each(v("xs"), b("x", NAT)), [[b("total", NAT), nat(0)]], jump("next", op("nat.add", v("total"), twice)), ret(v("total"))));
    expect(run([[1, 2, 3]], f)).toEqual(value(12));
  });

  test("ten thousand statements in a row take no room on the stack", () => {
    const long = Array.from({ length: 10_000 }, (_, i) => i).reduceRight<Term>((rest, i) => bind(b(`x.${i + 2}`, NAT), n, rest), ret(n));
    expect(run([3], fn("long", [b("n", NAT)], NAT, long))).toEqual(value(3));
  });
});

describe("a run with no value", () => {
  test("a `stop` that is reached says why, in which function, and where", () => {
    const f = fn("f", [b("n", NAT)], NAT, when(op("nat.eq", n, nat(0)), stop("n is above 0"), ret(n)));
    expect(run([1], f)).toEqual(value(1));
    expect(run([0], f)).toEqual({ kind: "stuck", why: "a path runs that was said never to: n is above 0, in `f` (app.ts:1)" });
  });

  test("a value of a case said to be dead, and of one with no arm", () => {
    const f = (...dead: readonly string[]): BlockFn => fn("f", [b("z", SIZE)], NAT, match(v("z"), SIZE, [arm("small", ret(nat(1)))], ...dead));
    expect(run(["large"], f("large"))).toEqual({ kind: "stuck", why: "a value of the case `large` comes to a match where that case is said to be dead, in `f` (app.ts:1)" });
    expect(run(["large"], f())).toEqual({ kind: "stuck", why: "a match has no arm for `large`, in `f` (app.ts:1)" });
    const always = fn("f", [b("on", BOOL)], NAT, match(v("on"), BOOL, [arm("true", ret(nat(1)))], "false"));
    expect(run([true], always)).toEqual(value(1));
    expect(run([false], always).kind).toBe("stuck");
  });

  test("an unknown function, a name not bound, and a call that leaves an argument out", () => {
    const f = (body: Exp): BlockFn => fn("f", [b("n", NAT)], NAT, ret(body));
    expect(run([1], f(call("gone", n)))).toEqual({ kind: "stuck", why: "no function `gone`" });
    expect(run([1], f(v("m")))).toEqual({ kind: "stuck", why: "`m` isn't bound (app.ts:1)" });
    expect(run([], f(n))).toEqual({ kind: "stuck", why: "`n` isn't bound (app.ts:1)" });
    expect(ready().run("f", [])).toEqual({ kind: "stuck", why: "no function `f`" });
  });

  test("both sides of an `and` are computed, though the first settles it", () => {
    const never = fn("never", [], BOOL, stop("never"));
    expect(run([], fn("f", [], BOOL, ret(op("bool.and", bool(false), call("never")))), never).kind).toBe("stuck");
  });

  test("a whole number past what JavaScript holds exactly", () => {
    const TOP = 2 ** 53 - 1;
    const f = (body: Exp, type: K): BlockFn => fn("f", [], type, ret(body));
    expect(run([], f(op("nat.add", nat(TOP - 1), nat(1)), NAT))).toEqual(value(TOP));
    expect(run([], f(op("nat.add", nat(TOP), nat(1)), NAT))).toEqual({ kind: "inexact", why: "`nat.add` gave 9007199254740992, past 2^53 - 1 (app.ts:1)" });
    expect(run([], f(op("int.sub", int(-TOP), int(1)), INT))).toEqual({ kind: "inexact", why: "`int.sub` gave -9007199254740992, past 2^53 - 1 (app.ts:1)" });
  });
});

describe("calls deeper than the JavaScript stack has room for", () => {
  const less = op("nat.sub", n, nat(1));
  const isZero = op("nat.eq", n, nat(0));

  test("a function calls itself up to the limit, and one call more is stuck, however deep its code nests", () => {
    // `n` added to the answer for one less, inside as many additions of 0 as `padding`.
    const sum = (padding: number): BlockFn => {
      const padded = Array.from({ length: padding }).reduce<Exp>((x) => op("nat.add", x, nat(0)), op("nat.add", n, call("sum", less)));
      return fn("sum", [b("n", NAT)], NAT, when(isZero, ret(nat(0)), ret(padded)));
    };
    for (const padding of [0, 5, 60, 1200]) {
      expect(run([10_000], sum(padding))).toEqual(value(50_005_000));
      expect(run([10_001], sum(padding))).toEqual({ kind: "stuck", why: "more than 10000 calls deep, at `sum`" });
    }
  });

  test("each call of a function that makes several gets its own answer, in a loop and beside others", () => {
    const twice = fn("twice", [b("n", NAT)], NAT, ret(op("nat.add", n, n)));
    // At every depth: twice each of 0, 1 and 2, which are 6 in all, then the answer for one less, then twice `n`.
    const f = fn("f", [b("n", NAT)], NAT, when(isZero, ret(nat(0)),
      loop("next", numbers(nat(0), nat(3), b("i", NAT)), [[b("total", NAT), nat(0)]],
        jump("next", op("nat.add", v("total"), call("twice", v("i")))),
        ret(op("nat.sub", op("nat.add", op("nat.add", v("total"), call("f", less)), call("twice", n)), n)))));
    for (const times of [1, 90, 1000, 5000]) expect(run([times], f, twice)).toEqual(value(6 * times + (times * (times + 1)) / 2));
  });
});

describe("a program", () => {
  const small = fn("small", [b("n", NAT)], BOOL, ret(op("nat.lt", n, nat(10))));
  const other = fn("other", [b("n", NAT)], STRING, ret(text("large")));
  const name = fn("name", [b("n", NAT)], STRING, when(call("small", n), ret(text("small")), ret(call("other", n))));
  const isNamed = law("is_named", [b("n", NAT), b("s", STRING)], STRING, call("name", n), v("s"), op("nat.gt", n, nat(2)));
  const { program, types } = programOf([small, other, name], [isNamed]);
  const all = blockProgram(program, types);
  const neverSmall = all.with({ ...small, body: ret(bool(false)) });

  test("with another function in place of one of its own is another program, and the first stays as it was", () => {
    expect([all, neverSmall, all].map((p) => p.run("name", [3]))).toEqual(["small", "large", "small"].map(value));
  });

  test("tells the functions a run calls, and the numbers and strings they are written with", () => {
    const seen: string[] = [];
    all.noting((id) => seen.push(id)).run("name", [30]);
    expect(seen).toEqual(["name", "small", "other"]);
    expect(all.literals("name")).toEqual(new Set(["small", "large", 10]));
    expect(all.literals("is_named")).toEqual(new Set(["small", "large", 10, 2]));
  });

  test("runs a law as a function that gives its two sides, or none where a condition is false", () => {
    expect(all.run("is_named", [3, "a"])).toEqual(value(["small", "a"]));
    expect(all.run("is_named", [1, "a"])).toEqual(value([]));
  });

  test("gives a law's conditions and sides to be run one at a time, by a program with a changed function too", () => {
    const code = all.law("is_named");
    if (!code) throw new Error("the law has no code");
    expect([...code.given, code.lhs, code.rhs].map((part) => all.evaluate(part, [3, "a"]))).toEqual([true, "small", "a"].map(value));
    expect(neverSmall.evaluate(code.lhs, [3, "a"])).toEqual(value("large"));
    expect(all.law("gone")).toBeUndefined();
  });
});

test("a body runs for each item with the names of the function around it", () => {
  const xs = list(NAT, nat(1), nat(2));
  const products = over("map", xs, b("y", NAT), NAT, ret(op("nat.add", n, op("nat.mul", v("x"), v("y")))));
  expect(run([10], fn("f", [b("n", NAT)], listOf(listOf(NAT)), ret(over("map", xs, b("x", NAT), listOf(NAT), ret(products)))))).toEqual(value([[11, 12], [12, 14]]));
  const itemOrN = match(item(xs, n), optional(NAT), [arm("none", ret(n)), arm("some", ret(v("p")), b("p", NAT))]);
  expect([1, 10].map((x) => run([x], fn("g", [b("n", NAT)], NAT, ret(doing(NAT, itemOrN)))))).toEqual([2, 10].map(value));
});
