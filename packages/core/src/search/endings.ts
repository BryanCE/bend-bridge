/**
 * Endings and rewrites: how one arm of a proof may end, and the steps that rewrite its goal first.
 *
 * @module
 */
import type { BendOutcome, Refusal } from "../bend-failure.ts";
import { fitted, HOLE, lemmasFor, printedLemma, readTerm, replaceTerm, rewriteWith, sameTerm, showTerm, substitute, type Goal, type Lemma, type Side, type Term } from "../bend-read.ts";
import { hypothesesOf, printExpr, type BendLaw, type Param } from "../bend-term.ts";
import { freshName } from "../bend-names.ts";
import { onSmaller, toldTo, valuesIn, type Arm, type Computed, type Ending, type Step } from "./candidate.ts";
import { type Context, type Fact } from "./context.ts";
import type { Known, Open } from "./facts.ts";
import { claimOf, helpersAbout, type GoalHelper } from "./helper-laws.ts";
import { fitTogether, flipped, givenTo, NO_USES, openFact, rewritten, stuckOf, takenBy, type Stuck } from "./in-hand.ts";
import { saysWhether, settlingsOf } from "./order.ts";
import { normalFact, simplifying } from "./simplify.ts";
import { hasSum, nextGathered, nextSorted, nextSorting, type Sorting } from "./sums.ts";
import { isTranslated, namesIn, termsIn, type PrintedType } from "./terms.ts";

/**
 * The ways to rewrite the goal of an arm whose `{==}` Bend refused, first the one to prefer; none when there is nothing to try. Each is
 * one step, or several made at once. `stuck` is that goal, with the facts in hand there. Each `yield` resumes with what Bend says of the arm after those steps.
 */
export type Rewrites = (stuck: Stuck) => AsyncGenerator<readonly Step[], void, BendOutcome>;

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
  const names = new Set(law.params.map((p) => p.name));
  const given = fitted(loop, goal, names, new Map()) ?? givenTo(loop, goal, names) ?? new Map<string, Term>();
  const left = given.get(smaller?.param ?? "");
  const [first] = smaller?.values ?? [];
  if (first === undefined || left?.t !== "var" || !smaller?.values.includes(left.name)) return undefined;
  const calledWith = (value: string, others: ReadonlyMap<string, Term>): string => printExpr(onSmaller(law, arm, value, others));
  return calledWith(left.name, given) === calledWith(first, new Map()) ? undefined : { value: left.name, given };
}

/** What the law says of an arm's smaller values, and of each for every value of the law's parameters that the arm doesn't match. */
type Smaller = Pick<Computed, "smaller" | "open">;

/** The variables an arm of `law` has for the parameters its smaller values aren't of: a parameter the arm doesn't match, or each variable in the value of one it does. `context` has the types of those. */
function othersIn(law: BendLaw, arm: Arm, context: Refusal["context"]): readonly Param[] {
  const values = valuesIn(arm);
  return law.params.filter((p) => p.name !== arm.smaller?.param).flatMap((p): readonly Param[] => {
    const value = values.get(p.name);
    if (!value) return [p];
    const names = namesIn(value);
    return context.filter(({ name }) => names.has(name));
  });
}

/**
 * What `law` says of each of an arm's smaller values. `refused` is Bend's refusal of the law on the first of them as the whole proof: it
 * has what the law says there, as Bend prints it.
 */
function smallerFacts(law: BendLaw, arm: Arm, { observed, context }: Refusal): Smaller {
  const values = arm.smaller?.values ?? [];
  const [first] = values;
  const told = printedLemma(law.name, observed);
  if (first === undefined || !told) return { smaller: [], open: [] };
  const known = (value: string, given: ReadonlyMap<string, Term>): Known => {
    const at = new Map<string, Term>([...given, [first, { t: "var", name: value }]]);
    const call = printExpr(onSmaller(law, arm, value, given));
    const [lhs, rhs] = [substitute(told.lhs, at), substitute(told.rhs, at)];
    // A side that is a variable is in most goals, so the law is used from its other side: `tree == mirror(mirror(tree))` right to left.
    // The law on a smaller value is passed every hypothesis.
    const uses = { hypotheses: hypothesesOf(law.given), smaller: [value], facts: [] };
    const plain: Known = { ...told, ...uses, name: call, lhs, rhs };
    return lhs.t === "var" ? flipped(plain) : plain;
  };
  const names = new Set([...context.map((c) => c.name), ...law.params.map((p) => p.name)]);
  // A law with facts to be told says nothing of other values until those facts are known there.
  const others = toldTo(law).length > 0 ? [] : othersIn(law, arm, context);
  const open = values.flatMap((value): Open[] => {
    const carried = loopIn(told, new Set(others.map((p) => p.name)));
    const over = others.filter((p) => carried.has(p.name)).map((p) => ({ from: p.name, name: freshName(p.name, names), type: p.type }));
    const fact = openFact(over, (at) => known(value, new Map(over.map((p) => [p.from, at.get(p.name) ?? { t: "var", name: p.name }]))));
    return fact ? [fact] : [];
  });
  return { smaller: values.map((value) => known(value, new Map())).filter((fact) => fact.lhs.t !== "var"), open };
}

