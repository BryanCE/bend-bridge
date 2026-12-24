// A program with every value and term of block form in it, and what its functions give. The checker finds nothing wrong with it, and the interpreter gives these answers.
import type { BlockFn, Exp } from "../../src/compiler/block.ts";
import { BOOL, INT, type K, NAT, STRING } from "../../src/ir.ts";
import { arm, b, bind, block, bool, call, count, doing, each, entries, field, flat, fn, int, item, join, jump, LABEL, law, list, listing, listOf, lookup, loop, make, mapOf, match, nat, none, numbers, op, optional, over, PAIR, POINT, programOf, ret, reverse, series, SHAPE, SIZE, slice, some, sort, stop, text, v, when } from "./build.ts";

/** A function, and what it gives for some arguments. */
type Case = { readonly fn: BlockFn; readonly gives: readonly (readonly [args: readonly unknown[], value: unknown])[] };

const NATS = listOf(NAT);
const xs = v("xs");
const x = v("x");
const n = v("n");

/** What `how` gives of the items of `xs` above 3. */
const above3 = (how: "some" | "every" | "filter" | "find" | "findIndex"): Exp => over(how, xs, b("x", NAT), BOOL, ret(op("nat.gt", x, nat(3))));
/** A function of the list `xs` that gives `value`. */
const ofList = (name: string, result: K, value: Exp, ...gives: Case["gives"]): Case => ({ fn: fn(name, [b("xs", NATS)], result, ret(value)), gives });

const circle = { kind: "circle", name: "c", r: 3 };

