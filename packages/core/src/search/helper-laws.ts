/**
 * Helper laws: what the search states itself for a goal Bend refused, about the loop, the condition or the call's result the goal is stuck on, or the `&&`, `||` and `!` left in it.
 *
 * @module
 */
import type { Refusal } from "../bend-failure.ts";
import { childrenOf, HOLE, printedLemma, readTerm, replaceTerm, showTerm, substitute, type Goal, type Term } from "../bend-read.ts";
import { printExpr, type BendLaw, type DefRole, type Expr, type Param } from "../bend-term.ts";
import { freshName } from "../bend-names.ts";
import { oncePer } from "../remember.ts";
import { COMPUTE, isAboutCondition, isEquation } from "./candidate.ts";
import type { Known, Uses } from "./facts.ts";
import { awaitingValues, fitTogether, flipped, NO_USES, together, usesOf, type Stuck } from "./in-hand.ts";
import type { Roles } from "./input.ts";
import { awaited, getsFurther, goneOver } from "./openings.ts";
import { comparedIn, tighterThan } from "./order.ts";
import type { Pattern, Ways } from "./shapes.ts";
import { BOOL_DEFS, differencesBetween, isTranslated, namesIn, readSignature, resultOf, termsIn, type Call, type PrintedType, type Signature } from "./terms.ts";

/**
 * A helper law without its name: what it says, and the parameter every proof of it splits, `but` those no proof of it does, or `every` for one proven by a split on all of them.
 * `general` is there for one that says a goal for every value of a call in it, or of its variables, told nothing: its induction may get stuck on a condition of its own.
 */
export type Helper = { readonly law: Omit<BendLaw, "name">; readonly splits: { readonly on: string } | { readonly but: readonly string[] } | "every"; readonly general?: true };

/**
 * A helper law about the goal it was stated for, and how it rewrites that goal: called with `args` it says `from` equals `to`, or gives that by `proofFrom`, and
 * `around` is the goal's left side with a hole, `_`, where `from` is. `uses` has what the facts in hand it is told, or that `proofFrom` has, take. The goal is rewritten with
 * `first`, a fact in hand or another spelling of it, before that, where there is one. `early` is there for one to try before any split on a condition: a split would say less.
 */
export type GoalHelper = Helper & { readonly first?: Known; readonly args: readonly string[]; readonly from: Term; readonly to: Term; readonly around: Term; readonly uses: Uses; readonly proofFrom?: (call: string) => string; readonly early?: true };

/** What helper laws are read from, beside the goal: what each def is for, the ways to split a value, and a def's type as Bend prints it. */
export type Reading = { readonly roles: Roles; readonly ways: Ways; readonly printedType: PrintedType };

const TRUE: Term = { t: "ctor", ctor: "True", args: [] };

/** What a helper law claims, as text, whatever its parameters are called: two with the same claim are the same helper. */
export const claimOf = oncePer(({ params, lhs, rhs }: Helper["law"]): string => {
  const places = new Map(params.map(({ name }, i): [string, Term] => [name, { t: "var", name: `v${i}` }]));
  const placed = (text: string): string => {
    const x = readTerm(text);
    return x ? showTerm(substitute(x, places)) : text;
  };
  const types = params.map((p) => {
    const told = isEquation(p) ? printedLemma(p.name, p.type) : undefined;
    return told ? `${showTerm(substitute(told.lhs, places))} == ${showTerm(substitute(told.rhs, places))}` : p.type;
  });
  return `${types.join(", ")} -> ${placed(printExpr(lhs))} == ${placed(printExpr(rhs))}`;
});

/** The variables among `names` as parameters, with the types they have where a goal was refused. Bend's context has every variable of the goal, so any other name is a type's. */
function typedIn({ context }: Refusal, names: ReadonlySet<string>): readonly Param[] {
  const types = new Map(context.map((c) => [c.name, c.type]));
  return [...names].flatMap((name): Param[] => {
    const type = types.get(name);
    return type === undefined ? [] : [{ name, type }];
  });
}

// --- about a loop --------------------------------------------------------------

/**
 * The roles of the defs a function calls to start a loop, and how many of a def's first parameters say which round it is at: the list left, with the
 * position of its first item where the loop names that, or how many rounds are left and the index. A proof splits the first of them. What the loop carries comes after them.
 */
const LOOPS: ReadonlyMap<DefRole | undefined, number> = new Map([["for", 1], ["forIndex", 2], ["times", 2]]);

/** A call of a loop, its def, the parameters it carries from round to round, and the value each of its parameters has where a goal is stuck on it, by parameter name. */
type StuckLoop = { readonly at: Call; readonly fn: string; readonly signature: Signature; readonly carries: readonly Param[]; readonly values: ReadonlyMap<string, Term> };

/**
 * The loops a refused goal is stuck on. A loop whose body has defs of its own is passed to them as `f.for_x(rest)`, `f.forIndex_x(rest, 1n+i)` or `f.times_x(rest, 1n+x)`,
 * short of what it carries: those values are the arguments beside it, under the same parameter names.
 */
