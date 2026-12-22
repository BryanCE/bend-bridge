/**
 * Endings and rewrites: how one arm of a proof may end, and the steps that rewrite its goal first.
 *
 * @module
 */
import type { BendOutcome, Refusal } from "../bend-failure.ts";
import { printedLemma, readTerm, replaceTerm, rewriteWith, showTerm, substitute, type Goal, type Lemma, type Side, type Term } from "../bend-read.ts";
import { hypothesesOf, printExpr, type BendLaw } from "../bend-term.ts";
import { onSmaller, toldTo, type Arm, type Ending, type Step } from "./candidate.ts";
import type { Context, Fact } from "./context.ts";
import { choiceHelpers, claimOf, tableHelpers, type GoalHelper } from "./helper-laws.ts";
import { nextSorting } from "./sums.ts";

/**
 * The ways to rewrite the goal of an arm whose `{==}` Bend refused, first the one to prefer; none when there is nothing to try. Each is
 * one step, or several made at once. `spent` has the hypotheses the arm's steps used: Bend lets a proof use one once.
 */
export type Rewrites = (refused: Refusal, spent: ReadonlySet<string>) => Iterable<readonly Step[]>;

/** The most rewrites in one arm. Steps made at once, to reach a hypothesis or to sort a sum, count as one. */
const MAX_REWRITES = 3;

/** The most lemmas that bring a goal into a hypothesis's form. Two take any comparison of numbers to any other that says the same: `a <= b` to `!(a > b)` to `!(b < a)`. */
const MAX_BRIDGE = 2;

/** How Bend prints a hypothesis that is false: no value makes it hold, so the arm can't happen. */
const CLASH = /^\{(True|False)\{\} == (?!\1)(?:True|False)\{\} : Bool\}$/;

/** The two sides of a refused goal, as one text. */
const goalOf = ({ expected, observed }: Refusal): string => `${expected} == ${observed}`;

/**
 * What a law about a loop is called with to prove an arm's goal, where the goal is that loop on a smaller value: that value, and the next round's
 * value of each parameter the loop takes, such as `1n+i` for a counted loop's index. Undefined for any other law or goal,
 * and where the next round changes nothing: Bend refused that call already.
 */
function nextRound(law: BendLaw, arm: Arm, { expected }: Refusal): { readonly value: string; readonly given: ReadonlyMap<string, Term> } | undefined {
  const { smaller } = arm;
  const loop = readTerm(printExpr(law.lhs));
  const goal = printedLemma(law.name, expected)?.lhs;
  if (loop?.t !== "call" || goal?.t !== "call" || goal.fn !== loop.fn) return undefined;
  const params = new Set(law.params.map((p) => p.name));
  const given = new Map(loop.args.flatMap((x, i): (readonly [string, Term])[] => {
    const next = goal.args[i];
    return x.t === "var" && params.has(x.name) && next ? [[x.name, next]] : [];
  }));
  const left = given.get(smaller?.param ?? "");
  const [first] = smaller?.values ?? [];
  if (first === undefined || left?.t !== "var" || !smaller?.values.includes(left.name)) return undefined;
  const calledWith = (value: string, others: ReadonlyMap<string, Term>): string => printExpr(onSmaller(law, arm, value, others));
  return calledWith(left.name, given) === calledWith(first, new Map()) ? undefined : { value: left.name, given };
}

/**
 * The steps that rewrite the goal of an arm of `law` with the law on each of its smaller values, one after another; none where the goal
 * has nothing they rewrite. `refused` is Bend's refusal of the law on the first of them as the whole proof: it has the goal, and
 * what the law says there, both as Bend prints them. A law with conditions is used once: Bend lets a proof use a hypothesis once.
 */
function inductionSteps(law: BendLaw, arm: Arm, { expected, observed }: Refusal): readonly Step[] {
  const [first, ...others] = arm.smaller?.values ?? [];
  const claim = printedLemma(law.name, expected);
  const told = printedLemma(law.name, observed);
  if (first === undefined || !claim || !told) return [];
  let goal: Goal = { lhs: claim.lhs, rhs: claim.rhs, type: law.type };
  const steps: Step[] = [];
  for (const value of [first, ...others]) {
    const at = new Map<string, Term>([[first, { t: "var", name: value }]]);
    const call = printExpr(onSmaller(law, arm, value, new Map()));
    const [lhs, rhs] = [substitute(told.lhs, at), substitute(told.rhs, at)];
    // A side that is a variable is in most goals, so the law is used from its other side: `tree == mirror(mirror(tree))` right to left.
    const known: Lemma = lhs.t === "var" ? { ...told, name: `Equal.sym(${told.type}, ${showTerm(lhs)}, ${showTerm(rhs)}, ${call})`, lhs: rhs, rhs: lhs } : { ...told, name: call, lhs, rhs };
    const next = known.lhs.t === "var" ? undefined : assume(known, goal);
    if (!next) continue;
    steps.push({ line: next.line, smaller: value });
    ({ goal } = next);
    if (law.given.length > 0) break;
  }
  return steps;
}