export const cases: readonly Case[] = [
  {
    fn: fn("area", [b("s", SHAPE)], NAT, match(v("s"), SHAPE, [
      arm("circle", ret(op("nat.mul", field(v("c"), "r"), field(v("c"), "r"))), b("c", SHAPE, ["circle"])),
      arm("square", bind(b("side", NAT), field(v("q"), "side"), ret(op("nat.mul", v("side"), v("side")))), b("q", SHAPE, ["square"])),
      arm("dot", ret(nat(0)), b("d", SHAPE, ["dot"])),
    ])),
    gives: [[[circle], 9], [[{ kind: "square", name: "q", side: 5 }], 25], [[{ kind: "dot", name: "d" }], 0]],
  },
  { fn: fn("nameOf", [b("s", SHAPE)], STRING, ret(field(v("s"), "name"))), gives: [[[circle], "c"]] },
  { fn: fn("twiceArea", [b("s", SHAPE)], NAT, ret(op("nat.add", call("area", v("s")), call("area", v("s"))))), gives: [[[circle], 18]] },
  {
    fn: fn("byPlace", [b("xs", NATS)], NAT, loop("next", each(xs, b("x", NAT), b("i", NAT)), [[b("total", NAT), nat(0)]],
      jump("next", op("nat.add", v("total"), op("nat.mul", x, v("i")))),
      ret(v("total")))),
    gives: [[[[1, 2, 3]], 8], [[[]], 0]],
  },
  {
    fn: fn("sumFrom", [b("from", NAT), b("to", NAT)], NAT, loop("next", numbers(v("from"), v("to"), b("i", NAT)), [[b("total", NAT), nat(0)]],
      jump("next", op("nat.add", v("total"), v("i"))),
      ret(v("total")))),
    gives: [[[2, 5], 9], [[5, 2], 0]],
  },
  {
    // A jump out of a loop to the block around it, and from the loop's end too.
    fn: fn("firstPast", [b("xs", NATS), b("limit", NAT)], NAT, block("found", [b("hit", optional(NAT))],
      loop("next", each(xs, b("x", NAT)), [],
        when(op("nat.gt", x, v("limit")), jump("found", some(optional(NAT), x)), jump("next")),
        jump("found", none(optional(NAT)))),
      match(v("hit"), optional(NAT), [arm("none", ret(nat(0))), arm("some", ret(v("h")), b("h", NAT))]))),
    gives: [[[[1, 5, 9], 3], 5], [[[1], 3], 0]],
  },
  { fn: fn("bigger", [b("n", NAT)], NAT, ret(op("nat.add", nat(1), doing(NAT, when(op("nat.gt", n, nat(10)), ret(nat(10)), ret(n)))))), gives: [[[4], 5], [[40], 11]] },
  { fn: fn("point", [b("n", NAT)], POINT, ret(make(POINT, undefined, { x: n, y: nat(2) }))), gives: [[[1], { x: 1, y: 2 }]] },
  { fn: fn("square", [b("n", NAT)], SHAPE, ret(make(SHAPE, "square", { name: text("s"), side: n }))), gives: [[[7], { kind: "square", name: "s", side: 7 }]] },
  { fn: fn("pair", [b("n", NAT)], PAIR, ret(make(PAIR, undefined, { 0: text("a"), 1: n }))), gives: [[[1], ["a", 1]]] },
  { fn: fn("second", [b("p", PAIR)], NAT, ret(field(v("p"), "1"))), gives: [[[["a", 6]], 6]] },
  { fn: fn("label", [b("n", NAT)], LABEL, ret(make(LABEL, "number", { value: n }))), gives: [[[3], 3]] },
  { fn: fn("labelSize", [b("l", LABEL)], NAT, match(v("l"), LABEL, [arm("string", ret(op("string.length", v("s"))), b("s", STRING)), arm("number", ret(v("m")), b("m", NAT))])), gives: [[["four"], 4], [[9], 9]] },
  { fn: fn("size", [b("n", NAT)], SIZE, when(op("nat.gt", n, nat(9)), ret(make(SIZE, "large")), ret(make(SIZE, "small")))), gives: [[[10], "large"], [[9], "small"]] },
  { fn: fn("isLarge", [b("z", SIZE)], BOOL, match(v("z"), SIZE, [arm("small", ret(bool(false))), arm("large", ret(bool(true)))])), gives: [[["large"], true], [["small"], false]] },
  { fn: fn("neverLarge", [b("z", SIZE)], BOOL, match(v("z"), SIZE, [arm("small", ret(bool(true)))], "large")), gives: [[["small"], true]] },
  { fn: fn("notZero", [b("n", NAT)], NAT, when(op("nat.eq", n, nat(0)), stop("n is above 0"), ret(n))), gives: [[[4], 4]] },
  { fn: fn("absent", [], optional(NAT, "null"), ret(none(optional(NAT, "null")))), gives: [[[], null]] },
  { fn: fn("negative", [b("n", NAT)], INT, ret(op("int.sub", int(0), op("int.from_nat", n)))), gives: [[[4], -4]] },
  ofList("anyAbove3", BOOL, above3("some"), [[[1, 5]], true], [[[1]], false]),
  ofList("allAbove3", BOOL, above3("every"), [[[1, 5]], false], [[[4]], true]),
  ofList("above3", NATS, above3("filter"), [[[1, 5, 2, 4]], [5, 4]]),
  ofList("firstAbove3", optional(NAT), above3("find"), [[[1, 5, 4]], 5], [[[1]], undefined]),
  ofList("placeAbove3", INT, above3("findIndex"), [[[1, 5, 4]], 1], [[[1]], -1]),
  ofList("plusPlace", NATS, over("map", xs, b("x", NAT), NAT, ret(op("nat.add", x, v("i"))), b("i", NAT)), [[[5, 5, 5]], [5, 6, 7]]),
  ofList("howMany", NAT, count(xs), [[[5, 5]], 2]),
  ofList("sorted", NATS, sort(xs, b("a", NAT), b("c", NAT), ret(op("nat.le", v("a"), v("c")))), [[[3, 1, 2]], [1, 2, 3]]),
  ofList("backwards", NATS, reverse(xs), [[[1, 2, 3]], [3, 2, 1]]),
  ofList("secondItem", optional(NAT), item(xs, nat(1)), [[[1, 2]], 2], [[[1]], undefined]),
  ofList("middle", NATS, slice(xs, nat(1), nat(3)), [[[1, 2, 3, 4]], [2, 3]]),
  ofList("rest", NATS, slice(xs, nat(1)), [[[1, 2, 3]], [2, 3]]),
  ofList("withEnds", NATS, join(NAT, list(NAT, nat(0)), xs, list(NAT)), [[[1, 2]], [0, 1, 2]]),
  { fn: fn("flattened", [b("lists", listOf(NATS))], NATS, ret(flat(v("lists")))), gives: [[[[[1], [], [2, 3]]], [1, 2, 3]]] },
  { fn: fn("squares", [b("n", NAT)], NATS, ret(series(n, NAT, ret(op("nat.mul", v("i"), v("i"))), b("i", NAT)))), gives: [[[4], [0, 1, 4, 9]], [[0], []]] },
  { fn: fn("held", [b("m", mapOf(NAT)), b("key", STRING)], optional(NAT), ret(lookup(v("m"), v("key")))), gives: [[[{ a: 1 }, "a"], 1], [[{ a: 1 }, "toString"], undefined]] },
  { fn: fn("added", [b("m", mapOf(NAT))], mapOf(NAT), ret(entries(mapOf(NAT), [[text("a"), nat(1)], [text("a"), nat(2)]], v("m")))), gives: [[[{ z: 9 }], { z: 9, a: 2 }]] },
  { fn: fn("fresh", [], mapOf(NAT, "map"), ret(entries(mapOf(NAT, "map"), [[text("a"), nat(1)]]))), gives: [[[], new Map([["a", 1]])]] },
  { fn: fn("keys", [b("m", mapOf(NAT))], listOf(STRING), ret(listing("keys", v("m"), STRING))), gives: [[[{ a: 1, b: 2 }], ["a", "b"]]] },
  { fn: fn("values", [b("m", mapOf(NAT))], NATS, ret(listing("values", v("m"), NAT))), gives: [[[new Map([["a", 1], ["b", 2]])], [1, 2]]] },
];

/** Every function of {@link cases}, and a law with a condition. */
export const everyNode = programOf(cases.map((c) => c.fn), [
  law("bigger_is_more", [b("n", NAT)], BOOL, op("nat.gt", call("bigger", n), n), doing(BOOL, bind(b("yes", BOOL), bool(true), ret(v("yes")))), op("nat.lt", n, nat(10))),
]);
