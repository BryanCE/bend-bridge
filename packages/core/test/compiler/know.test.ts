// Which arms the data flow shows no path takes, and which it must leave. Most programs are the block form of an app in cases/ts: a circle, a square and a dot stand for the cases of the type it has there.
import { describe, expect, test } from "bun:test";
import { type Binder, eachInside, type Exp, type Term } from "../../src/compiler/block.ts";
import { faultsIn } from "../../src/compiler/check.ts";
import { know, NO_RETURN } from "../../src/compiler/know.ts";
import type { Types } from "../../src/compiler/pass.ts";
import { BOOL, type Decl, type K, NAT, type Problem, STRING } from "../../src/ir.ts";
import { arm, at, b, bind, block, bool, doing, each, field, fn, jump, law, listOf, loop, make, match, nat, none, op, optional, programOf, ret, SHAPE, SIZE, some, stop, text, v, when } from "./build.ts";

const ORDER: K = { k: "ref", name: "Order" };
const STEP: K = { k: "ref", name: "Step" };
const has = (ts: string, type: K) => ({ ts, bend: ts, type });
/** A record that holds a shape, and a union with a field that two of its three cases have. */
const more: readonly Decl[] = [
  { kind: "record", name: "Order", bendName: "Order", tsExpr: "App.Order", ctor: "Order", fields: [has("state", SHAPE), has("size", NAT)] },
  { kind: "union", name: "Step", bendName: "Step", tsExpr: "App.Step", tagKey: "kind", cases: [{ tag: "up", ctor: "Up", fields: [has("by", NAT)] }, { tag: "down", ctor: "Down", fields: [has("by", NAT)] }, { tag: "stay", ctor: "Stay", fields: [] }] },
];
const withMore = (types: Types): Types => ({ ...types, decls: new Map([...types.decls, ...more.map((d) => [d.name, d] as const)]) });

/** The name or the field that `e` reads, as the source writes it. */
const written = (e: Exp): string => (e.e === "name" ? e.name : e.e === "field" ? `${written(e.of)}.${e.field}` : "?");

/** The arms that each `match` on `on` in `body` has, in the order they run. */
const armsOn = (body: Term, on: string): readonly string[] => {
  const found: string[] = [];
  const exp = (e: Exp): void => eachInside(e, { exp, term });
  const term = (t: Term): void => {
    if (t.t === "match" && written(t.on) === on) found.push(t.arms.map((x) => x.tag).join("|"));
    eachInside(t, { exp, term });
  };
  term(body);
  return found;
};

/** A function of `params` that is `body`, with what is known in it. A result with no problem breaks no rule of block form. */
const known = (params: readonly Binder[], body: Term, result: K = NAT): { readonly body: Term; readonly problems: readonly Problem[] } => {
  const { program, types } = programOf([fn("f", params, result, body)]);
  const all = withMore(types);
  expect(faultsIn(program, all).filter((fault) => !fault.includes("not every case it can be has that field"))).toEqual([]);
  const { result: after, problems } = know(program, all);
  if (problems.length === 0) expect(faultsIn(after, all)).toEqual([]);
  return { body: after.fns[0]?.body ?? body, problems };
};

const ALL = "circle|square|dot";
const TAGS = ["circle", "square", "dot"];
let opened = 0;
const opens = (type: K, ...cases: readonly string[]): Binder => b(`is.${++opened}`, type, cases.length > 0 ? cases : undefined);
/** Whether the shape `of` is one of `tags`. */
const is = (of: Exp, ...tags: readonly string[]): Exp => doing(BOOL, match(of, SHAPE, TAGS.map((tag) => arm(tag, ret(bool(tags.includes(tag))), opens(SHAPE, tag)))));
const isPresent = (of: Exp, inner: K): Exp => doing(BOOL, match(of, optional(inner), [arm("none", ret(bool(false))), arm("some", ret(bool(true)), opens(inner))]));
const not = (e: Exp): Exp => op("bool.not", e);
/** A `switch` on the case of a shape. */
const byShape = (of: Exp, circle: Term, square: Term, dot: Term): Term => match(of, SHAPE, [circle, square, dot].map((body, i) => arm(TAGS[i] ?? "", body, opens(SHAPE, TAGS[i] ?? ""))));

