// The back end: programs in block form, written by hand, and the Bend they become. The cases and most of the Bend are those of translate.test.ts, since the proof search is built on those defs.
import { describe, expect, test } from "bun:test";
import { type BendDef, printDef, printLaw } from "../../src/bend-term.ts";
import { bendOf } from "../../src/compiler/back.ts";
import type { Binder, BlockFn, BlockLaw, Exp, Term } from "../../src/compiler/block.ts";
import { BOOL, type Decl, type K, NAT, STRING } from "../../src/ir.ts";
import {
  arm, at, b, bind, block, bool, call, doing, each, field, fn, jump, LABEL, law, listOf, loop, make, match, nat, numbers, op, optional, over, POINT, programOf, ret, series, SHAPE, SIZE, sort, text, v, when,
} from "./build.ts";

const RULE: K = { k: "ref", name: "Rule" };
/** A rule that always holds, one on an amount, one that holds where all of others do, and one that holds where another doesn't. */
const rule: Decl = {
  kind: "union", name: "Rule", bendName: "Rule", tsExpr: "App.Rule", tagKey: "kind", cases: [
    { tag: "always", ctor: "Always", fields: [] },
    { tag: "min", ctor: "Min", fields: [{ ts: "n", bend: "n", type: NAT }] },
    { tag: "all", ctor: "All", fields: [{ ts: "rules", bend: "rules", type: listOf(RULE) }] },
    { tag: "not", ctor: "Not", fields: [{ ts: "rule", bend: "rule", type: RULE }] },
  ],
};

const backOf = (fns: readonly BlockFn[], laws: readonly BlockLaw[] = [], nameOf: (id: string) => string | undefined = (id) => id) => {
  const { program, types } = programOf(fns, laws);
  return bendOf(program, { ...types, decls: new Map([...types.decls, ["Rule", rule]]) }, nameOf);
};
const defsOf = (...fns: readonly BlockFn[]): readonly BendDef[] => {
  const { result, problems } = backOf(fns);
  expect(problems).toEqual([]);
  return result.defs;
};
const textOf = (...fns: readonly BlockFn[]): string => defsOf(...fns).map((d) => printDef(d).join("\n")).join("\n\n");
const namesOf = (...fns: readonly BlockFn[]): readonly string[] => defsOf(...fns).map((d) => d.name);
const refused = (...fns: readonly BlockFn[]) => {
  const { result, problems } = backOf(fns);
  expect(result.defs).toEqual([]);
  return problems;
};
const lines = (...of: readonly string[]): string => of.join("\n");

const NATS = listOf(NAT);
const [N, X, XS] = [b("n", NAT), b("x", NAT), b("xs", NATS)];
const TWO = [b("amount", NAT), b("limit", NAT)];
const isOver = op("nat.gt", v("amount"), v("limit"));
const [small, large] = [ret(make(SIZE, "small")), ret(make(SIZE, "large"))];
const plus = (x: Exp, y: Exp): Exp => op("nat.add", x, y);

