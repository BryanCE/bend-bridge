/**
 * One function walked along every path, its loops until what their locals hold stops growing.
 *
 * @module
 */
import { type Fold, foldLoop, type HostFn, type LoopStmt, readsOf, setIn, type Stmt, type Value } from "../host-ir.ts";
import { declOf } from "../ir.ts";
import { isOutcome } from "../outcomes.ts";
import { check, checkBound } from "./checks.ts";
import { ARITHMETIC, exactly, hull, most, type Range, repeated, STILL } from "./intervals.ts";
import { type Around, holding, keyFor, type Named, type Path, type Round, type WalkCx } from "./path.ts";
import { capped, either, ofType, raised, type Reach, UNKNOWN } from "./reach.ts";
import { assume, bound, type Branch, entering, heldBy, inArms, inBind, joined, numberOf, reachOf, sidesOf } from "./values.ts";

/** How many times a loop's locals may grow by what the loop adds before they are raised to the {@link widest} they could be. */
export const LOOP_ROUNDS = 3;

/** What setting `name` to `v` adds to it; undefined when `v` isn't `name` and a value that doesn't read it, added. */
const addedTo = (name: string, v: Value): Value | undefined => {
  if (v.v !== "op" || (v.op !== "nat.add" && v.op !== "int.add")) return undefined;
  const others = v.args.filter((x) => x.v !== "var" || x.name !== name);
  const [added] = others;
  return added && others.length === v.args.length - 1 && !readsOf(added).includes(name) ? added : undefined;
};

/** How far what a function returns reaches, and the ranges it stays in where it adds a step to its own result for each number it counts down: `whole` for every call, and `inside` for the calls it makes itself. */
type Returned = { readonly reach: Reach; readonly counted: { readonly whole: Range; readonly inside: Range } | undefined };

/** Note what `s` does to the local it sets, for the round it is in. */
const noteSet = (cx: WalkCx, path: Path, s: Extract<Stmt, { s: "set" }>): void => {
  if (!cx.inRound) return;
  const { steps } = cx.inRound;
  const added = addedTo(s.name, s.value);
  const before = steps.has(s.name) ? steps.get(s.name) : STILL;
  // A round runs each `set` at most once, or not at all.
  steps.set(s.name, added && before && ARITHMETIC["int.add"](before, hull(STILL, numberOf(cx, path, added))));
};

/** The most rounds loop `s`, reached from `path`, can run for. */
const mostRounds = (cx: WalkCx, path: Path, s: LoopStmt): bigint =>
  s.s === "each" ? numberOf(cx, path, { v: "over", how: "count", list: s.list, k: s.k, at: s.at }).hi : most(0n, numberOf(cx, path, s.to).hi - numberOf(cx, path, s.from).lo);

/** Walk one round of loop `s` from `start`, which `enter` begins: what is known where it goes on with the next round, and at each `break`, and its {@link Round} steps. */
const round = (cx: WalkCx, s: LoopStmt, start: Path, enter: (start: Path) => Path): { readonly next: Path | undefined; readonly breaks: readonly Path[]; readonly steps: Round["steps"] } => {
  const outer = cx.inRound;
  const early: Round = { continue: [], break: [], steps: new Map() };
  cx.inRound = early;
  const end = walk(cx, s.body, enter(start));
  cx.inRound = outer;
  return { next: joined(cx, start, [end, ...early.continue]), breaks: early.break, steps: early.steps };
};

/** What is known after a loop, however many rounds it ran for: what each round starts from, once no round adds to it, with what the last one adds, or what a `break` left. */
const looped = (cx: WalkCx, path: Path, s: LoopStmt): Path | undefined => {
  const enter = entering(cx, path, s);
  if (!enter) return path;
  let locals = [...new Set(setIn(s.body))].flatMap((name) => {
    const named = path.names.get(name);
    return named ? [{ name, k: named.k, reach: heldBy(cx, path, name) }] : [];
  });
  const before = most(0n, mostRounds(cx, path, s) - 1n);
  /** All that local `name` can hold where a round starts, by what the rounds before it add; undefined where they do more to it than add. */
  const byRounds = (name: string, steps: Round["steps"]): Range | undefined => {
    const { range } = heldBy(cx, path, name);
    const added = steps.get(name);
    return range && added && ARITHMETIC["int.add"](range, repeated(added, before));
  };
  // Locals that add one another settle in a round each. Any still growing after that could take a round for every number there is.
  const settled = LOOP_ROUNDS + locals.length;
  for (let rounds = 0; ; rounds++) {
    const start = locals.reduce((p, { name, k, reach }) => holding(cx, p, name, k, reach), path);
    const { next, breaks, steps } = round(cx, s, start, enter);
    const walked = locals.map((x) => {
      const ended = next ? either(x.reach, heldBy(cx, next, x.name)) : x.reach;
      const cap = byRounds(x.name, steps);
      const again = capped(ended, cap);
      const wider = raised(x.reach, again);
      if (wider === x.reach) return { local: x, ended };
      return { local: { ...x, reach: rounds < LOOP_ROUNDS ? again : rounds < settled ? capped(wider, cap) : wider }, ended };
    });
    if (walked.every(({ local }, i) => local === locals[i])) {
      // The last round ends past what any round starts from only for a local kept to its cap.
      const last = walked.filter(({ local, ended }) => raised(local.reach, ended) !== local.reach);
      const after = last.reduce((p, { local: { name, k }, ended }) => holding(cx, p, name, k, { ...ended, range: ended.range && exactly(ended.range) }), start);
      return joined(cx, after, [after, ...breaks]);
    }
    locals = walked.map(({ local }) => local);
  }
};