async function* stuckLoops({ expected, observed }: Refusal, { roles, printedType }: Reading): AsyncGenerator<StuckLoop> {
  const signatureOf = async (fn: string): Promise<Signature | undefined> => readSignature((await printedType(fn)) ?? "");
  const named = async ({ fn, args }: Call): Promise<(readonly [string, Term])[]> =>
    (await signatureOf(fn))?.params.flatMap((p, i) => {
      const arg = args[i];
      return arg ? [[p.name, arg] as const] : [];
    }) ?? [];
  const terms = [expected, observed].flatMap((side) => [...termsIn(readTerm(side) ?? { t: "lit", text: side })]);
  for (const at of terms) {
    if (at.t !== "call") continue;
    for (const loop of [at, ...at.args]) {
      if (loop.t !== "call") continue;
      const rounds = LOOPS.get(roles.get(loop.fn));
      const signature = rounds === undefined ? undefined : await signatureOf(loop.fn);
      if (!signature) continue;
      const beside = loop !== at && loop.args.length < signature.params.length ? await named(at) : [];
      yield { at: loop, fn: loop.fn, signature, carries: signature.params.slice(rounds), values: new Map([...beside, ...(await named(loop))]) };
    }
  }
}

/**
 * "The loop from `c` gives `c`", where the loop's parameters in `kept` have the values they have there, for every value of its other
 * parameters and of the variables in the kept values.
 */
function givesBack(refused: Refusal, { fn, signature }: StuckLoop, c: Term, kept: ReadonlyMap<string, Term>): Helper | undefined {
  const names = new Set([...kept.values()].flatMap((x) => [...namesIn(x)]));
  const free = typedIn(refused, names);
  const others: Param[] = [];
  const args = signature.params.map((p): Expr => {
    const known = kept.get(p.name);
    if (known) return { t: "lit", text: showTerm(known) };
    const name = freshName(p.name, names);
    names.add(name);
    others.push({ name, type: p.type });
    return { t: "var", name };
  });
  const [left] = others;
  return left && { law: { doc: [], params: [...others, ...free], given: [], lhs: { t: "call", fn, args }, rhs: { t: "lit", text: showTerm(c) }, type: signature.ret }, splits: { on: left.name } };
}

/**
 * The helper laws about loops for a refused goal: for each loop it is stuck on that carries a constructor value or literal `c` of the
 * type the loop returns, "the loop from `c` gives `c`", for every value of the loop's other parameters and of the variables in `c`.
 */
export async function* loopHelpers(refused: Refusal, reading: Reading): AsyncGenerator<Helper> {
  for await (const loop of stuckLoops(refused, reading)) {
    for (const { name, type } of loop.carries) {
      const c = loop.values.get(name);
      if (!c || c.t === "var" || c.t === "call" || type !== loop.signature.ret) continue;
      const helper = givesBack(refused, loop, c, new Map([[name, c]]));
      if (helper) yield helper;
    }
  }
}

/** Whether `x` is one value: a literal, or a constructor value with no variable or call in it. */
const isConstant = (x: Term): boolean => [...termsIn(x)].every((at) => at.t !== "var" && at.t !== "call");

/**
 * The helper laws about loops that keep every constant: for each loop a refused goal is stuck on that carries two or more, "the loop
 * from `c` gives `c`" for each constant `c` of the type the loop returns, with every other constant kept too. {@link loopHelpers} keeps
 * `c` alone, which is false of a loop that reads another: adding `x` to `out` leaves `out` at 0 only where `x` is 0.
 */
export async function* constantHelpers(refused: Refusal, reading: Reading): AsyncGenerator<Helper> {
  for await (const loop of stuckLoops(refused, reading)) {
    const constants = new Map(loop.carries.flatMap(({ name }): (readonly [string, Term])[] => {
      const x = loop.values.get(name);
      return x && isConstant(x) ? [[name, x]] : [];
    }));
    if (constants.size < 2) continue;
    for (const { name, type } of loop.carries) {
      const c = constants.get(name);
      const helper = c && type === loop.signature.ret ? givesBack(refused, loop, c, constants) : undefined;
      if (helper) yield helper;
    }
  }
}

/**
 * The helper laws that say a refused goal for every value of the constants a loop in it carries, and of what it goes over, where the loop gives back another type than those, such as a record built from them once it ends:
 * `stats(notes).notes == notes.length` holds whatever the loop counted before. It says nothing true of a goal that reads one of those.
 */
export async function* carriedHelpers(stuck: Stuck, type: string, reading: Reading): AsyncGenerator<GoalHelper> {
  const sides = sidesOf(stuck);
  if (!sides) return;
  for await (const { at, signature, carries } of stuckLoops(stuck, reading)) {
    const isWhole = at.args.length === signature.params.length;
    const constants = carries.filter((p) => p.type !== signature.ret && isConstant(at.args[signature.params.indexOf(p)] ?? HOLE));
    if (!isWhole || constants.length === 0) continue;
    const names = new Set(sides.flatMap((x) => [...namesIn(x)]));
    const others = signature.params.map((p, i): { readonly param?: Param; readonly given: Term } => {
      const given = at.args[i] ?? HOLE;
      if (carries.includes(p) && !constants.includes(p)) return { given };
      const name = freshName(p.name, names);
      names.add(name);
      return { param: { name, type: p.type }, given };
    });
    const loop: Term = { ...at, args: others.map(({ param, given }) => (param ? { t: "var", name: param.name } : given)) };
    const [lhs, rhs] = sides.map((side) => replaceTerm(side, at, loop));
    const made = others.flatMap(({ param, given }) => (param ? [{ param, given }] : []));
    const [first] = made;
    if (!lhs || !rhs || !first) continue;
    const free = typedIn(stuck, new Set([lhs, rhs].flatMap((x) => [...namesIn(x)])));
    yield {
      law: { doc: [], params: [...made.map(({ param }) => param), ...free], given: [], lhs: { t: "lit", text: showTerm(lhs) }, rhs: { t: "lit", text: showTerm(rhs) }, type }, splits: { on: first.param.name }, general: true,
      args: [...made.map(({ given }) => showTerm(given)), ...free.map((p) => p.name)], from: sides[0], to: sides[1], around: HOLE, uses: NO_USES,
    };
  }
}