describe("choices", () => {
  test("a choice by a tag is a match in declared order, and what it opens is read by its parts and built again", () => {
    const f = fn("f", [b("shape", SHAPE), N], SHAPE, match(v("shape"), SHAPE, [
      arm("circle", ret(make(SHAPE, "square", { name: field(v("c"), "name"), side: v("n") })), b("c", SHAPE, ["circle"])),
      arm("square", ret(v("shape"))),
      arm("dot", ret(v("shape"))),
    ]));
    expect(textOf(f)).toBe(lines(
      "def f(shape: T.Shape, n: Nat) -> T.Shape:",
      "  match shape:",
      "    case T.Circle{shape_name, shape_r}: T.Square{shape_name, n}",
      "    case T.Square{shape_name, shape_side}: T.Square{shape_name, shape_side}",
      "    case T.Dot{shape_name}: T.Dot{shape_name}",
    ));
  });

  test("the cases that do nothing before what follows share a `_` arm", () => {
    const f = fn("f", [b("a", SHAPE), b("z", SIZE)], NAT, block(
      "j", [], match(v("a"), SHAPE, [arm("circle", ret(nat(1))), arm("square", jump("j")), arm("dot", jump("j"))]),
      match(v("z"), SIZE, [arm("small", ret(nat(2))), arm("large", ret(nat(3)))]),
    ));
    expect(textOf(f)).toBe(lines(
      "def f(a: T.Shape, z: T.Size) -> Nat:",
      "  match a:",
      "    case T.Circle{a_name, a_r}: 1n",
      "    case _:",
      "      match z:",
      "        case T.Small{}: 2n",
      "        case T.Large{}: 3n",
    ));
  });

  test("arms that do different things and go on share one def", () => {
    const f = fn("f", [b("x", SHAPE), b("y", SIZE), b("z", SIZE)], NAT, block(
      "j", [],
      match(v("x"), SHAPE, [
        arm("circle", match(v("y"), SIZE, [arm("small", ret(nat(1))), arm("large", jump("j"))])),
        arm("square", match(v("y"), SIZE, [arm("small", jump("j")), arm("large", ret(nat(2)))])),
        arm("dot", jump("j")),
      ]),
      match(v("z"), SIZE, [arm("small", ret(nat(3))), arm("large", ret(nat(4)))]),
    ));
    expect(textOf(f)).toBe(lines(
      "# f, after its branch on x.",
      "def f.after_x(z: T.Size) -> Nat:",
      "  match z:",
      "    case T.Small{}: 3n",
      "    case T.Large{}: 4n",
      "",
      "def f(x: T.Shape, y: T.Size, z: T.Size) -> Nat:",
      "  match x:",
      "    case T.Circle{x_name, x_r}:",
      "      match y:",
      "        case T.Small{}: 1n",
      "        case T.Large{}: f.after_x(z)",
      "    case T.Square{x_name, x_side}:",
      "      match y:",
      "        case T.Small{}: f.after_x(z)",
      "        case T.Large{}: 2n",
      "    case T.Dot{x_name}: f.after_x(z)",
    ));
  });

  test("a match on an earlier parameter than the last one matched is in a def that takes it first", () => {
    const f = fn("f", [b("a", SIZE), b("z", SIZE)], NAT, match(v("z"), SIZE, [
      arm("small", match(v("a"), SIZE, [arm("small", ret(nat(1))), arm("large", ret(nat(2)))])),
      arm("large", ret(nat(3))),
    ]));
    expect(textOf(f)).toBe(lines(
      "# f, from its branch on a.",
      "def f.on_a(a: T.Size) -> Nat:",
      "  match a:",
      "    case T.Small{}: 1n",
      "    case T.Large{}: 2n",
      "",
      "def f(a: T.Size, z: T.Size) -> Nat:",
      "  match z:",
      "    case T.Small{}: f.on_a(a)",
      "    case T.Large{}: 3n",
    ));
  });

  test("a case no path brings has the smallest value of the type, and a type that has none is refused", () => {
    const radius = (type: K, value: Exp): BlockFn => fn("radius", [b("shape", SHAPE), b("x", type)], type, match(v("shape"), SHAPE, [arm("circle", ret(value), b("c", SHAPE, ["circle"]))], "square", "dot"));
    expect(textOf(radius(NAT, field(v("c"), "r")))).toBe(lines(
      "def radius(shape: T.Shape, x: Nat) -> Nat:",
      "  match shape:",
      "    case T.Circle{shape_name, shape_r}: shape_r",
      "    case T.Square{shape_name, shape_side}: 0n",
      "    case T.Dot{shape_name}: 0n",
    ));
    expect(refused(radius({ k: "num", bend: "F32" }, v("x")))[0]?.problem).toBe("Bend asks for a value of type F32 for a case that can't come here, and none can be written");
  });

  test("a chain of choices grows by the same for each, whatever the number of paths", () => {
    const chain = (count: number): number => {
      const from = (i: number, total: string): Term =>
        i === count ? ret(v(total)) : block(`j${i}`, [b(`t.${i + 2}`, NAT)], when(v(`p${i}`), jump(`j${i}`, plus(v(total), nat(1))), jump(`j${i}`, v(total))), from(i + 1, `t.${i + 2}`));
      return textOf(fn("f", [b("t", NAT), ...Array.from({ length: count }, (_, i) => b(`p${i}`, BOOL))], NAT, from(0, "t"))).split("\n").length;
    };
    expect(chain(60) - chain(40)).toBe(chain(40) - chain(20));
  });
});

