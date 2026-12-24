/**
 * Loops, each as a function that recurses on the rounds left.
 *
 * It takes what is left of the list, or how many rounds are, then the position, then what each round changes. The code after the loop is its end, where no round is left.
 *
 * @module
 */
import { type K, NAT } from "../../ir.ts";
import { natural } from "../../lower/terms.ts";
import type { Binder, Rounds as LoopRounds, Term } from "../block.ts";
import { closed, type Code, CONS, type Fun, funOf, give, NIL, oneMore, read, run, SUCC, type Val, type Var, ZERO } from "./code.ts";
import { bound, type Cx, functionOf, hiddenVar } from "./context.ts";
import { goBeside, inRounds, listHint } from "./lists.ts";
import { span } from "./values.ts";

type Loop = Extract<Term, { t: "loop" }>;

type Role = "for" | "forIndex" | "times";

const roleOf = (r: LoopRounds): Role => (r.by === "numbers" ? "times" : r.index ? "forIndex" : "for");

/** What a round is for: an item of a list, or a number. */
export const roundOf = ({ rounds }: Loop): Binder => (rounds.by === "items" ? rounds.item : rounds.index);

/** How a loop's rounds are counted down, for the function that has them. */
type Counting = { readonly left: Var; readonly rest: Var; readonly start: Val; readonly index: readonly (readonly [Var, Val])[]; readonly item: readonly Var[] };

const countingOf = (cx: Cx, r: LoopRounds): Counting => {
  if (r.by === "numbers") {
    const index = bound(cx, r.index);
    const { from, count } = span(cx, r.from, r.to);
    return { left: hiddenVar("left", NAT), rest: hiddenVar("rest", NAT), start: count, index: [[index, from]], item: [] };
  }
  const type: K = { k: "array", item: r.item.type };
  const item = bound(cx, r.item);
  const index = r.index ? [[bound(cx, r.index), closed(natural(0))] as const] : [];
  return { left: hiddenVar(listHint(r.list), type), rest: hiddenVar("rest", type), start: cx.value(cx, r.list), index, item: [item] };
};

/** The function for loop `t` and its first run. `done` is what follows the loop. */
export const loopCode = (cx: Cx, t: Loop): Code => {
  const { rounds, at } = t;
  const { left, rest, start, index, item } = countingOf(cx, rounds);
  const positions = index.map(([position]) => position);
  const params = t.params.map((p) => bound(cx, p));
  const on = bound(cx, roundOf(t));
  const beside = goBeside(cx, rounds.by === "items" ? (cx.beside.get(rounds.item.name) ?? []) : []);
  const { ret } = cx;
  const own = [...item, ...positions];

  const ends = funOf({ role: "end", on, ret, at });
  const body = funOf({ role: "body", on, front: [...own, ...beside.answers], ret, at });
  const shrinks = [...beside.lists, left, ...positions];
  const onward = new Map<Var, Val>([...beside.onward, [left, read(rest)], ...positions.map((position): readonly [Var, Val] => [position, oneMore(read(position))])]);
  const fun: Fun = functionOf(cx, {
    role: roleOf(rounds), on, front: shrinks, back: params, isFixed: true, ret, at,
    rounds: { shrinks, onward, body, ends, next: hiddenVar("next"), unit: hiddenVar("unit") },
  }, (self) => {
    cx.labels.set(t.label, (args) => run(self, [...onward, ...params.map((p, i): readonly [Var, Val] => [p, args[i]!])], true));
    cx.bodies.set(ends, cx.code(cx, t.done));
    cx.bodies.set(body, cx.code(inRounds(cx, "loop"), t.body));
    const [none, more] = rounds.by === "items" ? [NIL, CONS] : [ZERO, SUCC];
    return beside.opened({ c: "in", fun: ends }, {
      c: "match", on: left, arms: [{ c: none, binds: [], body: { c: "in", fun: ends } }, { c: more, binds: [...item, rest], brings: own, body: { c: "in", fun: body } }],
    });
  });
  return give(run(fun, [...beside.start, [left, start], ...index, ...params.map((p, i): readonly [Var, Val] => [p, cx.value(cx, t.init[i]!)])]));
};