/**
 * The helper laws that say a refused goal for every value a loop in it may start from, in place of the constants it does, the position of its first item too, whatever type the loop gives back: `row <= widest(grid, width)` holds for every `width`, where the goal says it for 0.
 * What the loop goes over stays what it is in the goal, and is the first parameter: Bend takes a proof that calls the law on the next round only where the first argument to change is smaller.
 */
export async function* startedHelpers(stuck: Stuck, type: string, reading: Reading): AsyncGenerator<Helper> {
  const sides = sidesOf(stuck);
  if (!sides) return;
  for await (const { at, signature } of stuckLoops(stuck, reading)) {
    const [left] = at.args;
    if (at.args.length !== signature.params.length || left?.t !== "var") continue;
    const names = new Set(sides.flatMap((x) => [...namesIn(x)]));
    const starts: Param[] = [];
    const args = at.args.map((arg, i): Term => {
      const p = signature.params[i];
      if (!p || !isConstant(arg)) return arg;
      const name = freshName(p.name, names);
      names.add(name);
      starts.push({ name, type: p.type });
      return { t: "var", name };
    });
    if (starts.length === 0) continue;
    const [lhs, rhs] = [replaceTerm(sides[0], at, { ...at, args }), replaceTerm(sides[1], at, { ...at, args })];
    const free = typedIn(stuck, new Set([lhs, rhs].flatMap((x) => [...namesIn(x)])));
    const params = [...free.filter((p) => p.name === left.name), ...starts, ...free.filter((p) => p.name !== left.name)];
    yield { law: { doc: [], params, given: [], lhs: { t: "lit", text: showTerm(lhs) }, rhs: { t: "lit", text: showTerm(rhs) }, type }, splits: { but: starts.map((p) => p.name) }, general: true };
  }
}

/**
 * The helper laws that say a loop gives back at least what it starts from, for each loop a goal about a comparison is stuck on that carries one number and gives one back: `longest(rest, best) >= best` for every `best`.
 * The goal is about what the loop gives from one start, and the next round has another.
 */
export async function* raisedHelpers(stuck: Stuck, reading: Reading): AsyncGenerator<Helper> {
  const sides = sidesOf(stuck);
  const { number } = reading.ways;
  if (!sides || !comparedIn({ lhs: sides[0], rhs: sides[1], type: BOOL })) return;
  for await (const { fn, signature, carries } of stuckLoops(stuck, reading)) {
    const [left] = signature.params;
    const [start, another] = carries.filter((p) => p.type === number);
    if (signature.ret !== number || !left || !start || another) continue;
    const loop = showTerm({ t: "call", fn, args: signature.params.map((p) => ({ t: "var", name: p.name })) });
    yield { law: { doc: [], params: signature.params, given: [], lhs: { t: "lit", text: `Cmp.is_le(Nat.cmp(${start.name}, ${loop}))` }, rhs: { t: "lit", text: "True{}" }, type: BOOL }, splits: { on: left.name }, general: true };
  }
}

/**
 * The helper laws that say a condition in a refused goal always holds, and then that it never does, for each that a translated def asks of what a call of Base gives: whether `append(tags, [tag])` has `tag` in it.
 * That takes an induction of its own, on `tags`, which the goal's proof may not do.
 */
export async function* settledHelpers(stuck: Stuck, { printedType }: Pick<Reading, "printedType">): AsyncGenerator<Helper> {
  const asked = new Map((sidesOf(stuck) ?? []).flatMap((side) => termsIn(side)).flatMap((x) => (x.t === "call" && isTranslated(x) && x.args.some((arg) => arg.t === "call" && !isTranslated(arg)) ? [[showTerm(x), x] as const] : [])));
  for (const [text, x] of asked) {
    const params = typedIn(stuck, namesIn(x));
    if (params.length === 0 || (await resultOf(x, params, printedType)) !== BOOL) continue;
    for (const holds of ["True{}", "False{}"]) yield { law: { doc: [], params, given: [], lhs: { t: "lit", text }, rhs: { t: "lit", text: holds }, type: BOOL }, splits: { but: [] }, general: true };
  }
}

/** The parts of `x`, a value of Bend type `type`, that a record in it holds, each with its type; `x` itself where it is no record. */
function partsOf(x: Term, type: string, fields: Ways["fields"]): readonly { readonly x: Term; readonly type: string }[] {
  const types = x.t === "ctor" ? fields.get(x.ctor) : undefined;
  return types && types.length > 0 ? childrenOf(x).flatMap((child, i) => partsOf(child, types[i] ?? "", fields)) : [{ x, type }];
}