describe("computed values", () => {
  test("a local is passed to a def that holds the code after it", () => {
    expect(textOf(fn("tier", TWO, SIZE, bind(b("over", BOOL), isOver, when(v("over"), large, small))))).toBe(lines(
      "# tier, after its local over.",
      "def tier.let_over(over: Bool) -> T.Size:",
      "  match over:",
      "    case True{}: T.Large{}",
      "    case False{}: T.Small{}",
      "",
      "def tier(amount: Nat, limit: Nat) -> T.Size:",
      "  tier.let_over(Nat.is_gt(amount, limit))",
    ));
  });

  test("a choice by a condition is a def that takes the condition first", () => {
    expect(textOf(fn("either", TWO, SIZE, when(isOver, large, small)))).toBe(lines(
      "# either, from its if on amount_limit.",
      "def either.if_amount_limit(if_amount_limit: Bool) -> T.Size:",
      "  match if_amount_limit:",
      "    case True{}: T.Large{}",
      "    case False{}: T.Small{}",
      "",
      "def either(amount: Nat, limit: Nat) -> T.Size:",
      "  either.if_amount_limit(Nat.is_gt(amount, limit))",
    ));
  });

  test("one inside a value is a def of its own that returns the value's type", () => {
    expect(textOf(fn("most", TWO, NAT, ret(doing(NAT, when(isOver, ret(v("amount")), ret(v("limit")))))))).toBe(lines(
      "# most, the value it picks by amount_limit.",
      "def most.pick_amount_limit(pick_amount_limit: Bool, amount: Nat, limit: Nat) -> Nat:",
      "  match pick_amount_limit:",
      "    case True{}: amount",
      "    case False{}: limit",
      "",
      "def most(+amount: Nat, +limit: Nat) -> Nat:",
      "  most.pick_amount_limit(Nat.is_gt(amount, limit), amount, limit)",
    ));
  });

  test("a tag test inside a value, written twice, is one def", () => {
    const isLarge = doing(BOOL, match(v("size"), SIZE, [arm("small", ret(bool(false))), arm("large", ret(bool(true)))]));
    expect(textOf(fn("f", [b("size", SIZE), b("up", BOOL)], BOOL, ret(op("bool.or", op("bool.and", isLarge, v("up")), op("bool.not", isLarge)))))).toBe(lines(
      "# f, its tag test on size.",
      "def f.is_size(is_size: T.Size) -> Bool:",
      "  match is_size:",
      "    case T.Small{}: False{}",
      "    case T.Large{}: True{}",
      "",
      "def f(+size: T.Size, up: Bool) -> Bool:",
      "  Bool.or(Bool.and(f.is_size(size), up), Bool.not(f.is_size(size)))",
    ));
  });

  test("a value chosen by a union's case reads the fields of that case", () => {
    const radius = doing(NAT, match(v("shape"), SHAPE, [arm("circle", ret(field(v("c"), "r")), b("c", SHAPE, ["circle"])), arm("square", ret(nat(0))), arm("dot", ret(nat(0)))]));
    expect(textOf(fn("due", [b("shape", SHAPE)], NAT, ret(plus(nat(1), radius))))).toBe(lines(
      "# due, the value it gives by the case of shape.",
      "def due.cases_shape(cases_shape: T.Shape) -> Nat:",
      "  match cases_shape:",
      "    case T.Circle{cases_shape_name, cases_shape_r}: cases_shape_r",
      "    case T.Square{cases_shape_name, cases_shape_side}: 0n",
      "    case T.Dot{cases_shape_name}: 0n",
      "",
      "def due(shape: T.Shape) -> Nat:",
      "  Nat.add(1n, due.cases_shape(shape))",
    ));
  });

  test("what an either holds takes the name of the variable that holds it", () => {
    const f = fn("describe", [b("value", LABEL)], STRING, match(v("value"), LABEL, [
      arm("string", ret(v("value.2")), b("value.2", STRING)),
      arm("number", ret(op("string.concat", text("#"), op("nat.show", v("value.3")))), b("value.3", NAT)),
    ]));
    expect(textOf(f)).toBe(lines(
      "def describe(value: T.Label) -> String:",
      "  match value:",
      "    case T.LabelString{value}: value",
      '    case T.LabelNumber{value}: String.append("#", Nat.show(value))',
    ));
  });

  test("a fallback that costs nothing is Base's own; another is computed only where it is needed", () => {
    const MAYBE = optional(NAT);
    const orElse = (other: Exp): Exp => doing(NAT, match(v("discount"), MAYBE, [arm("none", ret(other)), arm("some", ret(v("there")), b("there", NAT))]));
    const params = [b("discount", MAYBE), b("total", NAT)];
    expect(textOf(fn("less", params, NAT, ret(op("nat.sub", v("total"), orElse(nat(0))))))).toBe(lines(
      "def less(discount: Maybe<&2, Nat>, total: Nat) -> Nat:",
      "  Nat.sub(total, Maybe.default(&2, Nat, discount, 0n))",
    ));
    expect(textOf(fn("fee", params, NAT, ret(orElse(plus(v("total"), nat(1))))))).toBe(lines(
      "# fee, the value it gives by whether discount is present.",
      "def fee.when_discount(when_discount: Maybe<&2, Nat>, total: Nat) -> Nat:",
      "  match when_discount:",
      "    case None{}: Nat.add(total, 1n)",
      "    case Some{when_discount}: when_discount",
      "",
      "def fee(discount: Maybe<&2, Nat>, total: Nat) -> Nat:",
      "  fee.when_discount(discount, total)",
    ));
  });

  test("a part of a value that has no name is read in a def that takes the value", () => {
    const move = fn("move", [b("p", POINT)], POINT, ret(v("p")));
    const f = fn("f", [b("p", POINT)], NAT, ret(field(call("move", v("p")), "x")));
    // The one that calls is written after the one it calls, whatever their order in the source.
    expect(textOf(f, move)).toBe(lines(
      "def move(p: T.Point) -> T.Point:",
      "  p",
      "",
      "# f, after its local of_x.",
      "def f.let_of_x(of_x: T.Point) -> Nat:",
      "  match of_x:",
      "    case T.Point{of_x_x, of_x_y}: of_x_x",
      "",
      "def f(p: T.Point) -> Nat:",
      "  f.let_of_x(move(p))",
    ));
  });
});

