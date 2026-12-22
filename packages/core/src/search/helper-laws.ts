/**
 * Helper laws: what the search states itself for a goal Bend refused, about the loop or the condition the goal is stuck on, or the `&&`, `||` and `!` left in it.
 *
 * @module
 */
import type { Refusal } from "../bend-failure.ts";
import { childrenOf, printedLemma, readTerm, replaceTerm, showTerm, substitute, type Term } from "../bend-read.ts";
import { printExpr, type BendLaw, type Expr, type Param } from "../bend-term.ts";
import { freshName } from "../lower-host.ts";
import { COMPUTE, isEquation, type Smaller } from "./candidate.ts";
import { BOOL_DEFS, differencesBetween, helperDef, termsIn, type Call } from "./terms.ts";

/** A helper law without its name: what it says, and the parameter every proof of it splits, or `every` for one proven by a split on all of them. */
export type Helper = { readonly law: Omit<BendLaw, "name">; readonly splits: { readonly on: string } | "every" };

/**
 * A helper law about the goal it was stated for, and how it rewrites that goal: called with `args` it says `from` equals `to`, and
 * `around` is the goal's left side with a hole, `_`, where `from` is. `smaller` has the smaller values it is told of.
 */
export type GoalHelper = Helper & { readonly args: readonly string[]; readonly from: Term; readonly to: Term; readonly around: Term; readonly smaller: readonly string[] };

/** A goal Bend refused, and what the law under proof says of smaller values that its arm may still use. */
export type Stuck = Refusal & { readonly inHand: readonly Smaller[] };

/** The mark for the rewritten place. */
const HOLE: Term = { t: "var", name: "_" };

/** What a helper law claims, as text, whatever its parameters are called: two with the same claim are the same helper. */
export function claimOf({ params, lhs, rhs }: Helper["law"]): string {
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
}

/** The names in `x` that stand alone: its variables, and the types it passes to a def, as in `List.append(&2, T.Card, xs, ys)`. */
const namesIn = (x: Term): Set<string> => new Set([...termsIn(x)].flatMap((at) => (at.t === "var" ? [at.name] : [])));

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
 * The defs a function calls to start a loop, and how many of a def's first parameters say which round it is at: the list left, with the
 * position of its first item where the loop names that, or how many rounds are left and the index. A proof splits the first of them. What the loop carries comes after them.
 */
const LOOPS = [{ def: helperDef("for"), rounds: 1 }, { def: helperDef("forIndex"), rounds: 2 }, { def: helperDef("times"), rounds: 2 }] as const;

/** A def's parameters and result type. */
type Signature = { readonly params: readonly Param[]; readonly ret: string };

/** One parameter of a printed type: `@events:List<&2, T.Event>`. */
const PRINTED_PARAM = /^@[+-]?(\w+):(.*)$/s;

/** A def's signature from its type as Bend prints it, `@a:A -> @f:(@_:B -> C) -> D`; undefined for any other text. */
function readSignature(type: string): Signature | undefined {
  const parts = [""];
  let depth = 0;
  for (const piece of type.split(/( -> |[()])/)) {
    depth += piece === "(" ? 1 : piece === ")" ? -1 : 0;
    if (piece === " -> " && depth === 0) parts.push("");
    else parts.push(parts.pop() + piece);
  }
  const ret = parts.pop() ?? "";
  const params = parts.flatMap((part): Param[] => {
    const [, name, of] = PRINTED_PARAM.exec(part) ?? [];
    return name !== undefined && of !== undefined ? [{ name, type: of }] : [];
  });
  return params.length === parts.length ? { params, ret } : undefined;
}

/** The type of a def as Bend prints it; undefined when Bend prints none. */
type PrintedType = (fn: string) => string | undefined;

/** A loop's def, the parameters it carries from round to round, and the value each of its parameters has where a goal is stuck on it, by parameter name. */
type StuckLoop = { readonly fn: string; readonly signature: Signature; readonly carries: readonly Param[]; readonly values: ReadonlyMap<string, Term> };

/**
 * The loops a refused goal is stuck on. A loop whose body has defs of its own is passed to them as `f.for_x(rest)`, `f.forIndex_x(rest, 1n+i)` or `f.times_x(rest, 1n+x)`,
 * short of what it carries: those values are the arguments beside it, under the same parameter names.
 */
