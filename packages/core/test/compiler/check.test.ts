// Each rule of block form, broken once, and a program that breaks none.
import { describe, expect, test } from "bun:test";
import { eachInside, type Exp, type Term } from "../../src/compiler/block.ts";
import { faultsIn } from "../../src/compiler/check.ts";
import { scopeOf, typeOfExp } from "../../src/compiler/type-of.ts";
import { BOOL, INT, type K, NAT, STRING } from "../../src/ir.ts";
import { arm, b, bind, block, bool, call, count, doing, each, entries, field, flat, fn, int, item, join, jump, LABEL, law, list, listing, listOf, lit, lookup, loop, make, mapOf, match, nat, none, numbers, op, optional, over, PAIR, POINT, programOf, ret, series, SHAPE, SIZE, slice, some, sort, stop, text, v, when } from "./build.ts";
import { everyNode } from "./every-node.ts";

/** What is wrong with a function of `n`, `xs`, `s` and `m` that is `body`. */
const wrongWith = (body: Term, result: K = NAT): readonly string[] => {
  const { program, types } = programOf([fn("f", [b("n", NAT), b("xs", listOf(NAT)), b("s", SHAPE), b("m", mapOf(NAT))], result, body), fn("half", [b("k", NAT)], NAT, ret(v("k")))]);
  return faultsIn(program, types);
};
const inF = (...faults: readonly string[]): readonly string[] => faults.map((fault) => `${fault}, in \`f\` (app.ts:1)`);
const n = v("n");
const xs = v("xs");
const zero = ret(nat(0));

/** Every kind of value and term, so that a new one can't be left out of the program that has them all. */
const KINDS: Readonly<Record<Exp["e"] | Term["t"], true>> = {
  name: true, lit: true, op: true, call: true, make: true, field: true, none: true, some: true, do: true, list: true, join: true, over: true, count: true, sort: true, series: true,
  reverse: true, flat: true, item: true, slice: true, lookup: true, entries: true, listing: true, return: true, let: true, match: true, block: true, loop: true, jump: true, stop: true,
};

test("a program with every value and term in it breaks no rule", () => {
  const { program, types } = everyNode;
  const found = new Set<string>();
  const exp = (e: Exp): void => { found.add(e.e); eachInside(e, { exp, term }); };
  const term = (t: Term): void => { found.add(t.t); eachInside(t, { exp, term }); };
  for (const { body } of program.fns) term(body);
  expect([...found].toSorted()).toEqual(Object.keys(KINDS).toSorted());
  expect(faultsIn(program, types)).toEqual([]);
});

describe("names", () => {
  test("one bound twice", () => {
    expect(wrongWith(bind(b("a", NAT), n, bind(b("a", NAT), n, ret(v("a")))))).toEqual(inF("`a` is bound twice"));
    expect(wrongWith(when(bool(true), bind(b("a", NAT), n, ret(v("a"))), bind(b("a", NAT), n, ret(v("a")))))).toEqual(inF("`a` is bound twice"));
    expect(wrongWith(bind(b("n", NAT), nat(1), ret(n)))).toEqual(inF("`n` is bound twice"));
  });

  test("one read where nothing binds it, or outside the code that sees it", () => {
    expect(wrongWith(ret(v("gone")))).toEqual(inF("`gone` is read, and nothing binds it"));
    expect(wrongWith(bind(b("a", NAT), doing(NAT, bind(b("c", NAT), n, ret(v("c")))), ret(v("c"))))).toEqual(inF("`c` is read outside the code that sees it"));
  });

  test("one bound in a block's `start` and read in its `body`, and a loop's item read after its rounds", () => {
    expect(wrongWith(block("on", [b("p", NAT)], bind(b("a", NAT), n, jump("on", v("a"))), ret(v("a"))))).toEqual(inF("`a` is read outside the code that sees it"));
    expect(wrongWith(loop("next", each(xs, b("x", NAT)), [], jump("next"), ret(v("x"))))).toEqual(inF("`x` is read outside the code that sees it"));
  });

  test("one said to be a case its type doesn't have", () => {
    expect(wrongWith(bind(b("a", SHAPE, ["cube"]), v("s"), zero))).toEqual(inF("`a` is said to be `cube`, which is no case of Shape"));
  });
});