const n = v("n");
const x = v("x");
const xs = v("xs");
const p = v("p");
/** A test that says nothing of any case. */
const rare = op("nat.eq", n, nat(7));
const circle = make(SHAPE, "circle", { name: text(""), r: nat(1) });
const square = make(SHAPE, "square", { name: text(""), side: nat(1) });
const dot = make(SHAPE, "dot", { name: text("") });
const N = b("n", NAT);
const P = b("p", SHAPE);
const XS = b("xs", listOf(NAT));
const items = each(xs, b("x", NAT));
const answers = (): Term => byShape(p, ret(nat(1)), ret(nat(2)), ret(nat(3)));

describe("a test, on each of its sides", () => {
  const either = doing(BOOL, when(is(p, "dot"), ret(bool(true)), ret(op("nat.eq", n, nat(0)))));
  const and = doing(BOOL, when(not(is(p, "dot")), ret(op("nat.gt", n, nat(0))), ret(bool(false))));

  test("guard-else-switch: neither side of an `||` holds where it is false, and it says nothing where it is true", () => {
    const { body, problems } = known([P, N], when(either, ret(nat(0)), byShape(p, ret(field(p, "r")), ret(field(p, "side")), stop(NO_RETURN))));
    expect(problems).toEqual([]);
    expect(armsOn(body, "p")).toEqual([ALL, "circle|square"]);
    expect(armsOn(known([P, N], when(either, answers(), ret(nat(0)))).body, "p")).toEqual([ALL, ALL]);
  });

  test("guard-and-switch: both sides of an `&&` hold where it is true, and it says nothing where it is false", () => {
    const { body, problems } = known([P, N], when(and, byShape(p, ret(nat(1)), ret(nat(2)), stop(NO_RETURN)), ret(nat(0))));
    expect(problems).toEqual([]);
    expect(armsOn(body, "p")).toEqual([ALL, "circle|square"]);
    expect(armsOn(known([P, N], when(and, ret(nat(0)), answers())).body, "p")).toEqual([ALL, ALL]);
  });

  test("the same of `bool.and` and `bool.or`, which compute both sides", () => {
    const both = op("bool.and", is(p, "circle", "dot"), is(p, "circle", "square"));
    expect(armsOn(known([P], when(both, answers(), ret(nat(0)))).body, "p")).toEqual([ALL, ALL, "circle"]);
    // A circle makes both true, so where the `and` is false it is one of the others, and either of them.
    expect(armsOn(known([P], when(both, ret(nat(0)), answers())).body, "p")).toEqual([ALL, ALL, "square|dot"]);
    const one = op("bool.or", is(p, "circle"), rare);
    expect(armsOn(known([P, N], when(one, answers(), ret(nat(0)))).body, "p")).toEqual([ALL, ALL]);
    expect(armsOn(known([P, N], when(one, ret(nat(0)), answers())).body, "p")).toEqual([ALL, "square|dot"]);
  });

  test("one with a name shows what the name holds", () => {
    expect(armsOn(known([P], bind(b("done", BOOL), is(p, "circle"), when(v("done"), ret(nat(0)), answers()))).body, "p")).toEqual([ALL, "square|dot"]);
  });

  test("what paths know when they come together holds after it, where all of them do", () => {
    const guarded = (first: Term): Term => block("after", [], first, answers());
    expect(armsOn(known([P, N], guarded(when(is(p, "circle"), ret(nat(0)), when(rare, jump("after"), jump("after"))))).body, "p")).toEqual([ALL, "square|dot"]);
    expect(armsOn(known([P, N], guarded(when(is(p, "circle"), when(rare, ret(nat(0)), jump("after")), jump("after")))).body, "p")).toEqual([ALL, ALL]);
  });

  test("of one that is absent or a circle, what is inside is a circle", () => {
    const Q = b("q", optional(SHAPE));
    const other = doing(BOOL, match(v("q"), optional(SHAPE), [arm("none", ret(bool(false))), arm("some", ret(is(v("in"), "square", "dot")), b("in", SHAPE))]));
    const after = match(v("q"), optional(SHAPE), [arm("none", ret(nat(0))), arm("some", byShape(v("q.2"), ret(nat(1)), ret(nat(2)), ret(nat(3))), b("q.2", SHAPE))]);
    const { body } = known([Q], when(other, ret(nat(0)), after));
    expect(armsOn(body, "q")).toEqual(["none|some", "none|some"]);
    expect(armsOn(body, "q.2")).toEqual(["circle"]);
  });
});