/**
 * The helper laws that say a refused goal for every value a loop in it carries, loose or in a record, but for the constants, which stay: what the loop has changed by the next round may be anything, and what it still has as it started stays that.
 * `canRedo(loop(rest, { past: [doc], present: apply(doc, edit), future: [] }))` is false whatever `past` and `present` are.
 * None for a loop over all of a parameter of `law`: it has gone no round, so nothing in what it carries is changed by one, and the helper law would say the law again, or something false.
 */
export async function* roundHelpers(stuck: Stuck, { params, type }: BendLaw, reading: Reading): AsyncGenerator<GoalHelper> {
  const sides = sidesOf(stuck);
  if (!sides) return;
  for await (const { at, signature, carries } of stuckLoops(stuck, reading)) {
    const [left] = at.args;
    if (at.args.length !== signature.params.length || left?.t !== "var" || params.some((p) => p.name === left.name)) continue;
    const parts = carries.flatMap((p) => partsOf(at.args[signature.params.indexOf(p)] ?? HOLE, p.type, reading.ways.fields)).filter(({ x }) => x.t !== "var" && !isConstant(x));
    if (parts.length === 0) continue;
    const names = new Set(sides.flatMap((x) => [...namesIn(x)]));
    const made = parts.map(({ x, type: of }) => {
      const name = freshName("v", names);
      names.add(name);
      return { given: x, param: { name, type: of } };
    });
    const [lhs, rhs] = sides.map((side) => made.reduce((said, { given, param }) => replaceTerm(said, given, { t: "var", name: param.name }), side));
    if (!lhs || !rhs) continue;
    const free = typedIn(stuck, new Set([lhs, rhs].flatMap((x) => [...namesIn(x)])));
    yield {
      law: { doc: [], params: [...free, ...made.map(({ param }) => param)], given: [], lhs: { t: "lit", text: showTerm(lhs) }, rhs: { t: "lit", text: showTerm(rhs) }, type }, splits: { on: left.name }, general: true,
      args: [...free.map((p) => p.name), ...made.map(({ given }) => showTerm(given))], from: sides[0], to: sides[1], around: HOLE, uses: NO_USES,
    };
  }
}

/**
 * The helper laws that say how far a loop adds to what it starts from, for a refused goal of `law` about a number read from a loop's result: `f(loop(xs, from))` is `f(from) + n` for every `from`, where the goal says it is `n` for the one the loop starts from.
 * Its induction holds where that goal's own doesn't: `loop(rest, next)` starts from another value. None for a loop that carries two values of the type it gives back: nothing says which it adds to, and which it only reads.
 */
export async function* addedHelpers(stuck: Stuck, { params, type }: BendLaw, reading: Reading): AsyncGenerator<GoalHelper> {
  const sides = sidesOf(stuck);
  if (!sides || type !== reading.ways.number) return;
  for await (const { at, signature, carries } of stuckLoops(stuck, reading)) {
    const [left] = at.args;
    const [start, another] = carries.filter((p) => p.type === signature.ret);
    if (another) continue;
    const from = start && at.args[signature.params.indexOf(start)];
    // In an arm that goes over a smaller value the loop has added some already.
    if (!from || at.args.length !== signature.params.length || left?.t !== "var" || !params.some((p) => p.name === left.name)) continue;
    const text = showTerm(at);
    const [loop, n] = holdsTerm(sides[0], text) ? sides : [sides[1], sides[0]];
    if (holdsTerm(n, text)) continue;
    const name = freshName(start.name, new Set(sides.flatMap((x) => [...namesIn(x)])));
    const carried: Term = { t: "var", name };
    const says = replaceTerm(loop, at, { ...at, args: at.args.map((arg) => (arg === from ? carried : arg)) });
    const plus: Term = { t: "call", fn: "Nat.add", args: [replaceTerm(loop, at, carried), n] };
    const free = typedIn(stuck, new Set([says, n].flatMap((x) => [...namesIn(x)])));
    yield {
      law: { doc: [], params: [...free, { name, type: start.type }], given: [], lhs: { t: "lit", text: showTerm(says) }, rhs: { t: "lit", text: showTerm(plus) }, type }, splits: { on: left.name }, general: true,
      args: [...free.map((p) => p.name), showTerm(from)], from: sides[0], to: sides[1], around: HOLE, uses: NO_USES,
      ...(loop !== sides[0] && { proofFrom: (call: string) => `Equal.sym(${type}, ${showTerm(loop)}, ${showTerm(n)}, ${call})` }),
    };
  }
}

// --- about a condition, or another call's result ---------------------------------

/** The Bend type of a condition. */
const BOOL = "Bool";

/** A call a goal is stuck on, and the Bend type of what it gives. */
type Asked = { readonly call: Call; readonly gives: string };

/**
 * The helper law about the call `c`, a condition or another, of a refused goal of Bend type `type`: the goal with a variable `b` in place of `c`, for
 * every value of that and of the goal's other variables, given that `c` equals `b`, and each fact in
 * `told`, with `b` in place of `c` there too, and each open fact whose values the goal waits on, for every value. The goal is the helper law at `c`, which equals itself.
 *
 * So each side of a split on `b` knows what `c` computes to: `a > b ? 0 : a` is at most `b` only because `a > b` is false there. A fact that waited on `c` computes there as the goal does, and may be false.
 */