describe("lists", () => {
  const P = b("p", POINT);
  const points = [b("points", listOf(POINT))];

  test("`some` takes the rest of the list as a function, and a record is opened in the def itself", () => {
    expect(textOf(fn("anyZero", points, BOOL, ret(over("some", v("points"), P, BOOL, ret(op("nat.eq", field(v("p"), "x"), nat(0)))))))).toBe(lines(
      "# anyZero, whether some p passes its test.",
      "def anyZero.some_p(points: List<&2, T.Point>, unit: Unit) -> Bool:",
      "  match points:",
      "    case Nil{}: False{}",
      "    case Con{p, rest}:",
      "      match p:",
      "        case T.Point{p_x, p_y}: List.any.if(anyZero.some_p(rest), Nat.is_eq(p_x, 0n))",
      "",
      "def anyZero(points: List<&2, T.Point>) -> Bool:",
      "  anyZero.some_p(points, Unit{})",
    ));
  });

  test("a `filter` and a `map` build on what the rest of the list gives", () => {
    expect(textOf(fn("kept", points, listOf(POINT), ret(over("filter", v("points"), P, BOOL, ret(op("nat.gt", field(v("p"), "x"), nat(0)))))))).toContain(lines(
      "def kept.filter_p(points: List<&2, T.Point>) -> List<&2, T.Point>:",
      "  match points:",
      "    case Nil{}: Nil{}",
      "    case Con{p, rest}:",
      "      match p:",
      "        case T.Point{+p_x, p_y}: List.filter.put(T.Point, T.Point{p_x, p_y}, kept.filter_p(rest), Nat.is_gt(p_x, 0n))",
    ));
    expect(textOf(fn("placed", [XS], NATS, ret(over("map", v("xs"), X, NAT, ret(plus(v("x"), v("i"))), b("i", NAT)))))).toBe(lines(
      "# placed, the list it makes from each x.",
      "def placed.map_x(xs: List<&2, Nat>, +i: Nat) -> List<&2, Nat>:",
      "  match xs:",
      "    case Nil{}: Nil{}",
      "    case Con{x, rest}: Con{Nat.add(x, i), placed.map_x(rest, Succ{i})}",
      "",
      "def placed(xs: List<&2, Nat>) -> List<&2, Nat>:",
      "  placed.map_x(xs, 0n)",
    ));
  });

  test("a sort puts each item in its place in the rest of the list, sorted", () => {
    expect(textOf(fn("plain", [XS], NATS, ret(sort(v("xs"), b("a", NAT), b("b", NAT), ret(op("nat.le", v("a"), v("b")))))))).toBe(lines(
      "# plain, one a put in its place in a sorted list.",
      "def plain.insert_a(+a: Nat, sorted: List<&2, Nat>) -> List<&2, Nat>:",
      "  match sorted:",
      "    case Nil{}: Con{a, Nil{}}",
      "    case Con{+b, +rest}: Bool.pick(List<&2, Nat>, Nat.is_le(a, b), Con{a, Con{b, rest}}, Con{b, plain.insert_a(a, rest)})",
      "",
      "# plain, its list with each a in order.",
      "def plain.sort_a(xs: List<&2, Nat>) -> List<&2, Nat>:",
      "  match xs:",
      "    case Nil{}: Nil{}",
      "    case Con{a, rest}: plain.insert_a(a, plain.sort_a(rest))",
      "",
      "def plain(xs: List<&2, Nat>) -> List<&2, Nat>:",
      "  plain.sort_a(xs)",
    ));
  });

  test("a list made from a count recurses on the items left, with the index beside it", () => {
    expect(textOf(fn("range", [N], NATS, ret(series(v("n"), NAT, ret(v("i")), b("i", NAT)))))).toBe(lines(
      "# range, the list it makes from each i below a count.",
      "def range.series_i(left: Nat, +i: Nat) -> List<&2, Nat>:",
      "  match left:",
      "    case Zero{}: Nil{}",
      "    case Succ{rest}: Con{i, range.series_i(rest, Succ{i})}",
      "",
      "def range(n: Nat) -> List<&2, Nat>:",
      "  range.series_i(n, 0n)",
    ));
  });
});