describe("another value of the same variable", () => {
  const maybe = optional(NAT);
  const present = (of: string, as: string, body: Term): Term => match(v(of), maybe, [arm("none", stop(`\`${of}\` can't be absent here`)), arm("some", body, b(as, NAT))]);
  const params = [b("first", maybe), b("second", maybe)];
  const held = (then: Term): Term => bind(b("u", maybe), v("first"), when(not(isPresent(v("u"), NAT)), ret(nat(0)), bind(b("held", maybe), v("u"), bind(b("u.2", maybe), v("second"), then))));

  test("held-then-set: a test of the first says nothing of the second, and still holds of a copy of the first", () => {
    const { body, problems } = known(params, held(when(not(isPresent(v("u.2"), NAT)), ret(nat(0)), present("held", "h", ret(v("h"))))));
    expect(problems).toEqual([]);
    expect(armsOn(body, "held")).toEqual(["some"]);
    expect(armsOn(body, "u.2")).toEqual(["none|some"]);
  });

  test("held-then-cleared: the second may be absent, and code that counts on it is a problem", () => {
    const { problems } = known(params, held(present("u.2", "h", ret(v("h")))));
    expect(problems).toEqual([{ where: at, problem: "nothing shows that `u.2` can't be absent here", fix: "test for it on every path that gets here" }]);
  });

  const Q = b("q", SHAPE);
  const swapped = (yes: Term): Term => when(not(is(p, "circle")), ret(nat(0)), block("on", [b("p.2", SHAPE), b("q.2", SHAPE)], when(rare, yes, jump("on", p, v("q"))), when(is(v("q.2"), "dot"), ret(nat(0)), byShape(v("p.2"), ret(nat(0)), ret(nat(5)), ret(nat(7))))));

  test("swap-narrowed: after a swap on some path, the first can be all that the second could", () => {
    const { body } = known([P, Q, N], swapped(jump("on", v("q"), p)));
    expect(armsOn(body, "p.2")).toEqual([ALL]);
    expect(armsOn(body, "q.2")).toEqual([ALL]);
    expect(armsOn(known([P, Q, N], swapped(jump("on", p, p))).body, "p.2")).toEqual(["circle"]);
  });

  test("ternary-both-sides: a value chosen can be what either side is", () => {
    const chosen = (other: Exp): Term => when(not(is(p, "circle")), ret(nat(0)), bind(b("cur", SHAPE), doing(SHAPE, when(v("on"), ret(doing(SHAPE, when(rare, ret(other), ret(p)))), ret(p))), byShape(v("cur"), ret(nat(0)), ret(nat(5)), ret(nat(7)))));
    const params2 = [P, Q, b("on", BOOL), N];
    expect(armsOn(known(params2, chosen(v("q"))).body, "cur")).toEqual([ALL]);
    expect(armsOn(known(params2, chosen(square)).body, "cur")).toEqual(["circle|square"]);
    expect(armsOn(known(params2, chosen(p)).body, "cur")).toEqual(["circle"]);
  });

  test("field-union-replaced: a field of another record is another value, and the same field of the same record is one", () => {
    const state = (of: string): Exp => field(v(of), "state");
    const params3 = [b("first", ORDER), b("second", ORDER), N];
    const waits = (then: Term): Term => when(not(is(state("first"), "circle")), ret(nat(0)), then);
    const replaced = known(params3, waits(block("on", [b("order", ORDER)], when(rare, jump("on", v("second")), jump("on", v("first"))), bind(b("now", SHAPE), state("order"), byShape(v("now"), ret(nat(0)), ret(field(v("now"), "side")), ret(nat(7)))))));
    expect(replaced.problems).toEqual([]);
    expect(armsOn(replaced.body, "now")).toEqual([ALL]);
    expect(armsOn(known(params3, waits(bind(b("now", SHAPE), state("first"), byShape(v("now"), ret(nat(0)), ret(nat(5)), ret(nat(7)))))).body, "now")).toEqual(["circle"]);
    const read = known(params3, waits(ret(field(state("first"), "r"))));
    expect(read.problems).toEqual([]);
    expect(armsOn(read.body, "first.state")).toEqual([ALL, "circle"]);
  });
});