function helperOn({ call: c, gives }: Asked, [expected, observed]: readonly [Term, Term], stuck: Stuck, told: readonly Known[], type: string): GoalHelper {
  const open = awaitingValues(stuck).filter((fact) => fitTogether([...told, fact])).map((fact) => ({ ...fact, says: fact.at(new Map()) }));
  const names = new Set([expected, observed, ...[...told, ...open.map(({ says }) => says)].flatMap(({ lhs, rhs }) => [lhs, rhs])].flatMap((x) => [...namesIn(x)]));
  const free = typedIn(stuck, names);
  const taken = new Set(names);
  const fresh = (base: string): string => {
    const name = freshName(base, taken);
    taken.add(name);
    return name;
  };
  const splits = fresh("b");
  const over = (side: Term): string => showTerm(replaceTerm(side, c, { t: "var", name: splits }));
  const equation = (known: Known): string => `{${over(known.lhs)} == ${over(known.rhs)} : ${known.type}}`;
  const facts = [{ name: fresh("e"), type: `{${showTerm(c)} == ${splits} : ${gives}}` }, ...told.map((known): Param => ({ name: fresh("s"), type: equation(known) })),
    ...open.map(({ over: every, says }): Param => ({ name: fresh("s"), type: `${every.map((p) => `@+${p.name}:${p.type} -> `).join("")}${equation(says)}` }))];
  return {
    law: { doc: [], params: [{ name: splits, type: gives }, ...free, ...facts], given: [], lhs: { t: "lit", text: over(expected) }, rhs: { t: "lit", text: over(observed) }, type }, splits: { on: splits },
    args: [showTerm(c), ...free.map((p) => p.name), COMPUTE.text, ...told.map((known) => known.name), ...open.map(({ over: every, says }) => `${every.map((p) => `${p.name} => `).join("")}${says.name}`)], from: expected, to: observed, around: HOLE, uses: usesOf([...told, ...open]),
  };
}

/** The two sides of a refused goal; undefined when one is text {@link readTerm} doesn't cover. */
function sidesOf({ expected, observed }: Refusal): readonly [Term, Term] | undefined {
  const [lhs, rhs] = [readTerm(expected), readTerm(observed)];
  return lhs && rhs && [lhs, rhs];
}

/** What the `if` or `pick` that `x` is asks for, a Bool it takes first; undefined for any other term. */
function askedBy(x: Term, roles: Roles): Term | undefined {
  const role = x.t === "call" ? roles.get(x.fn) : undefined;
  return x.t === "call" && (role === "if" || role === "pick") ? x.args[0] : undefined;
}

/** Every condition an `if` or a `pick` in `x` asks for, as text. */
const conditionsIn = (x: Term, roles: Roles): readonly string[] => termsIn(x).flatMap((at) => askedBy(at, roles) ?? []).map(showTerm);

/**
 * The helper laws about conditions for a refused goal of Bend type `type`: one for each `if` or `pick` in it whose condition Bend can't compute, told the law's hypotheses, then what it says of smaller values where that takes none of them.
 * None for a condition that asks for another inside it which the goal asks for outside it too, as `clamp(clamp(a)) == clamp(a)` does: that one is split first, and settles both places.
 * One asked for only inside `c` needs no split where each side of `c` holds whatever `c` is made of: `count <= (a >= b ? a - b : 0)`.
 */
export function* choiceHelpers(stuck: Stuck, type: string, { roles }: Pick<Reading, "roles">): Generator<GoalHelper> {
  const sides = sidesOf(stuck);
  if (!sides) return;
  const told = together(stuck.inHand.toSorted((a, b) => a.smaller.length - b.smaller.length));
  for (const at of sides.flatMap((side) => [...termsIn(side)])) {
    const c = askedBy(at, roles);
    // A condition that is a variable is a parameter of the law or a field of one, which the law's own proofs split.
    if (c?.t !== "call") continue;
    const outside = new Set(sides.flatMap((side) => conditionsIn(replaceTerm(side, c, HOLE), roles)));
    if (!conditionsIn(c, roles).some((inside) => outside.has(inside))) yield helperOn({ call: c, gives: BOOL }, sides, stuck, told, type);
  }
}

/** The condition `x` is but for each `!` around it: a split of either is one of the other. */
const unnegated = (x: Term): Term => (x.t === "call" && x.fn === "Bool.not" ? unnegated(x.args[0] ?? x) : x);

/**
 * Every call inside `x` a goal may be split on, each after those inside it, but for a condition put together with `&&` or `||` that is the whole of what a call is given: that comes before its parts.
 * Either value of the whole lets that call compute, where a part leaves it waiting on the others.
 */
const callsInside = (x: Term): readonly Call[] =>
  childrenOf(x).flatMap((at) => {
    const inside = callsInside(at);
    if (at.t !== "call") return inside;
    if (!BOOL_DEFS.has(at.fn)) return [...inside, at];
    const whole = unnegated(at);
    return whole.t === "call" && BOOL_DEFS.has(whole.fn) && !(x.t === "call" && BOOL_DEFS.has(x.fn)) ? [whole, ...inside] : inside;
  });

