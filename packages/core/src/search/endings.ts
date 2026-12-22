/**
 * Endings and rewrites: how one arm of a proof may end, and the steps that rewrite its goal first.
 *
 * @module
 */
import type { BendOutcome, Refusal } from "../bend-failure.ts";
import { printedLemma, readTerm, replaceTerm, rewriteWith, showTerm, type Goal, type Lemma, type Side, type Term } from "../bend-read.ts";
import { printExpr, type BendLaw } from "../bend-term.ts";
import { toldTo, type Arm, type Ending, type Step } from "./candidate.ts";
import type { Context, Fact } from "./context.ts";
import { choiceHelpers, claimOf } from "./helper-laws.ts";

/**
 * The ways to rewrite the goal of an arm whose `{==}` Bend refused, first the one to prefer; none when there is nothing to try. Each is
 * one step, or several made at once. `spent` has the hypotheses the arm's steps used: Bend lets a proof use one once.
 */
export type Rewrites = (refused: Refusal, spent: ReadonlySet<string>) => Iterable<readonly Step[]>;

/** The most rewrites in one arm. Steps made at once to reach a hypothesis count as one. */
const MAX_REWRITES = 3;

/** The most lemmas that bring a goal into a hypothesis's form. Two take any comparison of numbers to any other that says the same: `a <= b` to `!(a > b)` to `!(b < a)`. */
const MAX_BRIDGE = 2;

/** How Bend prints a hypothesis that is false: no value makes it hold, so the arm can't happen. */
const CLASH = /^\{(True|False)\{\} == (?!\1)(?:True|False)\{\} : Bool\}$/;

/** The two sides of a refused goal, as one text. */
const goalOf = ({ expected, observed }: Refusal): string => `${expected} == ${observed}`;

/**
 * What a law about a loop is called with to prove an arm's goal, where the goal is that loop on the smaller value: the next round's
 * value of each parameter the loop takes, such as `1n+i` for a counted loop's index. Undefined for any other law or goal.
 */
function nextRound(law: BendLaw, { smaller }: Arm, { expected }: Refusal): ReadonlyMap<string, Term> | undefined {
  const loop = readTerm(printExpr(law.lhs));
  const goal = printedLemma(law.name, expected)?.lhs;
  if (loop?.t !== "call" || goal?.t !== "call" || goal.fn !== loop.fn) return undefined;
  const params = new Set(law.params.map((p) => p.name));
  const given = new Map(loop.args.flatMap((x, i): (readonly [string, Term])[] => {
    const next = goal.args[i];
    return x.t === "var" && params.has(x.name) && next ? [[x.name, next]] : [];
  }));
  const left = given.get(smaller?.param ?? "");
  return left?.t === "var" && left.name === smaller?.value ? given : undefined;
}

/**
 * The endings to try for an arm of `law`, in order: the law on the smaller value where there is one, with the other parameters as they
 * are, then as the loop's next round has them; computation; then computation after rewrites. Each `yield` hands one over, and resumes with why Bend refused it.
 *
 * Every way to rewrite a goal is tried on it before any goal gets a second one. When none closes the arm, the search goes deeper
 * from the goal the first of them left, and only from that: a branch per way would use up the law's attempts in one arm. A goal
 * refused before isn't gone back to.
 */
export function* endingsOf(law: BendLaw, arm: Arm, rewrites: Rewrites): Generator<Ending, undefined, BendOutcome> {
  if (arm.smaller) {
    const as = yield { by: "smaller", given: new Map() };
    if (as.kind !== "wrong-proof") return undefined;
    const given = nextRound(law, arm, as);
    if (given && (yield { by: "smaller", given }).kind !== "wrong-proof") return undefined;
  }
  const refused = new Set<string>();
  let steps: readonly Step[] = [];
  let goal: BendOutcome = yield { by: "computation", steps };
  for (let made = 0; goal.kind === "mismatch" && made < MAX_REWRITES; made++) {
    refused.add(goalOf(goal));
    const spent = new Set(steps.flatMap((step) => ("hypothesis" in step ? [step.hypothesis] : [])));
    let deeper: { readonly steps: readonly Step[]; readonly goal: BendOutcome } | undefined;
    for (const more of rewrites(goal, spent)) {
      const longer: readonly Step[] = [...steps, ...more];
      const left: BendOutcome = yield { by: "computation", steps: longer };
      if (left.kind === "mismatch" && !refused.has(goalOf(left))) deeper ??= { steps: longer, goal: left };
    }
    if (!deeper) return undefined;
    ({ steps, goal } = deeper);
  }
  return undefined;
}

/**
 * The step that closes an arm of `law` where one of its hypotheses is false, as `False{} == True{}` is. It rewrites the left side to
 * the right with that hypothesis, through a goal that is the law's own for the right one and `rhs == rhs` for the left: `{==}` then proves it.
 */
function refutationOf(law: BendLaw): (refused: Refusal) => Step | undefined {
  const hypotheses = new Set(toldTo(law));
  const [lhs, rhs] = [printExpr(law.lhs), printExpr(law.rhs)];
  return ({ context }) => {
    for (const { name, type } of context) {
      const left = hypotheses.has(name) ? CLASH.exec(type)?.[1] : undefined;
      if (left === undefined) continue;
      const picked = left === "False" ? `${lhs}, ${rhs}` : `${rhs}, ${lhs}`;
      return { line: `%${name} : {Bool.pick(${law.type}, _, ${picked}) == ${rhs} : ${law.type}}`, hypothesis: name };
    }
    return undefined;
  };
}