/** Those of `names` that the first call of a translated def in what `told` says, the outermost that takes any, takes as they are: what a loop carries. */
function loopIn({ lhs, rhs }: Lemma, names: ReadonlySet<string>): ReadonlySet<string> {
  for (const x of [lhs, rhs].flatMap((side) => termsIn(side))) {
    const taken = x.t === "call" && isTranslated(x) ? takenBy(x, names) : new Set<string>();
    if (taken.size > 0) return taken;
  }
  return new Set();
}

/**
 * The steps that rewrite the goal of an arm of `law` with each of `facts`, what the law says of its smaller values, one after another; none
 * where the goal has nothing they rewrite. `refused` has the goal. A law with conditions is used once: Bend lets a proof use a hypothesis once.
 */
function inductionSteps(law: BendLaw, facts: readonly Known[], { expected }: Refusal): readonly Step[] {
  const claim = printedLemma(law.name, expected);
  if (!claim) return [];
  let goal: Goal = { lhs: claim.lhs, rhs: claim.rhs, type: law.type };
  const steps: Step[] = [];
  for (const known of facts) {
    const next = assume(known, goal);
    if (!next) continue;
    steps.push(next.step);
    ({ goal } = next);
    if (law.given.length > 0) break;
  }
  return steps;
}

/**
 * The endings to try for an arm of `law`, in order: the law on the first smaller value where there is one, with the other parameters as
 * they are, then as the loop's next round has them; computation, after rewriting the goal with the law on every smaller value it applies to;
 * then computation after more rewrites, where the pass has any. Each `yield` hands one over, and resumes with why Bend refused it.
 *
 * Every way to rewrite a goal is tried on it before any goal gets a second one. When none closes the arm, the search goes deeper
 * from the goal the first of them left, and only from that: a branch per way would use up the law's attempts in one arm. A goal
 * refused before isn't gone back to.
 */
export async function* endingsOf(law: BendLaw, arm: Arm, rewrites?: Rewrites): AsyncGenerator<Ending, undefined, BendOutcome> {
  let steps: readonly Step[] = [];
  let facts: Smaller = { smaller: [], open: [] };
  const computing = (made: readonly Step[]): Computed => ({ by: "computation", steps: made, ...facts });
  const [value] = arm.smaller?.values ?? [];
  if (value !== undefined) {
    const as = yield { by: "smaller", value, given: new Map() };
    if (as.kind !== "wrong-proof") return undefined;
    const next = nextRound(law, arm, as);
    if (next && (yield { by: "smaller", ...next }).kind !== "wrong-proof") return undefined;
    facts = smallerFacts(law, arm, as);
    steps = inductionSteps(law, facts.smaller, as);
  }
  const refused = new Set<string>();
  let goal: BendOutcome = yield computing(steps);
  // Bend refuses the rewrites themselves where the law on a smaller value isn't about the goal, as when a condition isn't known to hold there.
  if (steps.length > 0 && goal.kind !== "mismatch") {
    steps = [];
    facts = { smaller: [], open: [] };
    goal = yield computing(steps);
  }
  for (let made = 0; rewrites && goal.kind === "mismatch" && made < MAX_REWRITES; made++) {
    refused.add(goalOf(goal));
    let deeper: { readonly steps: readonly Step[]; readonly goal: BendOutcome } | undefined;
    const ways = rewrites(stuckOf(law, goal, computing(steps), arm));
    for (let way = await ways.next(goal); !way.done;) {
      const longer: readonly Step[] = [...steps, ...way.value];
      const left: BendOutcome = yield computing(longer);
      if (left.kind === "mismatch" && !refused.has(goalOf(left))) deeper ??= { steps: longer, goal: left };
      way = await ways.next(left);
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
      return { line: `%${name} : {Bool.pick(${law.type}, _, ${picked}) == ${rhs} : ${law.type}}`, hypotheses: [name], smaller: [] };
    }
    return undefined;
  };
}