describe("loops", () => {
  test("a loop is one def that recurses on the list, marked with what it matches and what changes", () => {
    const sum = fn("sum", [XS], NAT, loop("l", each(v("xs"), X), [[b("total.2", NAT), nat(0)]], jump("l", plus(v("total.2"), v("x"))), ret(v("total.2"))));
    expect(textOf(sum)).toBe(lines(
      "# sum, its loop over each x.",
      "def sum.for_x(xs: List<&2, Nat>, total: Nat) -> Nat:",
      "  match xs:",
      "    case Nil{}: total",
      "    case Con{x, rest}: sum.for_x(rest, Nat.add(total, x))",
      "",
      "def sum(xs: List<&2, Nat>) -> Nat:",
      "  sum.for_x(xs, 0n)",
    ));
    expect(defsOf(sum)[0]).toMatchObject({ role: "for", matches: "xs", changes: ["xs", "total"] });
  });

  test("a counted loop recurses on the rounds left", () => {
    const counted = (name: string, params: readonly Binder[], from: Exp, to: Exp): BlockFn =>
      fn(name, params, NAT, loop("l", numbers(from, to, b("i", NAT)), [[b("c.2", NAT), nat(0)]], jump("l", plus(nat(1), v("c.2"))), ret(v("c.2"))));
    expect(textOf(counted("countTo", [N], nat(0), v("n")))).toBe(lines(
      "# countTo, its loop that counts i.",
      "def countTo.times_i(left: Nat, i: Nat, c: Nat) -> Nat:",
      "  match left:",
      "    case Zero{}: c",
      "    case Succ{rest}: countTo.times_i(rest, Succ{i}, Nat.add(1n, c))",
      "",
      "def countTo(n: Nat) -> Nat:",
      "  countTo.times_i(n, 0n, 0n)",
    ));
    expect(textOf(counted("between", TWO, v("amount"), v("limit")))).toContain("  between.times_i(Nat.sub(limit, amount), amount, 0n)");
  });

  test("a round that needs a def of its own takes the rest of the rounds as a function", () => {
    const anyZero = fn("anyZero", [XS], BOOL, loop("l", each(v("xs"), X), [], when(op("nat.eq", v("x"), nat(0)), ret(bool(true)), jump("l")), ret(bool(false))));
    expect(textOf(anyZero)).toBe(lines(
      "# anyZero, from its if on x.",
      "def anyZero.if_x(if_x: Bool, next: Unit -> Bool) -> Bool:",
      "  match if_x:",
      "    case True{}: True{}",
      "    case False{}: next(Unit{})",
      "",
      "# anyZero, what its loop does with each x.",
      "def anyZero.body_x(x: Nat, next: Unit -> Bool) -> Bool:",
      "  anyZero.if_x(Nat.is_eq(x, 0n), next)",
      "",
      "# anyZero, its loop over each x.",
      "def anyZero.for_x(xs: List<&2, Nat>, unit: Unit) -> Bool:",
      "  match xs:",
      "    case Nil{}: False{}",
      "    case Con{x, rest}: anyZero.body_x(x, anyZero.for_x(rest))",
      "",
      "def anyZero(xs: List<&2, Nat>) -> Bool:",
      "  anyZero.for_x(xs, Unit{})",
    ));
  });

  test("code reached by leaving a loop and by its end is one def", () => {
    const first = fn("first", [XS, b("limit", NAT)], NAT, block(
      "after", [b("found.2", NAT)],
      loop("l", each(v("xs"), X), [], when(op("nat.gt", v("x"), v("limit")), jump("after", v("x")), jump("l")), jump("after", nat(0))),
      when(op("nat.eq", v("found.2"), nat(0)), ret(nat(50)), ret(v("found.2"))),
    ));
    expect(namesOf(first)).toEqual(["first.if_found", "first.end_x", "first.if_x_limit", "first.body_x", "first.for_x", "first"]);
  });
});