/** The Bend type of what the call `at` gives, and its constructors, where a proof can split that into two cases or more; undefined for any other call. */
async function splitResult(at: Call, stuck: Stuck, { ways, printedType }: Reading): Promise<{ readonly gives: string; readonly patterns: readonly Pattern[] } | undefined> {
  const gives = await resultOf(at, typedIn(stuck, namesIn(at)), printedType);
  const patterns = gives === undefined ? undefined : ways.choices(gives);
  return gives !== undefined && patterns && patterns.length > 1 ? { gives, patterns } : undefined;
}

/**
 * The helper laws about what a refused goal of Bend type `type` is stuck on, wherever it is in the goal, in the order of {@link callsInside}: one for each call in it whose result
 * {@link splitResult} says is split, told the facts in hand. A condition is one, and so is a translated def's result that another def waits on, as `f(find_x(xs))` waits on the optional
 * that `find_x` gives. A side that is itself a condition, or
 * puts conditions together with `&&`, `||` and `!`, isn't split on those: the goal says what they are, and {@link tableHelpers} is about them.
 */
export async function* resultHelpers(stuck: Stuck, type: string, reading: Reading): AsyncGenerator<GoalHelper> {
  const sides = sidesOf(stuck);
  if (!sides) return;
  const waiting = sides.flatMap((side) => [...termsIn(side)]).flatMap((by) => (by.t === "call" ? awaited(by, reading.roles).map((on) => ({ by, on: showTerm(on) })) : []));
  const calls = new Map(sides.flatMap(atomsOf).flatMap(callsInside).map((at) => [showTerm(at), at]));
  for (const [text, call] of calls) {
    const { gives, patterns } = (await splitResult(call, stuck, reading)) ?? {};
    if (gives === undefined || patterns === undefined) continue;
    if (gives === BOOL || (isTranslated(call) && waiting.some(({ by, on }) => on === text && getsFurther(by, patterns)))) yield helperOn({ call, gives }, sides, stuck, together(stuck.inHand), type);
  }
}

// --- about a def, for every value of a call it is given -------------------------

/** Every call in `sides` that a translated def is given as an argument, by its text, the outermost first. */
const givenCalls = (sides: readonly Term[]): ReadonlyMap<string, Call> =>
  new Map(sides.flatMap((side) => [...termsIn(side)]).flatMap((at) => (at.t === "call" && isTranslated(at) ? at.args : [])).flatMap((x) => (x.t === "call" ? [[showTerm(x), x] as const] : [])));

/** The names in both sides of `goal`. */
const namesOf = ({ lhs, rhs }: Goal): ReadonlySet<string> => new Set([lhs, rhs].flatMap((x) => [...namesIn(x)]));

/** Whether `c` is in `x`. */
const holdsTerm = (x: Term, c: string): boolean => [...termsIn(x)].some((at) => showTerm(at) === c);

/** A goal to say for every value of a call in it, and how that settles the one Bend refused. */
type Restated = { readonly goal: Goal; readonly settles: Pick<GoalHelper, "from" | "to" | "around" | "uses" | "first" | "proofFrom" | "early"> };

/**
 * `goal` as it is, then as each fact of `facts` makes it: rewritten with an equality, read either way, or, for a comparison, with the smaller of two numbers in place of the larger, which says more.
 * One where a fact is put in place of a constant such as `True{}` says the least, and is last.
 */
function* restated(goal: Goal, facts: readonly Known[]): Generator<Restated> {
  const { lhs, rhs, type } = goal;
  const rewritten = (first: Known): Restated => {
    const [from, to] = [replaceTerm(lhs, first.lhs, first.rhs), replaceTerm(rhs, first.lhs, first.rhs)];
    return { goal: { lhs: from, rhs: to, type }, settles: { from, to, around: HOLE, uses: NO_USES, first, ...(!isConstant(first.lhs) && { early: true }) } };
  };
  const equalities = facts.flatMap((known) => [known, flipped(known)]);
  yield { goal, settles: { from: lhs, to: rhs, around: HOLE, uses: NO_USES } };
  yield* equalities.filter((known) => !isConstant(known.lhs)).map(rewritten);
  for (const { says, gives, proofFrom, spelling, ...uses } of tighterThan(goal, facts)) {
    const spelled = spelling ? replaceTerm(lhs, spelling.lhs, spelling.rhs) : lhs;
    yield { goal: { lhs: says, rhs: TRUE, type }, settles: { from: gives, to: TRUE, around: replaceTerm(spelled, gives, HOLE), uses: usesOf([uses]), proofFrom, early: true, ...(spelling && { first: spelling }) } };
  }
  yield* equalities.filter((known) => isConstant(known.lhs)).map(rewritten);
}

/** What a proof of `law` knows of its smaller values, or a helper law about a condition is told: the facts that link the two sides of a goal. */
const linksIn = ({ inHand }: Stuck, law: BendLaw): readonly Known[] => (isAboutCondition(law) ? inHand : inHand.filter((known) => known.smaller.length > 0));