/**
 * The endings to try for an arm of `law`, in order: the law on the first smaller value where there is one, with the other parameters as
 * they are, then as the loop's next round has them; computation, after rewriting the goal with the law on every smaller value it applies to;
 * then computation after more rewrites. Each `yield` hands one over, and resumes with why Bend refused it.
 *
 * Every way to rewrite a goal is tried on it before any goal gets a second one. When none closes the arm, the search goes deeper
 * from the goal the first of them left, and only from that: a branch per way would use up the law's attempts in one arm. A goal
 * refused before isn't gone back to.
 */
export function* endingsOf(law: BendLaw, arm: Arm, rewrites: Rewrites): Generator<Ending, undefined, BendOutcome> {
  let steps: readonly Step[] = [];
  const [value] = arm.smaller?.values ?? [];
  if (value !== undefined) {
    const as = yield { by: "smaller", value, given: new Map() };
    if (as.kind !== "wrong-proof") return undefined;
    const next = nextRound(law, arm, as);
    if (next && (yield { by: "smaller", ...next }).kind !== "wrong-proof") return undefined;
    steps = inductionSteps(law, arm, as);
  }
  const refused = new Set<string>();
  let goal: BendOutcome = yield { by: "computation", steps };
  // Bend refuses the rewrites themselves where the law on a smaller value isn't about the goal, as when a condition isn't known to hold there.
  if (steps.length > 0 && goal.kind !== "mismatch") {
    steps = [];
    goal = yield { by: "computation", steps };
  }
  for (let made = 0; goal.kind === "mismatch" && made < MAX_REWRITES; made++) {
    refused.add(goalOf(goal));
    // The law on a smaller value is passed every hypothesis.
    const spent = new Set(steps.flatMap((step) => ("hypothesis" in step ? [step.hypothesis] : "smaller" in step ? hypothesesOf(law.given) : [])));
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

/** The line that puts the right side of `known`, which has no parameters, at every place in `goal` its left side is, and the goal after it; undefined when it is nowhere. */
function assume({ name, lhs, rhs, type }: Lemma, goal: Goal): { readonly line: string; readonly goal: Goal } | undefined {
  const [left, right] = [goal.lhs, goal.rhs].map((side) => showTerm(replaceTerm(side, lhs, { t: "var", name: "_" })));
  if (left === showTerm(goal.lhs) && right === showTerm(goal.rhs)) return undefined;
  return {
    line: `%Equal.sym(${type}, ${showTerm(lhs)}, ${showTerm(rhs)}, ${name}) : {${left} == ${right} : ${goal.type}}`,
    goal: { ...goal, lhs: replaceTerm(goal.lhs, lhs, rhs), rhs: replaceTerm(goal.rhs, lhs, rhs) },
  };
}

/** The step that rewrites the left side of `goal` with the found helper law `name`, which `helper` states for it. */
function settleWith(name: string, { law, args, from, to, around }: GoalHelper, goal: Goal): Step {
  return { line: `%Equal.sym(${law.type}, ${showTerm(from)}, ${showTerm(to)}, ${name}(${args.join(", ")})) : {${showTerm(around)} == ${showTerm(goal.rhs)} : ${goal.type}}`, fact: name };
}

/** The steps that sort the terms of every sum the two sides of `goal` differ in, with the lemmas in `facts`; none where they differ in any other way. */
function sortingSteps(goal: Goal, facts: readonly Fact[]): readonly Step[] {
  const steps: Step[] = [];
  let sorted = goal;
  for (let next = nextSorting(sorted, facts); next; next = nextSorting(sorted, facts)) {
    const made = assume(next.known, sorted);
    if (!made) break;
    steps.push({ line: made.line, fact: next.fact });
    sorted = made.goal;
  }
  return steps;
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
        const next = assume(known, at.goal);
        if (!next) continue;
        left.delete(known);
        yield [...at.steps, { line: next.line, hypothesis: known.name }];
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
 * that applies and each side it applies to, then the steps that sort the terms of its sums, all at once. Bend prints a goal with its defs unfolded, so a fact is matched in the form Bend prints it,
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
      else for (const helper of [...choiceHelpers(refused, law.type), ...tableHelpers(refused)]) if (claimOf(helper.law) === fact.claim) yield [settleWith(fact.name, helper, goal)];
    }
    const sorting = sortingSteps(goal, facts);
    if (sorting.length > 0) yield sorting;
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