/** A goal after one rewrite, and the step that made it. */
type Rewritten = { readonly step: Step; readonly goal: Goal };

/** Facts to rewrite a goal with, first the one to prefer, and the sides of the goal to rewrite, in order. */
type Rewriting = { readonly facts: readonly Fact[]; readonly sides: readonly Side[] };

/** The step that puts the right side of `known` at every place in `goal` its left side is, and the goal after it; undefined when it is nowhere. */
function assume({ name, lhs, rhs, type, facts, hypotheses, smaller }: Known, goal: Goal): Rewritten | undefined {
  const [left, right] = [replaceTerm(goal.lhs, lhs, HOLE), replaceTerm(goal.rhs, lhs, HOLE)];
  if (left === goal.lhs && right === goal.rhs) return undefined;
  return {
    step: { line: `%Equal.sym(${type}, ${showTerm(lhs)}, ${showTerm(rhs)}, ${name}) : {${showTerm(left)} == ${showTerm(right)} : ${goal.type}}`, facts, hypotheses, smaller },
    goal: { ...goal, lhs: replaceTerm(goal.lhs, lhs, rhs), rhs: replaceTerm(goal.rhs, lhs, rhs) },
  };
}

/** The steps that rewrite the left side of `goal` with the found helper law `name`, which `helper` states for it, once the goal is as it says. */
function settleWith(name: string, { law, args, from, to, around, uses, first, proofFrom }: GoalHelper, goal: Goal): readonly Step[] {
  const made = first && assume(first, goal);
  const stated = made?.goal ?? goal;
  const call = `${name}(${args.join(", ")})`;
  return [...(made ? [made.step] : []), { line: `%Equal.sym(${law.type}, ${showTerm(from)}, ${showTerm(to)}, ${proofFrom?.(call) ?? call}) : {${showTerm(around)} == ${showTerm(stated.rhs)} : ${goal.type}}`, facts: [name], ...uses }];
}

/** Steps made one after another, and the goal after them. */
type Reached = { readonly steps: readonly Step[]; readonly goal: Goal };

/** `goal` after every rewrite `next` gives of it, until it gives none. */
function sortedBy(goal: Goal, next: (goal: Goal) => Sorting | undefined): Reached {
  const steps: Step[] = [];
  let sorted = goal;
  for (let by = next(sorted); by; by = next(sorted)) {
    const made = assume(sortingFact(by), sorted);
    if (!made) break;
    steps.push(made.step);
    sorted = made.goal;
  }
  return { steps, goal: sorted };
}

/** A rewrite that sorts a sum, as a fact an arm knows. */
const sortingFact = ({ fact, known }: Sorting): Known => ({ ...known, facts: [fact], ...NO_USES });

/** `known` with the terms sorted where a side of it is a sum. */
function sortedFact(known: Known, facts: readonly Fact[]): Known {
  let sorted = known;
  for (const side of ["lhs", "rhs"] as const) {
    for (let by = nextSorted(sorted[side], facts); by; by = nextSorted(sorted[side], facts)) {
      const next = rewritten(sorted, sortingFact(by));
      if (!next) break;
      sorted = next;
    }
  }
  return sorted;
}

/** `goal` rewritten with each of `known` it has the left side of, however the terms of that are ordered and grouped there: they are brought together first. */
function assumeAll(goal: Goal, known: readonly Known[], facts: readonly Fact[]): Reached {
  let at: Reached = { steps: [], goal };
  for (const fact of known) {
    if (!fitTogether([...at.steps, fact])) continue;
    const sorted = sortedFact(fact, facts);
    const gathered = assume(fact, at.goal) ? undefined : sortedBy(at.goal, (left) => nextGathered(left, sorted.lhs, facts));
    const made = gathered ? assume(sorted, gathered.goal) : assume(fact, at.goal);
    if (made) at = { steps: [...at.steps, ...(gathered?.steps ?? []), made.step], goal: made.goal };
  }
  return at;
}