describe("a loop", () => {
  const carrying = (params: readonly (readonly [string, Exp])[], body: Term): Term => loop("next", items, params.map(([name, first]) => [b(name, SHAPE), first] as const), body, ret(nat(0)));
  const params = [XS, N];

  test("loop-continue-carries: what a `continue` leaves comes to the next round", () => {
    const shown = (atContinue: Exp): Term => carrying([["mode", dot]], block("on", [], byShape(v("mode"), jump("on"), ret(nat(5)), jump("on")), when(op("bool.and", op("nat.gt", x, nat(1)), rare), jump("next", atContinue), jump("next", circle))));
    expect(armsOn(known(params, shown(square)).body, "mode")).toEqual([ALL]);
    expect(armsOn(known(params, shown(dot)).body, "mode")).toEqual(["circle|dot"]);
  });

  test("loop-earlier-round: a case that takes two rounds to come still comes", () => {
    const seen = (last: Exp): Term => carrying([["step", circle]], byShape(v("step"), jump("next", square), when(rare, jump("next", last), jump("next", v("step"))), ret(nat(5))));
    expect(armsOn(known(params, seen(dot)).body, "step")).toEqual([ALL]);
    expect(armsOn(known(params, seen(circle)).body, "step")).toEqual(["circle|square"]);
  });

  test("fixpoint-chain: a case goes from one variable to the next, a round at a time", () => {
    const moved = (last: Exp): Term => carrying([["a", circle], ["c", circle], ["d", circle]], block("on", [], byShape(v("a"), jump("on"), jump("on"), ret(nat(5))), when(rare, jump("next", v("c"), v("d"), last), jump("next", v("c"), v("d"), square))));
    expect(armsOn(known(params, moved(dot)).body, "a")).toEqual([ALL]);
    expect(armsOn(known(params, moved(square)).body, "a")).toEqual(["circle|square"]);
  });

  test("held-in-loop and optional-in-loop: a value that starts absent and is set is either", () => {
    const maybe = optional(NAT);
    const kept = (set: Exp): Term => loop("next", items, [[b("last", maybe), none(maybe)]], match(v("last"), maybe, [arm("none", jump("next", set)), arm("some", when(rare, ret(v("last.2")), jump("next", none(maybe))), b("last.2", NAT))]), ret(nat(0)));
    expect(armsOn(known(params, kept(some(maybe, x))).body, "last")).toEqual(["none|some"]);
    expect(armsOn(known(params, kept(v("last"))).body, "last")).toEqual(["none"]);
  });

  test("boolean-in-loop: a bool is followed as any case is", () => {
    const alarm = (armed: Exp): Term => loop("next", items, [[b("armed", BOOL), bool(false)], [b("fired", BOOL), bool(false)]],
      when(v("fired"), ret(nat(5)), block("on", [b("fired.2", BOOL)], when(v("armed"), jump("on", bool(true)), jump("on", v("fired"))), when(rare, jump("next", armed, v("fired.2")), jump("next", v("armed"), v("fired.2"))))), ret(nat(0)));
    const live = known(params, alarm(bool(true))).body;
    expect([armsOn(live, "fired"), armsOn(live, "armed")]).toEqual([["true|false"], ["true|false"]]);
    const never = known(params, alarm(bool(false))).body;
    expect([armsOn(never, "fired"), armsOn(never, "armed")]).toEqual([["false"], ["false"]]);
  });

  test("optional-union-in-loop: what is inside an optional goes round with it", () => {
    const maybe = optional(SHAPE);
    const due = (next: Exp): Term => match(v("q"), maybe, [arm("none", ret(nat(0))), arm("some", when(not(is(v("q.2"), "circle")), ret(nat(0)),
      loop("next", items, [[b("cur", maybe), v("q")]], match(v("cur"), maybe, [arm("none", ret(nat(0))), arm("some", byShape(v("cur.2"), when(rare, jump("next", next), jump("next", v("cur"))), ret(nat(5)), ret(nat(7))), b("cur.2", SHAPE))]), ret(nat(0)))), b("q.2", SHAPE))]);
    const all = [b("q", maybe), b("o", maybe), ...params];
    const set = known(all, due(v("o"))).body;
    expect([armsOn(set, "cur"), armsOn(set, "cur.2")]).toEqual([["none|some"], [ALL]]);
    const same = known(all, due(v("q"))).body;
    expect([armsOn(same, "cur"), armsOn(same, "cur.2")]).toEqual([["some"], ["circle"]]);
  });

  const rows = each(v("rows"), b("row", listOf(NAT)));
  const inRow = each(v("row"), b("x", NAT));
  const ROWS = b("rows", listOf(listOf(NAT)));

  test("nested-break-carries: a `break` of the inner loop, and one of the outer loop, each leave what they set", () => {
    const { body, problems } = known([ROWS, N], block("out", [b("exit.4", SHAPE)],
      loop("outer", rows, [[b("exit", SHAPE), circle]],
        block("in", [b("exit.3", SHAPE)], loop("inner", inRow, [], when(rare, jump("in", square), jump("inner")), jump("in", v("exit"))), when(is(v("exit.3"), "square"), jump("out", dot), jump("outer", v("exit.3")))),
        jump("out", v("exit"))),
      byShape(v("exit.4"), ret(nat(0)), stop(NO_RETURN), ret(nat(5)))));
    expect(problems).toEqual([]);
    expect(armsOn(body, "exit.4")).toEqual(["circle|dot"]);
    expect(armsOn(body, "exit.3")).toEqual(["circle|square"]);
  });

  test("nested-loop-resets: what an inner loop ends with comes to the next round of the outer one", () => {
    const turned = (last: Exp): Term => loop("outer", rows, [[b("turn", SHAPE), circle]],
      block("on", [], byShape(v("turn"), jump("on"), jump("on"), ret(nat(5))),
        loop("inner", inRow, [[b("turn.2", SHAPE), circle]], when(is(v("turn.2"), "circle"), jump("inner", square), when(rare, jump("inner", last), jump("inner", circle))), jump("outer", v("turn.2")))),
      ret(nat(0)));
    expect(armsOn(known([ROWS, N], turned(dot)).body, "turn")).toEqual([ALL]);
    expect(armsOn(known([ROWS, N], turned(circle)).body, "turn")).toEqual(["circle|square"]);
  });
});