/** Facts to rewrite a goal with, first the one to prefer, and the sides of the goal to rewrite, in order. */
type Rewriting = { readonly facts: readonly Fact[]; readonly sides: readonly Side[] };

/** The step that puts the right side of hypothesis `known` at every place in `goal` its left side is; undefined when it is nowhere. */
function assume({ name, lhs, rhs, type }: Lemma, goal: Goal): Step | undefined {
  const [left, right] = [goal.lhs, goal.rhs].map((side) => showTerm(replaceTerm(side, lhs, { t: "var", name: "_" })));
  if (left === showTerm(goal.lhs) && right === showTerm(goal.rhs)) return undefined;
  return { line: `%Equal.sym(${type}, ${showTerm(lhs)}, ${showTerm(rhs)}, ${name}) : {${left} == ${right} : ${goal.type}}`, hypothesis: name };
}

/** The step that proves `goal` whole with the found helper law `name`, called with `args`: what is left of it is its right side, twice. */
function settleWith(name: string, args: readonly string[], goal: Goal): Step {
  const [lhs, rhs] = [showTerm(goal.lhs), showTerm(goal.rhs)];
  return { line: `%Equal.sym(${goal.type}, ${lhs}, ${rhs}, ${name}(${args.join(", ")})) : {_ == ${rhs} : ${goal.type}}`, fact: name };
}

/** A goal after one rewrite, and the step that made it. */
type Rewritten = { readonly step: Step; readonly goal: Goal };

/**
 * For each of `hypotheses`, the fewest steps that end in a rewrite of `goal` with it: that one alone where the goal has the
 * hypothesis's left side, else after the rewrites in `onward` that bring the goal into its form. Bend isn't asked about the goals between.
 */
function* bridges(goal: Goal, hypotheses: readonly Lemma[], onward: (goal: Goal) => Iterable<Rewritten>): Generator<readonly Step[]> {
  const left = new Set(hypotheses);
  const textOf = ({ lhs, rhs }: Goal): string => `${showTerm(lhs)} == ${showTerm(rhs)}`;
  const seen = new Set([textOf(goal)]);
  let reached: readonly { readonly steps: readonly Step[]; readonly goal: Goal }[] = [{ steps: [], goal }];
  for (let lemmas = 0; left.size > 0 && reached.length > 0; lemmas++) {
    for (const at of reached) {
      for (const known of left) {
        const step = assume(known, at.goal);
        if (!step) continue;
        left.delete(known);
        yield [...at.steps, step];
      }
    }
    if (lemmas === MAX_BRIDGE) return;
    reached = reached.flatMap((at) => [...onward(at.goal)].flatMap(({ step, goal: next }) => {
      if (seen.has(textOf(next))) return [];
      seen.add(textOf(next));
      return [{ steps: [...at.steps, step], goal: next }];
    }));
  }
}

/**
 * The ways to rewrite a refused goal of `law`: with each of its hypotheses that says what a condition computes to, then one for each fact
 * that applies and each side it applies to. Bend prints a goal with its defs unfolded, so a fact is matched in the form Bend prints it,
 * asked for when a goal first gets to it.
 */
function rewritesWith({ typeOf }: Context, law: BendLaw, { facts, sides }: Rewriting): Rewrites {
  const told = new Set(toldTo(law));
  const withLemma = function* (lemma: Lemma, goal: Goal): Generator<Rewritten> {
    const statement = typeOf(lemma.name, law);
    const known = statement === undefined ? undefined : printedLemma(lemma.name, statement);
    if (!known) return;
    for (const side of sides) {
      const next = rewriteWith(known, goal, side);
      if (next) yield { step: { line: next.line, fact: lemma.name }, goal: next.goal };
    }
  };
  const onward = function* (goal: Goal): Generator<Rewritten> {
    for (const fact of facts) if (fact.kind === "lemma") yield* withLemma(fact.lemma, goal);
  };
  return function* (refused, spent) {
    const lhs = readTerm(refused.expected);
    const rhs = readTerm(refused.observed);
    if (!lhs || !rhs) return;
    const goal: Goal = { lhs, rhs, type: law.type };
    const hypotheses = refused.context.flatMap(({ name, type }): Lemma[] => {
      const known = told.has(name) && !spent.has(name) ? printedLemma(name, type) : undefined;
      // A condition that is a variable is split instead: each side then says more than this one value of it.
      return known?.lhs.t === "call" ? [known] : [];
    });
    yield* bridges(goal, hypotheses, onward);
    for (const fact of facts) {
      if (fact.kind === "lemma") for (const { step } of withLemma(fact.lemma, goal)) yield [step];
      else for (const { law: helper, args } of choiceHelpers(refused, law.type)) if (claimOf(helper) === fact.claim) yield [settleWith(fact.name, args, goal)];
    }
  };
}

/** The ways to rewrite a refused goal of `law`: the refutation of a hypothesis that is false there, and that alone, else those `by` gives. */
export function rewritesFor(context: Context, law: BendLaw, by: Rewriting): Rewrites {
  const refute = refutationOf(law);
  const rewrites = rewritesWith(context, law, by);
  return (refused, spent) => {
    const refutation = refute(refused);
    return refutation ? [[refutation]] : rewrites(refused, spent);
  };
}