describe("jumps", () => {
  test("one to a label that isn't there, or isn't around it", () => {
    expect(wrongWith(jump("gone"))).toEqual(inF("a jump goes to `gone`, and no block or loop around it has that label"));
    expect(wrongWith(block("on", [], jump("on"), jump("on")))).toEqual(inF("a jump goes to `on` from outside its `start`"));
    expect(wrongWith(loop("next", each(xs, b("x", NAT)), [], jump("next"), jump("next")))).toEqual(inF("a jump goes to `next` from outside its rounds"));
  });

  test("one with the wrong number of arguments, or the wrong type of one", () => {
    expect(wrongWith(block("on", [b("p", NAT)], jump("on"), ret(v("p"))))).toEqual(inF("`on` takes 1 value(s), and is given 0"));
    expect(wrongWith(block("on", [b("p", NAT)], jump("on", text("a")), ret(v("p"))))).toEqual(inF("value 1 given to `on` is a string, where a Nat goes"));
    expect(wrongWith(loop("next", numbers(nat(0), n, b("i", NAT)), [[b("p", NAT), bool(true)]], jump("next", v("p")), ret(v("p"))))).toEqual(inF("value 1 given to the first round of `next` is a bool, where a Nat goes"));
  });

  test("one out of a `do`, or out of the body of a value", () => {
    const out = inF("a jump goes to `on` out of the value it is computed in");
    expect(wrongWith(block("on", [], ret(doing(NAT, jump("on"))), zero))).toEqual(out);
    expect(wrongWith(block("on", [], ret(count(over("map", xs, b("x", NAT), NAT, jump("on")))), zero))).toEqual(out);
    expect(wrongWith(block("on", [], ret(doing(NAT, block("in", [], jump("in"), zero))), zero))).toEqual([]);
  });

  test("a label used twice", () => {
    expect(wrongWith(block("on", [], zero, block("on", [], jump("on"), zero)))).toEqual(inF("the label `on` is used twice"));
  });
});

describe("matches", () => {
  const small = arm("small", zero);
  const large = arm("large", zero);
  const size = make(SIZE, "small");

  test("arms that are missing, doubled, unknown, dead or out of order", () => {
    expect(wrongWith(match(size, SIZE, [small]))).toEqual(inF("there is no arm for `large`"));
    expect(wrongWith(match(size, SIZE, [small], "large"))).toEqual([]);
    expect(wrongWith(match(size, SIZE, [small, small, large]))).toEqual(inF("there are two arms for `small`"));
    expect(wrongWith(match(size, SIZE, [small, large, arm("huge", zero)]))).toEqual(inF("there is an arm for `huge`, which is no case of Size"));
    expect(wrongWith(match(size, SIZE, [small, large], "large"))).toEqual(inF("there is an arm for `large`, which is said to be dead"));
    expect(wrongWith(match(size, SIZE, [small, large], "huge"))).toEqual(inF("`huge` is said to be dead, and is no case of Size"));
    expect(wrongWith(match(size, SIZE, [large, small]))).toEqual(inF("the arm for `small` is out of the order its type is declared in"));
  });

  test("an arm that binds no name for what its case holds, or one of the wrong type, or one where nothing is held", () => {
    const present = some(optional(NAT), n);
    const absent = arm("none", zero);
    expect(wrongWith(match(present, optional(NAT), [absent, arm("some", zero)]))).toEqual(inF("the arm `some` binds no name for its value"));
    expect(wrongWith(match(present, optional(NAT), [absent, arm("some", zero, b("h", STRING))]))).toEqual(inF("`h` is bound as a string, and holds a Nat"));
    expect(wrongWith(match(present, optional(NAT), [arm("none", zero, b("h", NAT)), arm("some", ret(v("i")), b("i", NAT))]))).toEqual(inF("the arm `none` binds `h`, and that case holds nothing"));
    expect(wrongWith(match(v("s"), SHAPE, [arm("circle", zero, b("c", SHAPE))], "square", "dot"))).toEqual(inF("`c` isn't said to be of its arm's one case, `circle`"));
  });

  test("a value of another type, and a type that has no cases", () => {
    expect(wrongWith(match(n, SIZE, [small, large]))).toEqual(inF("the value matched is a Nat, where a Size goes"));
    expect(wrongWith(match(n, NAT, []))).toEqual(inF("a Nat has no cases to match"));
    expect(wrongWith(match(make(POINT, undefined, { x: n, y: n }), POINT, []))).toEqual(inF("a Point has no cases to match"));
  });
});

