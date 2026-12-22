/**
 * Helper laws: what the search states itself for a goal Bend refused, about the loop or the condition the goal is stuck on.
 *
 * @module
 */
import type { Refusal } from "../bend-failure.ts";
import { printedLemma, readTerm, replaceTerm, showTerm, substitute, type Term } from "../bend-read.ts";
import { printExpr, type BendLaw, type Expr, type Param } from "../bend-term.ts";
import { freshName } from "../lower-host.ts";
import { COMPUTE, isEquation } from "./candidate.ts";
import { helperDef, termsIn, type Call } from "./terms.ts";

/** A helper law without its name: what it says, and the parameter every proof of it splits. */
export type Helper = { readonly law: Omit<BendLaw, "name">; readonly splits: string };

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

/** The names of the variables in `x`. */
const variablesOf = (x: Term): Set<string> => new Set([...termsIn(x)].flatMap((at) => (at.t === "var" ? [at.name] : [])));

/** `names` as parameters, with the types they have where a goal was refused; undefined when one has none there. */
function typedIn({ context }: Refusal, names: ReadonlySet<string>): readonly Param[] | undefined {
  const types = new Map(context.map((c) => [c.name, c.type]));
  const params = [...names].flatMap((name): Param[] => {
    const type = types.get(name);
    return type === undefined ? [] : [{ name, type }];
  });
  return params.length === names.size ? params : undefined;
}

// --- about a loop --------------------------------------------------------------

/**
 * The defs a function calls to start a loop, and how many of a def's first parameters say which round it is at: the list left, or how
 * many rounds are left and the index. A proof splits the first of them. What the loop carries comes after them.
 */
const LOOPS = [{ def: helperDef("for"), rounds: 1 }, { def: helperDef("times"), rounds: 2 }] as const;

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
 * The loops a refused goal is stuck on. A loop whose body has defs of its own is passed to them as `f.for_x(rest)` or `f.times_x(rest, 1n+x)`,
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
  const names = new Set([...kept.values()].flatMap((x) => [...variablesOf(x)]));
  const free = typedIn(refused, names);
  if (!free) return undefined;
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
  return left && { law: { doc: [], params: [...others, ...free], given: [], lhs: { t: "call", fn, args }, rhs: { t: "lit", text: showTerm(c) }, type: signature.ret }, splits: left.name };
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

/** A helper law about a condition, and what to call it with to prove the goal it was stated for. */
type ChoiceHelper = Helper & { readonly args: readonly string[] };

/**
 * The helper laws about conditions for a refused goal of Bend type `type`: for each `if` or `pick` in it whose condition `c` Bend
 * can't compute, the goal with a Bool variable `b` in place of `c`, for every value of that and of the goal's other variables, given
 * that `c` equals `b`. The goal is the helper law at `c`, which equals itself.
 *
 * So each side of a split on `b` knows what `c` computes to: `a > b ? 0 : a` is at most `b` only because `a > b` is false there.
 */
export function* choiceHelpers(refused: Refusal, type: string): Generator<ChoiceHelper> {
  const [expected, observed] = [readTerm(refused.expected), readTerm(refused.observed)];
  if (!expected || !observed) return;
  const names = new Set([...variablesOf(expected), ...variablesOf(observed)]);
  for (const at of [...termsIn(expected), ...termsIn(observed)]) {
    const c = at.t === "call" && CHOICE.test(at.fn) ? at.args[0] : undefined;
    // A condition that is a variable is a parameter of the law or a field of one, which the law's own proofs split.
    if (c?.t !== "call") continue;
    const free = typedIn(refused, names);
    if (!free) return;
    const splits = freshName("b", names);
    const told = freshName("e", new Set([...names, splits]));
    const [lhs, rhs] = [expected, observed].map((side): Expr => ({ t: "lit", text: showTerm(replaceTerm(side, c, { t: "var", name: splits })) }));
    if (!lhs || !rhs) return;
    const params: Param[] = [{ name: splits, type: "Bool" }, ...free, { name: told, type: `{${showTerm(c)} == ${splits} : Bool}` }];
    yield { law: { doc: [], params, given: [], lhs, rhs, type }, splits, args: [showTerm(c), ...free.map((p) => p.name), COMPUTE.text] };
  }
}