/** What is known after the loop of `v`, where its `acc` holds what `v` gives; its body is checked on the way. Undefined when no path gets there. */
const folded: WalkCx["folded"] = (cx: WalkCx, path: Path, v: Fold): Path | undefined => {
  const start = bound(cx, path, v.acc, v.to, v.init);
  return start && looped(cx, start, foldLoop(v));
};

const branched = (cx: WalkCx, path: Path, s: Branch): Path | undefined => {
  const bodies = [...s.arms.map((arm) => arm.body), s.otherwise];
  return joined(cx, path, inArms(cx, path, s.on, s.arms, s.at).map((at, i) => walk(cx, bodies[i] ?? [], at)));
};

/** What `v` adds to what a call of `fn` itself returns; undefined where it is anything but that result with values added. */
const addedToOwn = (cx: WalkCx, path: Path, v: Value): Range | undefined => {
  if (v.v === "call") return v.fn === cx.fn.id ? STILL : undefined;
  if (v.v === "var") {
    const from = path.names.get(v.name)?.from;
    return from && addedToOwn(cx, { ...path, names: from.names }, from.value);
  }
  if (v.v === "bind") return addedToOwn(cx, inBind(cx, path, v), v.body);
  if (v.v !== "op" || (v.op !== "nat.add" && v.op !== "int.add")) return undefined;
  const [a, b] = v.args;
  if (!a || !b) return undefined;
  const [left, right] = [addedToOwn(cx, path, a), addedToOwn(cx, path, b)];
  const own = left ?? right;
  return own && ARITHMETIC["int.add"](own, hull(STILL, numberOf(cx, path, left ? b : a)));
};

/** Note whether `v`, which `fn` returns, is its own result with a step added, on each side it can choose. */
const noteStep = (cx: WalkCx, path: Path, v: Value): void => {
  if (v.v === "pick" || v.v === "cases") {
    for (const side of sidesOf(cx, path, v)) noteStep(cx, side.path, side.value);
    return;
  }
  if (v.v === "bind") {
    noteStep(cx, inBind(cx, path, v), v.body);
    return;
  }
  const added = addedToOwn(cx, path, v);
  if (added) cx.step = hull(cx.step, added);
  else {
    const { range } = reachOf(cx, path, v);
    cx.base = cx.base && range ? hull(cx.base, range) : (cx.base ?? range);
  }
};

/** What is known after `s`; undefined when no path gets past it. */
const statement = (cx: WalkCx, path: Path, s: Stmt): Path | undefined => {
  switch (s.s) {
    case "return": {
      check(cx, path, s.value);
      const value = reachOf(cx, path, s.value);
      cx.returned = cx.returned ? either(cx.returned, value) : value;
      if (cx.counter !== undefined) noteStep(cx, path, s.value);
      return undefined;
    }
    case "let":
      check(cx, path, s.value);
      // The app has no name for the outcome of a call.
      if (isOutcome(declOf(s.k, cx.decls))) cx.named.set(s.name, s.value);
      return bound(cx, path, s.name, s.k, s.value);
    case "set":
      check(cx, path, s.value);
      noteSet(cx, path, s);
      return bound(cx, path, s.name, path.names.get(s.name)?.k ?? cx.fn.ret, s.value);
    case "each":
    case "count":
      if (s.s === "each") check(cx, path, s.list);
      else {
        check(cx, path, s.from);
        checkBound(cx, path, s.to);
      }
      for (const name of setIn(s.body)) cx.inRound?.steps.set(name, undefined);
      return looped(cx, path, s);
    case "continue":
    case "break":
      cx.inRound?.[s.s].push(path);
      return undefined;
    case "if":
      check(cx, path, s.cond);
      return joined(cx, path, [walk(cx, s.yes, assume(cx, path, s.cond, true)), walk(cx, s.no, assume(cx, path, s.cond, false))]);
    case "branch": return branched(cx, path, s);
  }
};

/** What is known after `stmts`; statements no path reaches are left out. */
export const walk = (cx: WalkCx, stmts: readonly Stmt[], path: Path | undefined): Path | undefined => {
  let here = path;
  for (const s of stmts) {
    if (!here) break;
    here = statement(cx, here, s);
  }
  return here;
};

/** Walk `fn` with parameters reaching `params`, reporting each operation that might differ; gives what it returns. */
export const walkFunction = (fn: HostFn, params: readonly Reach[], around: Around): Returned => {
  const cx: WalkCx = { ...around, fn, counter: around.countedBy(fn.id), countsFrom: 0n, keys: new Map(), byDefinition: new Set(), named: new Map(), inRound: undefined, returned: undefined, base: undefined, step: STILL, folded };
  const names = new Map<string, Named>();
  const ranges = new Map<string, Range>();
  for (const [i, p] of fn.params.entries()) {
    const { range, over } = params[i] ?? ofType(p.k, cx.decls);
    const key = keyFor(cx, `var ${p.name}`);
    names.set(p.name, { key, k: p.k, from: undefined, over });
    if (range) ranges.set(key, range);
  }
  walk(cx, fn.body, { names, ranges, atLeast: new Set(), notZero: new Set() });
  const { returned: reach = UNKNOWN, base, step, countsFrom } = cx;
  if (!base || countsFrom === 0n) return { reach, counted: undefined };
  /** What `fn` returns where it adds its step `times` times over. */
  const after = (times: bigint): Range => ARITHMETIC["int.add"](base, repeated(step, times));
  // A call `fn` makes is given one less, so it has one step fewer left.
  return { reach, counted: { whole: after(countsFrom), inside: after(countsFrom - 1n) } };
};