describe("values of the wrong type", () => {
  test.each<[string, Term, string]>([
    ["returned", ret(bool(true)), "the value returned is a bool, where a Nat goes"],
    ["bound", bind(b("a", NAT), text("a"), ret(v("a"))), "the value of `a` is a string, where a Nat goes"],
    ["given to an operation", ret(op("nat.add", n, int(1))), "value 2 given to `nat.add` is a Int, where a Nat goes"],
    ["given to a function", ret(call("half", text("a"))), "value 1 given to `half` is a string, where a Nat goes"],
    ["too many for a function", ret(call("half", n, n)), "`half` takes 1 value(s), and is given 2"],
    ["a literal of another type", ret(lit(NAT, -1)), "-1 is written as a Nat"],
    ["present in an optional", bind(b("a", optional(NAT)), some(optional(NAT), text("a")), zero), "the value present is a string, where a Nat goes"],
    ["absent of a type that never is", bind(b("a", NAT), none(NAT), zero), "a value that is absent is made as a Nat"],
    ["in a list", ret(count(list(NAT, text("a")))), "an item of a list is a string, where a Nat goes"],
    ["joined", ret(count(join(NAT, xs, list(STRING)))), "a list joined to others is a list of string, where a list of Nat goes"],
    ["used as a list", ret(count(n)), "a Nat is used as a list"],
    ["an item", ret(count(over("map", xs, b("x", STRING), NAT, zero))), "`x` is bound as a string, and holds a Nat"],
    ["a position", ret(count(over("map", xs, b("x", NAT), NAT, zero, b("i", INT)))), "`i` is bound as a Int, and holds a Nat"],
    ["a body", ret(count(over("filter", xs, b("x", NAT), BOOL, zero))), "the value returned is a Nat, where a bool goes"],
    ["what a filter's body gives", ret(count(over("filter", xs, b("x", NAT), NAT, zero))), "the body of a `filter` gives a Nat, where a bool goes"],
    ["compared in a sort", ret(count(sort(xs, b("x", NAT), b("y", STRING), ret(bool(true))))), "`y` is bound as a string, and holds a Nat"],
    ["a count", ret(count(series(text("a"), NAT, zero))), "a count is a string, where a Nat goes"],
    ["flattened", ret(count(flat(xs))), "a list of Nat is used as a list of lists"],
    ["an end of a slice", ret(count(slice(xs, int(0)))), "a position is a Int, where a Nat goes"],
    ["an item's index", bind(b("a", optional(NAT)), item(xs, text("a")), zero), "a position is a string, where a Nat goes"],
    ["used as a map", bind(b("a", optional(NAT)), lookup(xs, text("a")), zero), "a list of Nat is used as a map"],
    ["a key", bind(b("a", optional(NAT)), lookup(v("m"), n), zero), "a key is a Nat, where a string goes"],
    ["a value of a map", bind(b("a", mapOf(NAT)), entries(mapOf(NAT), [[text("a"), text("b")]]), zero), "a value of a map is a string, where a Nat goes"],
    ["listed", ret(count(listing("values", v("m"), STRING))), "the values of a map are listed as string, and are Nat"],
    ["an end of a loop", loop("next", numbers(nat(0), text("a"), b("i", NAT)), [], jump("next"), zero), "an end of a loop's numbers is a string, where a Nat goes"],
  ])("%s", (_, body, fault) => {
    expect(wrongWith(body)).toEqual(inF(fault));
  });

  test("two optional types that spell absent differently are the same", () => {
    expect(wrongWith(ret(none(optional(NAT, "undefined"))), optional(NAT, "null"))).toEqual([]);
  });

  test("a value inside many others is reported once", () => {
    const deep = Array.from({ length: 200 }).reduce<Exp>((x) => op("nat.add", x, nat(1)), text("a"));
    expect(wrongWith(ret(deep))).toEqual(inF("value 1 given to `nat.add` is a string, where a Nat goes"));
  });
});