/**
 * The helper laws that say a refused goal of `law` for every value of a call `c` in it: for each call that a translated def is given, the goal with a variable
 * in place of `c`, for every value of that and of the goal's other variables. `insert(x, sort(rest)).length` is `1 + sort(rest).length` for any list in place of `sort(rest)`.
 *
 * That says something only where `c` is on both sides, those of the comparison where the goal is one: as the goal of an arm with a fact in hand is, else as {@link restated} with one. A goal
 * with no variable of `c` outside it, there or in a fact in hand, says nothing of what `c` is made of either, so it is stated too: `loop(sort(xs), from) >= from`.
 */
export async function* generalHelpers(stuck: Stuck, law: BendLaw, { printedType }: Pick<Reading, "printedType">): AsyncGenerator<GoalHelper> {
  const sides = sidesOf(stuck);
  if (!sides) return;
  const links = linksIn(stuck, law);
  const whole: Goal = { lhs: sides[0], rhs: sides[1], type: law.type };
  const ways = [...restated(whole, links)];
  for (const [text, c] of givenCalls(sides)) {
    const gives = await resultOf(c, typedIn(stuck, namesIn(c)), printedType);
    if (gives === undefined) continue;
    const isLinked = ({ goal }: Restated): boolean => (comparedIn(goal) ?? [goal.lhs, goal.rhs]).every((side) => holdsTerm(side, text));
    const isApart = ({ goal }: Restated): boolean => {
      const outside = [replaceTerm(goal.lhs, c, HOLE), replaceTerm(goal.rhs, c, HOLE), ...stuck.inHand.flatMap(({ lhs, rhs }) => [lhs, rhs])].map(namesIn);
      return typedIn(stuck, namesIn(c)).every(({ name }) => outside.every((names) => !names.has(name)));
    };
    const linked = links.length > 0 ? ways.find(isLinked) : undefined;
    const apart = linked?.settles.early ? undefined : ways.slice(0, 1).find(isApart);
    const way = apart ?? linked;
    if (!way) continue;
    const { goal } = way;
    const settles = apart ? { ...apart.settles, early: true as const } : way.settles;
    const on = freshName("v", namesOf(goal));
    const over = (side: Term): Term => replaceTerm(side, c, { t: "var", name: on });
    const said: Goal = { ...goal, lhs: over(goal.lhs), rhs: over(goal.rhs) };
    const free = typedIn(stuck, namesOf(said));
    const written = (side: Term): Expr => ({ t: "lit", text: showTerm(side) });
    yield { law: { doc: [], params: [{ name: on, type: gives }, ...free], given: [], lhs: written(said.lhs), rhs: written(said.rhs), type: law.type }, splits: { on }, general: true, args: [text, ...free.map((p) => p.name)], ...settles };
  }
}

/** Whether `a` and `b` are the same constructor, so that they are equal where what is inside them is. */
const sameShell = (a: Term, b: Term): boolean =>
  (a.t === "ctor" && b.t === "ctor" && a.ctor === b.ctor) || (a.t === "cons" && b.t === "cons") || (a.t === "succ" && b.t === "succ" && a.n === b.n);

/** Each place the two sides of a goal of Bend type `type` differ, inside the constructors they share, such as one field of a record, and the type there. */
async function placesApart([lhs, rhs]: readonly [Term, Term], type: string, stuck: Stuck, printedType: PrintedType): Promise<readonly Goal[]> {
  const places: Goal[] = [];
  for (const [a, b] of differencesBetween(lhs, rhs, (x, y) => (sameShell(x, y) ? undefined : ([x, y] as const))) ?? []) {
    if (a === lhs) return [{ lhs, rhs, type }];
    const types: string[] = [];
    for (const x of [a, b]) if (x.t === "call") types.push(...[(await resultOf(x, typedIn(stuck, namesIn(x)), printedType)) ?? []].flat());
    const [gives] = types;
    if (gives !== undefined) places.push({ lhs: a, rhs: b, type: gives });
  }
  return places;
}

/**
 * The helper laws that say a refused goal of `law` alone, for every value of its variables: at each place its sides differ, one for each variable there that a def goes over all of, such as a list, proven by induction on that, and told the facts in hand
 * that say nothing of it. A proof can't do that induction itself on a field of a record, as `note.tags`, once it has split that, nor can a helper law about a condition: what it is told is about the whole list, so it says nothing of the rest of it.
 */
export async function* aloneHelpers(stuck: Stuck, law: BendLaw, { roles, ways, printedType }: Reading): AsyncGenerator<GoalHelper> {
  const sides = sidesOf(stuck);
  if (!sides) return;
  const over = [...goneOver(stuck, ways, roles)].filter((name) => isAboutCondition(law) || stuck.fields.includes(name));
  if (over.length === 0) return;
  for (const { lhs, rhs, type } of await placesApart(sides, law.type, stuck, printedType)) {
    const names = new Set([lhs, rhs].flatMap((x) => [...namesIn(x)]));
    for (const on of over.filter((name) => names.has(name))) {
      const told = together(stuck.inHand.filter((known) => ![known.lhs, known.rhs].some((x) => namesIn(x).has(on))));
      const free = typedIn(stuck, new Set([...names, ...told.flatMap((known) => [known.lhs, known.rhs].flatMap((x) => [...namesIn(x)]))]));
      const taken = new Set(free.map((p) => p.name));
      const facts = told.map((known): Param => {
        const name = freshName("s", taken);
        taken.add(name);
        return { name, type: `{${showTerm(known.lhs)} == ${showTerm(known.rhs)} : ${known.type}}` };
      });
      yield {
        law: { doc: [], params: [...free, ...facts], given: [], lhs: { t: "lit", text: showTerm(lhs) }, rhs: { t: "lit", text: showTerm(rhs) }, type }, splits: { on }, general: true,
        args: [...free.map((p) => p.name), ...told.map((known) => known.name)], from: lhs, to: rhs, around: replaceTerm(sides[0], lhs, HOLE), uses: usesOf(told),
      };
    }
  }
}