/** The goal a refusal is of, for a law of Bend type `type`; undefined when a side is text {@link readTerm} doesn't cover. */
function goalIn({ expected, observed }: Refusal, type: string): Goal | undefined {
  const [lhs, rhs] = [readTerm(expected), readTerm(observed)];
  return lhs && rhs && { lhs, rhs, type };
}

/**
 * The ways to close `goal` by its normal form: the steps that bring the sides there that `by` rewrites, with `lemmas`, its own as Bend prints them, then rewrite it with each fact of `inHand`, brought to normal form
 * by the same lemmas, and then sort its sums, all at once. Before that, where a lemma changed the goal or a fact, those that settle the comparisons it has there with such facts, as `settle` finds them. Where Bend computes further after those
 * and still refuses, as it does `[x].length`, the same again on the goal it then has. None where the normal form neither closes the goal, nor has a sum to sort or a place for a fact: each lemma alone is tried there anyway.
 */
async function* normalSteps(goal: Goal, inHand: readonly Known[], lemmas: readonly Lemma[], { facts, sides }: Rewriting, settle: (goal: Goal, inHand: readonly Known[]) => AsyncIterable<readonly Step[]>): AsyncGenerator<readonly Step[], void, BendOutcome> {
  let steps: readonly Step[] = [];
  const normalFacts = inHand.map((known) => normalFact(known, lemmas));
  const isChanged = normalFacts.some((known, i) => known !== inHand[i]);
  for (let at: Goal | undefined = goal; at;) {
    const simpler = [...simplifying(at, lemmas, sides)];
    const normal = simpler.at(-1)?.made.goal ?? at;
    const simplified = [...steps, ...simpler.map(({ lemma, made: { line } }): Step => ({ line, facts: [lemma.name], ...NO_USES }))];
    const known = normalFacts.filter((fact) => fitTogether([...steps, fact]));
    if (isChanged || simplified.length > 0) for await (const settling of settle(normal, known)) yield [...simplified, ...settling];
    const assumed = assumeAll(normal, known, facts);
    const sorting = sortedBy(assumed.goal, (left) => nextSorting(left, facts));
    const made = [...simplified.slice(steps.length), ...assumed.steps, ...sorting.steps];
    const isClosed = sorting.steps.length > 0 || sameTerm(assumed.goal.lhs, assumed.goal.rhs);
    if (made.length === 0 || (!isClosed && assumed.steps.length === 0 && !hasSum(normal))) return;
    steps = [...steps, ...made];
    const left: BendOutcome = yield steps;
    at = left.kind === "mismatch" ? goalIn(left, goal.type) : undefined;
  }
}

/** The steps that rewrite `goal` with each of `rewrites` that it still has a place for, one after another. */
function settlingSteps(goal: Goal, rewrites: readonly Known[]): readonly Step[] {
  let left = goal;
  return rewrites.flatMap((known): Step[] => {
    const made = assume(known, left);
    if (!made) return [];
    left = made.goal;
    return [made.step];
  });
}

/**
 * For each of `hypotheses`, the fewest steps that end in a rewrite of `goal` with it: that one alone where the goal has the
 * hypothesis's left side, else after the rewrites in `onward` that bring the goal into its form. Bend isn't asked about the goals between.
 * Returns the hypotheses that no such steps reach.
 */
async function* bridges(goal: Goal, hypotheses: readonly Known[], onward: (goal: Goal) => AsyncIterable<Rewritten>): AsyncGenerator<readonly Step[], readonly Known[]> {
  const left = new Set(hypotheses);
  const textOf = ({ lhs, rhs }: Goal): string => `${showTerm(lhs)} == ${showTerm(rhs)}`;
  const seen = new Set([textOf(goal)]);
  let reached: readonly Reached[] = [{ steps: [], goal }];
  for (let lemmas = 0; left.size > 0 && reached.length > 0; lemmas++) {
    for (const at of reached) {
      for (const known of left) {
        const next = assume(known, at.goal);
        if (!next) continue;
        left.delete(known);
        yield [...at.steps, next.step];
      }
    }
    if (lemmas === MAX_BRIDGE) break;
    const further: Reached[] = [];
    for (const at of reached) {
      for await (const { step, goal: next } of onward(at.goal)) {
        if (seen.has(textOf(next))) continue;
        seen.add(textOf(next));
        further.push({ steps: [...at.steps, step], goal: next });
      }
    }
    reached = further;
  }
  return [...left];
}