describe("functions that call themselves", () => {
  const again = (...args: readonly Exp[]): Exp => call("f", ...args);
  const less = op("nat.sub", v("n"), nat(1));
  const isZero = op("nat.eq", v("n"), nat(0));
  const ON = b("on", BOOL);
  const not = (x: Exp): Exp => op("bool.not", x);
  const needed = "a function may call itself with n - 1, under a test that n is not 0: here ";

  test("one that counts a number down is one def that matches it", () => {
    const isEven = lines("def f(n: Nat) -> Bool:", "  match n:", "    case Zero{}: True{}", "    case Succ{n_less}: Bool.not(f(n_less))");
    expect(textOf(fn("f", [N], BOOL, when(isZero, ret(bool(true)), ret(not(again(less))))))).toBe(isEven);
    expect(textOf(fn("f", [N], BOOL, when(op("nat.ge", v("n"), nat(1)), ret(not(again(less))), ret(bool(true)))))).toBe(isEven);
  });

  test("a parameter before the number that changes puts the number first in a def of its own", () => {
    expect(textOf(fn("f", [N, ON], BOOL, when(isZero, ret(v("on")), ret(again(less, not(v("on")))))))).toContain("    case Succ{n_less}: f(n_less, Bool.not(on))");
    expect(textOf(fn("f", [ON, N], BOOL, when(isZero, ret(v("on")), ret(again(not(v("on")), less)))))).toBe(lines(
      "# f, what it returns for each n, down to 0.",
      "def f.down_n(n: Nat, on: Bool) -> Bool:",
      "  match n:",
      "    case Zero{}: on",
      "    case Succ{n_less}: f.down_n(n_less, Bool.not(on))",
      "",
      "def f(on: Bool, n: Nat) -> Bool:",
      "  f.down_n(n, on)",
    ));
  });

  test("a condition beside the test takes the call as a function", () => {
    const f = fn("f", [N], NAT, when(op("bool.or", isZero, op("nat.gt", v("n"), nat(100))), ret(nat(0)), ret(plus(nat(1), again(less)))));
    expect(namesOf(f)).toEqual(["f.if_n", "f.step_n", "f.down_n", "f"]);
    expect(textOf(f)).toContain("def f.if_n(if_n: Bool, next: Unit -> Nat) -> Nat:");
    expect(textOf(f)).toContain("    case Succ{+n_less}: f.step_n(n_less, f.down_n(n_less))");
  });

  test("one that calls itself on a list its parameter holds is one def, which recurses on the parameter and on what is left of the list", () => {
    const holds = fn("holds", [b("rule", RULE), N], BOOL, match(v("rule"), RULE, [
      arm("always", ret(bool(true))),
      arm("min", ret(op("nat.ge", v("n"), field(v("m"), "n"))), b("m", RULE, ["min"])),
      arm("all", ret(over("every", field(v("a"), "rules"), b("c", RULE), BOOL, ret(call("holds", v("c"), v("n"))))), b("a", RULE, ["all"])),
      arm("not", ret(not(call("holds", field(v("o"), "rule"), v("n")))), b("o", RULE, ["not"])),
    ]));
    expect(textOf(holds)).toContain(lines(
      "    case T.All{rule_rules}:",
      "      match rule_rules:",
      "        case Nil{}:",
      "          match step:",
      "            case Zero{}: holds.of_All(Nil{})",
      "            case Succ{left}: Nil{}",
      "        case Con{item, rest}:",
      "          match step:",
      "            case Zero{}: holds.of_All(Con{holds.walk_rule(item, 0n, n), holds.walk_rule(T.All{rest}, 1n, n)})",
      "            case Succ{left}: Con{holds.walk_rule(item, 0n, n), holds.walk_rule(T.All{rest}, 1n, n)}",
    ));
  });

  test("one that Bend can't see the end of is refused, and the fix says what is missing", () => {
    expect(refused(fn("f", [N], NAT, ret(again(less))))).toEqual([{ where: at, problem: "f calls itself where Bend can't see that it ends", fix: `${needed}n can be 0 where it calls itself` }]);
    expect(refused(fn("f", [N], NAT, when(op("nat.le", v("n"), nat(1)), ret(nat(0)), ret(again(op("nat.sub", v("n"), nat(2)))))))).toEqual([
      { where: at, problem: "f calls itself after a condition that Bend needs in a function of its own", fix: `${needed}no parameter is passed less 1 at every call` },
    ]);
    const inLoop = fn("f", [XS, N], NAT, loop("l", each(v("xs"), X), [], ret(again(v("xs"), v("x"))), ret(nat(0))));
    expect(refused(inLoop).map((p) => p.problem)).toEqual(["f calls itself on a value that isn't a part of the one it was given, so Bend can't see that it ends"]);
  });
});