// --- about `&&`, `||` and `!` --------------------------------------------------

/** The variables a truth table has, one for each term that isn't `&&`, `||`, `!`, `True{}` or `False{}`. A goal with more has none. */
const TABLE_VARIABLES = ["p", "q", "r", "s"] as const;

/** Whether `x` is `&&`, `||` or `!` of other terms, `True{}` or `False{}`. */
const isBoolean = (x: Term): boolean => (x.t === "call" ? BOOL_DEFS.has(x.fn) : x.t === "ctor" && (x.ctor === "True" || x.ctor === "False"));

/** The terms Bend can't compute that `x` puts together with `&&`, `||` and `!`. */
const atomsOf = (x: Term): readonly Term[] => (isBoolean(x) ? childrenOf(x).flatMap(atomsOf) : [x]);

/** `x` with each of its atoms replaced by the variable `variables` has for its text. */
const overVariables = (x: Term, variables: ReadonlyMap<string, string>): Expr =>
  x.t === "call" && isBoolean(x) ? { ...x, args: x.args.map((arg) => overVariables(arg, variables)) } : { t: "lit", text: variables.get(showTerm(x)) ?? showTerm(x) };

/** What `x` computes to where the atoms in `holding`, by their text, are true and every other is false. */
function computes(x: Term, holding: ReadonlySet<string>): boolean {
  if (x.t === "ctor" && isBoolean(x)) return x.ctor === "True";
  const compute = x.t === "call" ? BOOL_DEFS.get(x.fn) : undefined;
  if (!compute) return holding.has(showTerm(x));
  const [first = false, second = false] = childrenOf(x).map((arg) => computes(arg, holding));
  return compute(first, second);
}

/** The helper law that `from` equals `to`, whatever their atoms are; undefined when a row of their truth table differs, or they have too many atoms for one. */
function tableOf(from: Term, to: Term): Omit<GoalHelper, "around"> | undefined {
  const atoms = [...new Set([...atomsOf(from), ...atomsOf(to)].map(showTerm))];
  if (atoms.length > TABLE_VARIABLES.length) return undefined;
  const rows = Array.from({ length: 2 ** atoms.length }, (_, row) => new Set(atoms.filter((_atom, i) => (row >> i) % 2 === 1)));
  if (!rows.every((holding) => computes(from, holding) === computes(to, holding))) return undefined;
  const names = TABLE_VARIABLES.slice(0, atoms.length);
  const variables = new Map(names.map((name, i) => [atoms[i] ?? name, name]));
  const [lhs, rhs] = [overVariables(from, variables), overVariables(to, variables)];
  return { law: { doc: [], params: names.map((name) => ({ name, type: "Bool" })), given: [], lhs, rhs, type: "Bool" }, splits: "every", args: atoms, from, to, uses: NO_USES };
}

/** The truth table for a place where the two sides differ and one is put together with `&&`, `||` and `!`; undefined when there is none. */
const tableAt = (a: Term, b: Term): Omit<GoalHelper, "around"> | undefined => (isBoolean(a) || isBoolean(b) ? tableOf(a, b) : undefined);

/**
 * The helper laws about `&&`, `||` and `!` for a refused goal whose sides differ only in how they put the same terms together with
 * them: for each place they differ, that the two are equal whatever those terms are. None when a place differs in any other way.
 */
export function tableHelpers(refused: Refusal): readonly GoalHelper[] {
  const sides = sidesOf(refused);
  if (!sides) return [];
  const [lhs, rhs] = sides;
  return (differencesBetween(lhs, rhs, tableAt) ?? []).map((table) => ({ ...table, around: replaceTerm(lhs, table.from, HOLE) }));
}

/**
 * Every helper law that a refused goal of `law` may have been stated for, each once: a found one rewrites the goal where it is among them.
 */
export async function helpersAbout(stuck: Stuck, law: BendLaw, reading: Reading): Promise<Iterable<GoalHelper>> {
  const { type } = law;
  const kinds = [
    carriedHelpers(stuck, type, reading), addedHelpers(stuck, law, reading), roundHelpers(stuck, law, reading), choiceHelpers(stuck, type, reading), tableHelpers(stuck),
    resultHelpers(stuck, type, reading), generalHelpers(stuck, law, reading), aloneHelpers(stuck, law, reading),
  ];
  const about: GoalHelper[] = [];
  for (const kind of kinds) for await (const helper of kind) about.push(helper);
  return new Map(about.map((helper) => [`${claimOf(helper.law)}(${helper.args.join(", ")})`, helper])).values();
}