describe("what it writes", () => {
  test("a field is read from a name of the one case the path shows, by a `match` before it", () => {
    const { body, problems } = known([P], when(is(p, "circle"), ret(op("nat.add", field(p, "r"), field(p, "r"))), ret(nat(0))));
    const r = field(v("p.2"), "r");
    expect(problems).toEqual([]);
    expect(body.t === "match" && body.arms[0]?.body).toEqual(match(p, SHAPE, [arm("circle", ret(op("nat.add", r, r)), b("p.2", SHAPE, ["circle"]))], "square", "dot"));
  });

  test("in an arm of a `match` on the value, that arm's name has the field", () => {
    const opens3 = TAGS.map((tag, i) => b(`p.${i + 2}`, SHAPE, [tag]));
    const switched = (r: Exp): Term => match(p, SHAPE, [arm("circle", ret(r), opens3[0]), arm("square", ret(nat(2)), opens3[1]), arm("dot", ret(nat(3)), opens3[2])]);
    expect(known([P], switched(field(p, "r"))).body).toEqual(switched(field(v("p.2"), "r")));
  });

  test("a field of several cases that are left is chosen by case, and one that every case has is read as it is", () => {
    const S = b("s", STEP);
    const isStay = doing(BOOL, match(v("s"), STEP, [arm("up", ret(bool(false)), b("i", STEP, ["up"])), arm("down", ret(bool(false)), b("j", STEP, ["down"])), arm("stay", ret(bool(true)), b("k", STEP, ["stay"]))]));
    const { body, problems } = known([S], when(isStay, ret(nat(0)), ret(field(v("s"), "by"))));
    expect(problems).toEqual([]);
    expect(armsOn(body, "s")).toEqual(["up|down|stay", "up|down"]);
    expect(known([P], ret(field(p, "name")), STRING).body).toEqual(ret(field(p, "name")));
  });

  test("the cases a name can be are on it", () => {
    const { body } = known([N], block("on", [b("s", SHAPE)], when(rare, jump("on", circle), jump("on", dot)), ret(nat(0))));
    expect(body.t === "block" && body.params).toEqual([b("s", SHAPE, ["circle", "dot"])]);
  });

  test("a block that only dead code jumps to is gone", () => {
    expect(known([N], block("on", [], when(bool(true), ret(n), jump("on")), ret(nat(0)))).body).toEqual(match(bool(true), BOOL, [arm("true", ret(n))], "false"));
  });
});