describe("parts", () => {
  const noSide = (from: string): readonly string[] => inF(`\`side\` is read from ${from}, and not every case it can be has that field, of one type`);

  test("a field that some case the name can be doesn't have", () => {
    expect(wrongWith(ret(field(v("s"), "side")))).toEqual(noSide("`s`, a Shape"));
    expect(wrongWith(match(v("s"), SHAPE, [arm("circle", ret(field(v("c"), "side")), b("c", SHAPE, ["circle"]))], "square", "dot"))).toEqual(noSide("`c`, a Shape"));
    expect(wrongWith(bind(b("q", SHAPE, ["square"]), v("s"), ret(field(v("q"), "side"))))).toEqual([]);
    expect(wrongWith(ret(field(n, "side")))).toEqual(noSide("`n`, a Nat"));
  });

  test("a value made with a field missing or unknown, or as no case of its type", () => {
    expect(wrongWith(ret(make(POINT, undefined, { x: n })), POINT)).toEqual(inF("Point is made without its field `y`"));
    expect(wrongWith(ret(make(POINT, undefined, { x: n, y: n, z: n })), POINT)).toEqual(inF("Point has no field `z`"));
    expect(wrongWith(ret(make(PAIR, undefined, { 0: n, 1: n })), PAIR)).toEqual(inF("field `0` of Pair is a Nat, where a string goes"));
    expect(wrongWith(ret(make(LABEL, "boolean", { value: n })), LABEL)).toEqual(inF("Label case `boolean` isn't a declared type, or one of its cases"));
  });
});

test("functions and operations that there are none of", () => {
  expect(wrongWith(ret(call("gone", n)))).toEqual(inF("there is no function `gone`"));
  expect(wrongWith(ret(Object.assign(op("nat.add", n), { op: "nat.gone" })))).toEqual(inF("there is no operation `nat.gone`"));
  const { program, types } = programOf([fn("f", [], NAT, ret(nat(1)))]);
  expect(faultsIn(program, { ...types, fns: new Map() })).toEqual(inF("there is no function `f` among the program's types"));
  expect(faultsIn(program, { ...types, fns: new Map([["f", { params: [NAT], ret: NAT }]]) })).toEqual(inF("the parameters or the result aren't of the types its callers are told"));
});

test("a law's condition and sides, whose names are bound once in the law", () => {
  const side = doing(NAT, bind(b("a", NAT), n, ret(v("a"))));
  const { program, types } = programOf([], [law("l", [b("n", NAT)], NAT, side, side, n), law("sides", [], NAT, text("a"), nat(1))]);
  expect(faultsIn(program, types)).toEqual([
    "a condition is a Nat, where a bool goes, in law `l` (app.ts:1)",
    "`a` is bound twice, in law `l` (app.ts:1)",
    "the left side is a string, where a Nat goes, in law `sides` (app.ts:1)",
  ]);
});

test("a `stop` breaks no rule", () => {
  expect(wrongWith(stop("never"))).toEqual([]);
});

test("the type of a value is that of the part it reads, however deep", () => {
  const scope = scopeOf(everyNode.types, [b("p", PAIR), b("lists", listOf(listOf(PAIR)))]);
  expect(typeOfExp(field(v("p"), "1"), scope)).toEqual(NAT);
  expect(typeOfExp(item(flat(v("lists")), nat(0)), scope)).toEqual(optional(PAIR));
  expect(typeOfExp(v("gone"), scope)).toBeUndefined();
});