/** Facts with each lemma as Bend prints it, in order, less those Bend prints as no lemma, and the lemmas alone. */
type Printed = { readonly facts: readonly Fact[]; readonly lemmas: readonly Lemma[] };

/** `facts` as Bend prints them. */
async function printedFacts(facts: readonly Fact[], printedType: PrintedType): Promise<Printed> {
  const printed: Fact[] = [];
  for (const fact of facts) {
    const lemma = fact.kind === "lemma" ? printedLemma(fact.lemma.name, (await printedType(fact.lemma.name)) ?? "") : undefined;
    if (lemma) printed.push({ kind: "lemma", lemma });
    else if (fact.kind !== "lemma") printed.push(fact);
  }
  return { facts: printed, lemmas: printed.flatMap((fact) => (fact.kind === "lemma" ? [fact.lemma] : [])) };
}

/**
 * The ways to rewrite a refused goal of `law`: with each of its hypotheses that says what a condition computes to, then with what every comparison of two Nats in it that a fact in hand or a lemma settles computes to, all at once, then one for each fact
 * that applies and each side it applies to, then the steps to its normal form, which use the facts in hand in theirs and sort the terms of its sums too, all at once. Bend prints a goal with its defs unfolded, so a fact is matched in the form Bend prints it,
 * asked for when a goal first gets to it.
 */
function rewritesWith(context: Context, law: BendLaw, { facts, sides }: Rewriting): Rewrites {
  const { printedType } = context;
  const lemmas = facts.flatMap((fact) => (fact.kind === "implication" ? [fact.name] : fact.kind === "lemma" && saysWhether(fact.lemma) ? [fact.lemma.name] : []));
  /** Asked for once, when a goal first gets to them. */
  let asPrinted: Promise<Printed> | undefined;
  const withLemma = (lemma: Lemma, goal: Goal): readonly Rewritten[] =>
    sides.flatMap((side) => {
      const next = rewriteWith(lemma, goal, side);
      return next ? [{ step: { get line() { return next.line; }, facts: [lemma.name], ...NO_USES }, goal: next.goal }] : [];
    });
  const onward = async function* (goal: Goal): AsyncGenerator<Rewritten> {
    const { lemmas: known } = await (asPrinted ??= printedFacts(facts, printedType));
    for (const lemma of lemmasFor(known, goal, sides)) yield* withLemma(lemma, goal);
  };
  const settle = async function* (goal: Goal, inHand: readonly Known[], unreached: readonly Known[]): AsyncGenerator<readonly Step[]> {
    for await (const settling of settlingsOf(goal, { inHand, unreached, lemmas }, printedType)) yield settlingSteps(goal, settling);
  };
  return async function* (stuck) {
    const goal = goalIn(stuck, law.type);
    if (!goal) return;
    const unreached = yield* bridges(goal, stuck.inHand.filter((known) => known.smaller.length === 0), onward);
    yield* settle(goal, stuck.inHand, unreached);
    let helpers: readonly { readonly helper: GoalHelper; readonly claim: string }[] | undefined;
    const printed = await (asPrinted ??= printedFacts(facts, printedType));
    const fitting = new Set(lemmasFor(printed.lemmas, goal, sides));
    for (const fact of printed.facts) {
      if (fact.kind === "lemma") {
        if (fitting.has(fact.lemma)) for (const { step } of withLemma(fact.lemma, goal)) yield [step];
      } else if (fact.kind === "stated") {
        helpers ??= [...(await helpersAbout(stuck, law, context))].map((helper) => ({ helper, claim: claimOf(helper.law) }));
        for (const { helper, claim } of helpers) if (claim === fact.claim) yield settleWith(fact.name, helper, goal);
      }
    }
    yield* normalSteps(goal, stuck.inHand, printed.lemmas, { facts, sides }, (at, inHand) => settle(at, inHand, inHand));
  };
}

/** The ways to rewrite a refused goal of `law`: the refutation of a hypothesis that is false there, and that alone, else those `by` gives. */
export function rewritesFor(context: Context, law: BendLaw, by: Rewriting): Rewrites {
  const refute = refutationOf(law);
  const rewrites = rewritesWith(context, law, by);
  return async function* (stuck) {
    const refutation = refute(stuck);
    if (refutation) yield [refutation];
    else yield* rewrites(stuck);
  };
}
