// What a program loses when it is tidied, and what it keeps.
import { describe, expect, test } from "bun:test";
import type { Binder, Exp, Term } from "../../src/compiler/block.ts";
import { faultsIn } from "../../src/compiler/check.ts";
import { tidy } from "../../src/compiler/tidy.ts";
import { BOOL, type K, NAT, STRING } from "../../src/ir.ts";
import { arm, b, bind, block, bool, doing, each, field, fn, jump, law, listOf, loop, make, match, nat, none, op, optional, programOf, ret, SHAPE, some, text, v, when } from "./build.ts";

const PARAMS: readonly Binder[] = [b("n", NAT), b("xs", listOf(NAT)), b("s", SHAPE), b("q", optional(NAT))];

/** `body`, tidied, in a function of `n`, `xs`, `s` and `q`. Neither it nor the result breaks a rule of block form. */
const tidied = (body: Term, result: K = NAT): Term => {
  const { program, types } = programOf([fn("f", PARAMS, result, body)]);
  expect(faultsIn(program, types)).toEqual([]);
  const after = tidy(program);
  expect(faultsIn(after, types)).toEqual([]);
  return after.fns[0]?.body ?? body;
};

const n = v("n");
const s = v("s");
const add = (one: Exp, other: Exp): Exp => op("nat.add", one, other);
const more = add(n, nat(1));
const rare = op("nat.eq", n, nat(7));
const items = each(v("xs"), b("x", NAT));
const zero = (): Term => ret(nat(0));

describe("a `let`", () => {
  test("never read goes, with what only it read", () => {
    expect(tidied(bind(b("a", NAT), more, bind(b("c", NAT), add(v("a"), v("a")), ret(n))))).toEqual(ret(n));
  });

  test("that is read stays, and one that is another name is that name", () => {
    const kept = bind(b("a", NAT), more, ret(add(v("a"), v("a"))));
    expect(tidied(kept)).toEqual(kept);
    expect(tidied(bind(b("a", NAT), n, ret(add(v("a"), v("a")))))).toEqual(ret(add(n, n)));
  });

  test("that says more of a value's case than the value's own name stays", () => {
    const kept = bind(b("a", SHAPE, ["circle"]), s, ret(field(v("a"), "r")));
    expect(tidied(kept)).toEqual(kept);
  });
});

describe("a loop's parameter", () => {
  const summing = (last: Exp, ...more2: readonly Exp[]): Term => jump("next", add(v("sum"), last), ...more2);
  const SUM = [b("sum", NAT), nat(0)] as const;

  test("that every round passes on is what it starts as", () => {
    const done = (limit: Exp): Term => ret(op("nat.min", v("sum"), limit));
    expect(tidied(loop("next", items, [SUM, [b("limit", NAT), n]], summing(v("x"), v("limit")), done(v("limit"))))).toEqual(loop("next", items, [SUM], summing(v("x")), done(n)));
    expect(tidied(loop("next", items, [SUM, [b("limit", NAT), more]], summing(v("x"), v("limit")), done(v("limit"))))).toEqual(bind(b("limit", NAT), more, loop("next", items, [SUM], summing(v("x")), done(v("limit")))));
  });

  test("that is only read to pass it on goes", () => {
    expect(tidied(loop("next", items, [SUM, [b("seen", NAT), nat(0)]], summing(v("x"), add(v("seen"), nat(1))), ret(v("sum"))))).toEqual(loop("next", items, [SUM], summing(v("x")), ret(v("sum"))));
  });

  test("that changes on one path stays", () => {
    const kept = loop("next", items, [[b("last", NAT), n]], when(op("nat.eq", v("x"), nat(7)), jump("next", v("x")), jump("next", v("last"))), ret(v("last")));
    expect(tidied(kept)).toEqual(kept);
  });

  test("passed through a loop inside is still what it starts as", () => {
    const nested = (by: Exp, outer: readonly (readonly [Binder, Exp])[], inner: readonly (readonly [Binder, Exp])[], round: readonly Exp[], end: readonly Exp[]): Term =>
      loop("outer", items, [SUM, ...outer], loop("inner", each(v("xs"), b("y", NAT)), [[b("sum.2", NAT), v("sum")], ...inner], jump("inner", add(v("sum.2"), by), ...round), jump("outer", v("sum.2"), ...end)), ret(v("sum")));
    expect(tidied(nested(v("k.2"), [[b("k", NAT), n]], [[b("k.2", NAT), v("k")]], [v("k.2")], [v("k.2")]))).toEqual(nested(n, [], [], [], []));
  });

  test("passed on by the name an arm has for it is the same value", () => {
    const [circle, square, dot] = [b("c", SHAPE, ["circle"]), b("d", SHAPE, ["square"]), b("e", SHAPE, ["dot"])];
    const round = (on: Exp, ...args: readonly Exp[]): Term => match(on, SHAPE, [arm("circle", jump("next", ...args), circle), arm("square", zero(), square), arm("dot", ret(nat(2)), dot)]);
    expect(tidied(loop("next", items, [[b("cur", SHAPE), s]], round(v("cur"), v("c")), zero()))).toEqual(loop("next", items, [], round(s), zero()));
  });
});