describe("a program", () => {
  test("functions that call each other, and one Bend has no name for, are refused", () => {
    const calls = (name: string, other: string): BlockFn => fn(name, [N], NAT, ret(call(other, v("n"))));
    expect(backOf([calls("even", "odd"), calls("odd", "even")]).problems).toEqual([{ where: at, problem: "these functions call each other: even -> odd -> even", fix: "merge them into one function (Bend has no mutual recursion)" }]);
    expect(backOf([fn("f", [N], NAT, ret(v("n")))], [], () => "law").problems.map((p) => p.problem)).toEqual(["f has no Bend name"]);
  });

  test("a side of a law that opens or chooses is a def of its own, and any other is written in the law", () => {
    const move = fn("move", [b("p", POINT)], POINT, ret(v("p")));
    const { result, problems } = backOf([move], [
      law("keeps_x", [b("p", POINT)], NAT, field(call("move", v("p")), "x"), field(v("p"), "x")),
      law("keeps_all", [b("p", POINT), b("h1", NAT)], POINT, call("move", v("p")), v("p"), op("nat.gt", v("h1"), nat(0))),
    ]);
    expect(problems).toEqual([]);
    expect(result.defs.map((d) => d.name)).toEqual(["move", "law.keeps_x.left.let_of_x", "law.keeps_x.left", "law.keeps_x.right"]);
    expect(result.laws.map((l) => printLaw(l).join("\n"))).toEqual([
      lines("law keeps_x:", "  for +p: T.Point", "  {P.law.keeps_x.left(p) == P.law.keeps_x.right(p) : Nat}"),
      lines("law keeps_all:", "  for +p: T.Point", "  for +h12: Nat", "  for h1: {Nat.is_gt(h12, 0n) == True{} : Bool}", "  {P.move(p) == p : T.Point}"),
    ]);
  });

  test("a law with a problem is left out with its defs", () => {
    const { result, problems } = backOf([], [law("Bad", [b("p", POINT)], NAT, field(v("p"), "x"), nat(0))]);
    expect(result).toEqual({ defs: [], laws: [] });
    expect(problems.map((p) => p.problem)).toEqual(["law name Bad isn't a plain Bend name"]);
  });
});