describe("a problem", () => {
  const noReturn = { where: at, problem: "a path through this function reaches its end without returning", fix: "return a value on every path" };

  test("a path that ends without a return, but not where no path gets", () => {
    expect(known([N], when(rare, ret(n), stop(NO_RETURN))).problems).toEqual([noReturn]);
    expect(known([P], byShape(p, ret(nat(1)), ret(nat(2)), stop(NO_RETURN))).problems).toEqual([noReturn]);
    expect(known([P], when(is(p, "dot"), ret(nat(0)), byShape(p, ret(nat(1)), ret(nat(2)), stop(NO_RETURN)))).problems).toEqual([]);
  });

  test("a field that a case it can be doesn't have", () => {
    const unknown = { where: at, problem: "`p.r` is read where p's case isn't known", fix: "branch on p's tag first, and read the field inside the branch" };
    expect(known([P], ret(field(p, "r"))).problems).toEqual([unknown]);
    expect(known([P], when(is(p, "dot"), ret(nat(0)), ret(field(p, "r")))).problems).toEqual([unknown]);
  });

  test("a case with no arm, whatever an earlier pass said of it", () => {
    const { program, types } = programOf([fn("f", [P], NAT, match(p, SHAPE, [arm("circle", ret(nat(1)), b("i", SHAPE, ["circle"])), arm("square", ret(nat(1)), b("j", SHAPE, ["square"]))], "dot"))]);
    expect(know(program, types).problems.map((x) => x.problem)).toEqual(["a value that can be \"dot\" here has no code for that case"]);
  });
});

test("a law's conditions hold for the later ones and for its sides", () => {
  const r = field(p, "r");
  const claimed = (...given: readonly Exp[]): readonly string[] => {
    const { program, types } = programOf([], [law("l", [P], NAT, r, nat(1), ...given)]);
    const { result, problems } = know(program, types);
    if (problems.length === 0) expect(faultsIn(result, types)).toEqual([]);
    return problems.map((problem) => problem.problem);
  };
  const unknown = "`p.r` is read where p's case isn't known";
  expect(claimed(is(p, "circle"), op("nat.eq", r, nat(1)))).toEqual([]);
  expect(claimed(op("nat.eq", r, nat(1)), is(p, "circle"))).toEqual([unknown]);
  expect(claimed(not(is(p, "circle")))).toEqual([unknown]);
});

describe("the work grows with the program", () => {
  test("hang-nested-loops: nine loops, each with five variables that take five rounds to settle", () => {
    const [small, large] = [make(SIZE, "small"), make(SIZE, "large")];
    const names = (depth: number): readonly string[] => ["a", "b", "c", "d", "e"].map((name) => `${name}${depth}`);
    const nested = (depth: number): Term => {
      const marks = names(depth);
      const around = (): Term => (depth === 0 ? ret(nat(0)) : jump(`next${depth - 1}`, ...names(depth - 1).slice(1).map(v), large));
      const body = depth === 8 ? jump("next8", ...marks.slice(1).map(v), large) : nested(depth + 1);
      return loop(`next${depth}`, each(xs, b(`x${depth}`, NAT)), marks.map((name) => [b(name, SIZE), small] as const),
        block(`on${depth}`, [], match(v(marks[0] ?? ""), SIZE, [arm("small", jump(`on${depth}`)), arm("large", jump(`on${depth}`))]), body), around());
    };
    const { body } = known([XS], nested(0));
    expect(Array.from({ length: 9 }, (_, depth) => armsOn(body, `a${depth}`))).toEqual(Array.from({ length: 9 }, () => ["small|large"]));
  });

  test("hang-nested-choices: thirty tests inside one another, and sixty in a row", () => {
    const inside = (depth: number): Term => (depth === 30 ? answers() : when(is(p, "circle", depth % 2 === 0 ? "square" : "dot"), inside(depth + 1), ret(nat(0))));
    expect(armsOn(known([P], inside(0)).body, "p").at(-1)).toBe("circle");
    const inARow = (at2: number): Term => (at2 === 60 ? ret(v("s60")) : block(`on${at2}`, [b(`s${at2 + 1}`, NAT)], when(is(p, "circle"), jump(`on${at2}`, nat(1)), jump(`on${at2}`, v(`s${at2}`))), inARow(at2 + 1)));
    expect(armsOn(known([P, b("s0", NAT)], inARow(0)).body, "p")).toEqual(Array.from({ length: 60 }, () => ALL));
  });
});