describe("a block", () => {
  test("that nobody jumps to goes, and one with one jump is written there", () => {
    expect(tidied(block("on", [], ret(n), zero()))).toEqual(ret(n));
    expect(tidied(block("on", [b("a", NAT)], when(rare, jump("on", more), zero()), ret(add(v("a"), v("a")))))).toEqual(when(rare, bind(b("a", NAT), more, ret(add(v("a"), v("a")))), zero()));
  });

  test("with two jumps stays, without the parameters that are the same in both or that nobody reads", () => {
    const start = (one: readonly Exp[], other: readonly Exp[]): Term => when(rare, jump("on", ...one), jump("on", ...other));
    expect(tidied(block("on", [b("a", NAT), b("c", NAT), b("d", NAT)], start([n, nat(1), nat(3)], [n, nat(2), nat(4)]), ret(add(v("a"), v("c")))))).toEqual(block("on", [b("c", NAT)], start([nat(1)], [nat(2)]), ret(add(n, v("c")))));
  });

  test("given one value under the name that each arm has for it, reads the value itself", () => {
    const [circle, square, dot] = [b("c", SHAPE, ["circle"]), b("d", SHAPE, ["square"]), b("e", SHAPE, ["dot"])];
    const start = (...args: readonly (readonly Exp[])[]): Term => match(s, SHAPE, [arm("circle", jump("on", ...(args[0] ?? [])), circle), arm("square", jump("on", ...(args[1] ?? [])), square), arm("dot", jump("on", ...(args[2] ?? [])), dot)]);
    const body = (of: Exp): Term => ret(op("string.repeat", field(of, "name"), v("t")));
    expect(tidied(block("on", [b("a", SHAPE), b("t", NAT)], start([v("c"), nat(1)], [v("d"), nat(2)], [v("e"), nat(3)]), body(v("a"))), STRING)).toEqual(block("on", [b("t", NAT)], start([nat(1)], [nat(2)], [nat(3)]), body(s)));
  });

  test("whose parameter says more of its value's case gives it that name in the body", () => {
    const A = b("a", SHAPE, ["circle"]);
    const start = (...of: readonly Exp[]): Term => when(rare, jump("on", ...of, nat(1)), jump("on", ...of, nat(2)));
    const body = ret(add(field(v("a"), "r"), v("t")));
    expect(tidied(block("on", [A, b("t", NAT)], start(s), body))).toEqual(block("on", [b("t", NAT)], start(), bind(A, s, body)));
  });
});

describe("a `match` on a value whose case is known", () => {
  test("goes to that arm, with what is inside the value under the arm's name", () => {
    const opened = (on: Exp): Term => match(on, optional(NAT), [arm("none", zero()), arm("some", ret(add(v("a"), v("a"))), b("a", NAT))]);
    expect(tidied(opened(some(optional(NAT), n)))).toEqual(ret(add(n, n)));
    expect(tidied(opened(some(optional(NAT), more)))).toEqual(bind(b("a", NAT), more, ret(add(v("a"), v("a")))));
    expect(tidied(opened(none(optional(NAT))))).toEqual(zero());
    expect(tidied(when(bool(false), zero(), ret(n)))).toEqual(ret(n));
    const dot = make(SHAPE, "dot", { name: text("") });
    expect(tidied(match(dot, SHAPE, [arm("circle", zero(), b("c", SHAPE, ["circle"])), arm("square", zero(), b("d", SHAPE, ["square"])), arm("dot", ret(n), b("e", SHAPE, ["dot"]))]))).toEqual(ret(n));
  });

  test("with one arm that isn't dead goes, unless the arm reads what it opens", () => {
    const only = (body: Term): Term => match(v("q"), optional(NAT), [arm("some", body, b("a", NAT))], "none");
    expect(tidied(only(ret(n)))).toEqual(ret(n));
    expect(tidied(only(ret(v("a"))))).toEqual(only(ret(v("a"))));
    expect(tidied(match(rare, BOOL, [arm("true", ret(n))], "false"))).toEqual(ret(n));
  });

  test("takes with it the jumps of the arms that go", () => {
    expect(tidied(block("on", [b("a", NAT)], when(bool(true), jump("on", nat(1)), jump("on", nat(2))), ret(v("a"))))).toEqual(ret(nat(1)));
  });
});

test("a `do` that only returns a value is that value, also where that is only so once it is tidy", () => {
  expect(tidied(ret(doing(NAT, ret(more))))).toEqual(ret(more));
  expect(tidied(bind(b("a", NAT), doing(NAT, when(bool(true), ret(n), zero())), ret(add(v("a"), v("a")))))).toEqual(ret(add(n, n)));
  const kept = ret(doing(NAT, when(rare, ret(n), zero())));
  expect(tidied(kept)).toEqual(kept);
});

test("the sides and conditions of a law are tidied too", () => {
  const { program } = programOf([], [law("l", [b("n", NAT)], NAT, doing(NAT, bind(b("a", NAT), n, ret(v("a")))), doing(NAT, ret(n)), doing(BOOL, ret(rare)))]);
  expect(tidy(program).laws).toEqual([law("l", [b("n", NAT)], NAT, n, n, rare)]);
});

test("a program with nothing to drop is given back as it is", () => {
  const { program } = programOf([fn("f", PARAMS, NAT, loop("next", items, [[b("sum", NAT), nat(0)]], jump("next", add(v("sum"), v("x"))), ret(v("sum"))))]);
  expect(tidy(program).fns[0]).toBe(program.fns[0]);
});