function* stuckLoops({ expected, observed }: Refusal, printedType: PrintedType): Generator<StuckLoop> {
  const signatureOf = (fn: string): Signature | undefined => readSignature(printedType(fn) ?? "");
  const named = ({ fn, args }: Call): (readonly [string, Term])[] =>
    signatureOf(fn)?.params.flatMap((p, i) => {
      const arg = args[i];
      return arg ? [[p.name, arg] as const] : [];
    }) ?? [];
  const terms = [expected, observed].flatMap((side) => [...termsIn(readTerm(side) ?? { t: "lit", text: side })]);
  for (const at of terms) {
    if (at.t !== "call") continue;
    for (const loop of [at, ...at.args]) {
      if (loop.t !== "call") continue;
      const kind = LOOPS.find(({ def }) => def.test(loop.fn));
      const signature = kind && signatureOf(loop.fn);
      if (!signature) continue;
      const beside = loop !== at && loop.args.length < signature.params.length ? named(at) : [];
      yield { fn: loop.fn, signature, carries: signature.params.slice(kind.rounds), values: new Map([...beside, ...named(loop)]) };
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
export function* loopHelpers(refused: Refusal, printedType: PrintedType): Generator<Helper> {
  for (const loop of stuckLoops(refused, printedType)) {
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
export function* constantHelpers(refused: Refusal, printedType: PrintedType): Generator<Helper> {
  for (const loop of stuckLoops(refused, printedType)) {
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

// --- about a condition ---------------------------------------------------------

/** The def an `if` or a `pick` calls. It takes the condition first, a Bool. */
const CHOICE = helperDef("if", "pick");

/**
 * The helper law about the condition `c` of a refused goal of Bend type `type`: the goal with a Bool variable `b` in place of `c`, for
 * every value of that and of the goal's other variables, given that `c` equals `b`, and what the law says of each smaller value in
 * `inHand`. The goal is the helper law at `c`, which equals itself.
 *
 * So each side of a split on `b` knows what `c` computes to: `a > b ? 0 : a` is at most `b` only because `a > b` is false there.
 */
function helperOn(c: Term, [expected, observed]: readonly [Term, Term], { inHand, ...refused }: Stuck, type: string): GoalHelper {
  const names = new Set([expected, observed, ...inHand.flatMap(({ lhs, rhs }) => [lhs, rhs])].flatMap((x) => [...namesIn(x)]));
  const free = typedIn(refused, names);
  const taken = new Set(names);
  const fresh = (base: string): string => {
    const name = freshName(base, taken);
    taken.add(name);
    return name;
  };
  const splits = fresh("b");
  const told = [{ name: fresh("e"), type: `{${showTerm(c)} == ${splits} : Bool}` }, ...inHand.map((known): Param => ({ name: fresh("s"), type: `{${showTerm(known.lhs)} == ${showTerm(known.rhs)} : ${known.type}}` }))];
  const over = (side: Term): Expr => ({ t: "lit", text: showTerm(replaceTerm(side, c, { t: "var", name: splits })) });
  return {
    law: { doc: [], params: [{ name: splits, type: "Bool" }, ...free, ...told], given: [], lhs: over(expected), rhs: over(observed), type }, splits: { on: splits },
    args: [showTerm(c), ...free.map((p) => p.name), COMPUTE.text, ...inHand.map((known) => known.name)], from: expected, to: observed, around: HOLE, smaller: inHand.map((known) => known.value),
  };
}

/** The two sides of a refused goal; undefined when one is text {@link readTerm} doesn't cover. */
function sidesOf({ expected, observed }: Refusal): readonly [Term, Term] | undefined {
  const [lhs, rhs] = [readTerm(expected), readTerm(observed)];
  return lhs && rhs && [lhs, rhs];
}

/** The helper laws about conditions for a refused goal of Bend type `type`: one for each `if` or `pick` in it whose condition Bend can't compute, told nothing of smaller values. */
export function* choiceHelpers(refused: Refusal, type: string): Generator<GoalHelper> {
  const sides = sidesOf(refused);
  if (!sides) return;
  for (const at of sides.flatMap((side) => [...termsIn(side)])) {
    const c = at.t === "call" && CHOICE.test(at.fn) ? at.args[0] : undefined;
    // A condition that is a variable is a parameter of the law or a field of one, which the law's own proofs split.
    if (c?.t === "call") yield helperOn(c, sides, { ...refused, inHand: [] }, type);
  }
}

/** Every call inside `x`, but for `&&`, `||` and `!`, each after those inside it. */
const callsInside = (x: Term): readonly Call[] =>
  childrenOf(x).flatMap((at) => [...callsInside(at), ...(at.t === "call" && !BOOL_DEFS.has(at.fn) ? [at] : [])]);

/**
 * The helper laws about conditions wherever they are in a refused goal of Bend type `type`, the innermost first: one for each call in it
 * that `isCondition` says is a Bool Bend can't compute, told what the law says of smaller values. A side that is itself a condition, or
 * puts conditions together with `&&`, `||` and `!`, isn't split on those: the goal says what they are, and {@link tableHelpers} is about them.
 */
export function* conditionHelpers(stuck: Stuck, type: string, isCondition: (at: Call) => boolean): Generator<GoalHelper> {
  const sides = sidesOf(stuck);
  if (!sides) return;
  const calls = new Map(sides.flatMap(atomsOf).flatMap(callsInside).map((at) => [showTerm(at), at]));
  for (const c of calls.values()) if (isCondition(c)) yield helperOn(c, sides, stuck, type);
}

/** Whether a call gives a Bool, by its def's type as Bend prints it. One short of arguments is a function. */
export const givesBool = (printedType: PrintedType) => ({ fn, args }: Call): boolean => {
  const signature = readSignature(printedType(fn) ?? "");
  return signature?.ret === "Bool" && signature.params.length === args.length;
};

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
  return { law: { doc: [], params: names.map((name) => ({ name, type: "Bool" })), given: [], lhs, rhs, type: "Bool" }, splits: "every", args: atoms, from, to, smaller: [] };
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
 * Every helper law that a refused goal of Bend type `type` may have been stated for, each once: a found one rewrites the goal where it is among them.
 * A call that gives no Bool is among them too, and no helper law was ever found for one.
 */
export function helpersAbout(stuck: Stuck, type: string): Iterable<GoalHelper> {
  const about = [...choiceHelpers(stuck, type), ...tableHelpers(stuck), ...conditionHelpers(stuck, type, () => true)];
  return new Map(about.map((helper) => [`${claimOf(helper.law)}(${helper.args.join(", ")})`, helper])).values();
}
