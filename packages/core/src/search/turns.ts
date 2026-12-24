/**
 * Turns: one go at a law not found yet, and one at the helper laws for it.
 *
 * @module
 */
import type { BendLaw } from "../bend-term.ts";
import type { FoundProof, Refutation } from "../proof.ts";
import { armKey, nothingLearned, proofOf, type Answer, type Budget, type Learned, type Pass } from "./attempts.ts";
import { isAboutCondition, provenName } from "./candidate.ts";
import type { Context } from "./context.ts";
import { rewritesFor } from "./endings.ts";
import { addedHelpers, aloneHelpers, carriedHelpers, choiceHelpers, claimOf, constantHelpers, generalHelpers, loopHelpers, raisedHelpers, resultHelpers, roundHelpers, settledHelpers, startedHelpers, tableHelpers, type GoalHelper, type Helper, type Reading } from "./helper-laws.ts";
import type { Stuck } from "./in-hand.ts";
import { ofString, shapesOf, splitsBy, type Shape, type Ways } from "./shapes.ts";

/** The most helper laws tried for one law, and twice as many in its last round. */
const MAX_HELPERS = 3;

/**
 * A law not found yet: the shapes its proof may have, what is known of its arms, how many found laws its last
 * turn could rewrite with (undefined before its first), how many tries it has left, how many helper laws were tried for it, whether that is for its last round, and what each of those not found says. `helps` is as in {@link FoundProof}.
 */
export type Unproven = { readonly law: BendLaw; readonly helps?: BendLaw; readonly shapes: readonly Shape[]; readonly learned: Learned; readonly budget: Budget; facts: number | undefined; helpers: number; isLast: boolean; readonly claims: string[] };

/** `law` before its first turn, to be proven in one of `shapes`. */
export const unproven = ({ limit }: Context, law: BendLaw, shapes: readonly Shape[], isLast = false): Unproven => ({ law, shapes, learned: nothingLearned(), budget: { left: limit }, facts: undefined, helpers: 0, isLast, claims: [] });

/** Bend's last refusal of a proof of a law; undefined before its first. */
const lastRefusal = ({ learned }: Unproven): Answer | undefined => [...learned.refused.values()].at(-1);

/** What Bend prints for the last proof it refused of a law still open. */
export async function lastOutput({ goals }: Context, open: Unproven): Promise<string> {
  const last = lastRefusal(open);
  if (!last || last.output !== undefined) return last?.output ?? "";
  const { answer } = await goals(open.law, last.body);
  return answer.kind === "refused" ? answer.output : "";
}

/** Give `open` a turn, one that splits further when `deeper`: whether a proof was found, or the case that makes the law false. */
export async function prove(context: Context, open: Unproven, deeper = false): Promise<boolean | Refutation> {
  const { facts, keep, known, limit, ways } = context;
  const { law, helps, budget } = open;
  if (!deeper && open.facts === facts.length) return false;
  const withFound = rewritesFor(context, law, { facts: [...facts, ...known], sides: ["lhs", "rhs"] });
  const first: readonly Pass[] = open.facts === undefined ? [{ rewrites: rewritesFor(context, law, { facts: [], sides: [] }) }, { rewrites: rewritesFor(context, law, { facts: known, sides: ["lhs"] }) }] : [];
  const passes: readonly Pass[] = deeper ? [{ rewrites: withFound, choices: ways.choices }] : [...first, { rewrites: withFound }];
  if (!deeper) {
    open.facts = facts.length;
    budget.left = limit;
  }
  const made = await proofOf(context, law, open.shapes, passes, open.learned, budget);
  if (!made || "when" in made) return made ?? false;
  keep({ law, body: made.body.lines, how: made.how, ...(helps && { helps }) });
  return true;
}

/** The first `<law>.helper<n>` that no law has, found or given. */
function helperName(law: BendLaw, { given, found }: Context): string {
  const taken = new Set([...given, ...found.map((p) => p.law.name)]);
  let n = 1;
  while (taken.has(`${law.name}.helper${n}`)) n++;
  return `${law.name}.helper${n}`;
}

/**
 * The goals of `open` Bend refused, those of the simplest shape first. A simpler shape splits fewer parameters, so its goals say more: a helper law from an induction arm would be about zero alone.
 * An arm of the same shape that was closed needs no helper law, so none of its goals are here.
 */
function refusedGoals({ learned: { refused, closed } }: Unproven): readonly Stuck[] {
  return [...refused.values()].filter(({ shape, at }) => !closed.has(armKey(shape, at))).toSorted((a, b) => a.shape - b.shape).flatMap(({ stuck }) => stuck ?? []);
}

/** The helper laws for the goals `open` is stuck on, first the one to try. */
export async function* helpersFor(context: Context, open: Unproven): AsyncGenerator<Helper> {
  const { law } = open;
  const last = lastRefusal(open)?.outcome;
  const goals = refusedGoals(open);
  if (last?.kind === "mismatch") yield* loopHelpers(last, context);
  for (const goal of goals) yield* carriedHelpers(goal, law.type, context);
  for (const goal of goals) yield* addedHelpers(goal, law, context);
  for (const goal of goals) yield* roundHelpers(goal, law, context);
  for (const goal of goals) yield* choiceHelpers(goal, law.type, context);
}

/** {@link generalHelpers} for each of `goals`, refused goals of `law`, in order. */
async function generalFor(goals: readonly Stuck[], law: BendLaw, reading: Reading): Promise<readonly GoalHelper[]> {
  const general: GoalHelper[] = [];
  for (const goal of goals) for await (const helper of generalHelpers(goal, law, reading)) general.push(helper);
  return general;
}

/**
 * The helper laws to try for `open` when nothing else finds it: those that keep every constant a loop carries, then those for a goal stuck on a
 * condition that no `if` or `pick` asks for, or that needs what the law says of a smaller value, or on what another call gives, then those about a field of a record that a def goes over. Where what the law says of a smaller value
 * brings a call to both sides of the goal, that call is made any value at all before any split, as what `insert` does to a sorted list it does to any list, and so is one the goal says nothing else of. Where the goal has it on both sides as it is, or the fact is put in place of a constant such as `True{}`, that says less, and goes after them.
 */
export async function* lastHelpersFor(context: Context, open: Unproven): AsyncGenerator<Helper> {
  const { stated } = context;
  const { law } = open;
  const goals = refusedGoals(open);
  for (const goal of goals) yield* constantHelpers(goal, context);
  // A truth table settles its goal whole, so one not tried yet goes before a split on any condition in it.
  if (goals.flatMap(tableHelpers).some((table) => !stated.has(claimOf(table.law)))) return;
  const general = await generalFor(goals, law, context);
  yield* general.filter((helper) => helper.early);
  for (const goal of goals) yield* resultHelpers(goal, law.type, context);
  for (const goal of goals) yield* aloneHelpers(goal, law, context);
  yield* general.filter((helper) => !helper.early);
}

/**
 * The helper laws to try for `open` in its last round, which only a law nothing else finds gets: how a loop raises what it starts from, the goal for any start, and then every other kind again, those for the simplest goals first.
 * Each of those may now have helper laws of these kinds in turn, so one tried before and not found is tried once more.
 */
export async function* moreHelpersFor(context: Context, open: Unproven): AsyncGenerator<Helper> {
  if (!open.isLast) {
    for (const claim of open.claims) context.stated.delete(claim);
    open.isLast = true;
    open.helpers = 0;
  }
  const goals = refusedGoals(open);
  for (const goal of goals) yield* raisedHelpers(goal, context);
  for (const goal of goals) yield* startedHelpers(goal, open.law.type, context);
  yield* lastHelpersFor(context, open);
  yield* helpersFor(context, open);
}

/** The helper laws to try for `open` when not even those find it: those for a goal with nothing left but `&&`, `||` and `!` put together differently. */
export function* tableHelpersFor(open: Unproven): Generator<Helper> {
  for (const goal of refusedGoals(open)) yield* tableHelpers(goal);
}

/** The shapes a proof of the helper law `named` may have, where `splits` says what each of them splits. The result a law is about may be an optional or a list, and is split as one where there is no induction on it. */
function helperShapes(named: BendLaw, splits: Helper["splits"], ways: Ways): readonly Shape[] {
  if (splits === "every") return [splitsBy(named, ways.cases)];
  if ("but" in splits) return shapesOf(named, ways).filter((shape) => shape.length > 0 && shape.every((split) => !splits.but.includes(split.on)));
  const on = named.params.find((p) => p.name === splits.on)?.type;
  const inducted = on !== undefined && ways.inductions.some((way) => way(on));
  const cases: Ways["cases"] = (type) => {
    const chosen = type === on && (isAboutCondition(named) || !inducted) ? ways.choices(type) : undefined;
    return chosen && !ofString(chosen) ? chosen : ways.cases(type);
  };
  const shapes = shapesOf(named, { ...ways, cases });
  const over = shapes.filter((shape) => shape.some((split) => split.on === splits.on));
  // A value of a type no proof splits, such as a string, leaves the law's others to split.
  return over.length > 0 ? over : shapes;
}

/**
 * The helper laws for the goals of `open`, itself the helper law `helper`: for one about a condition, or one told no fact, those stuck on an `if` or a `pick`, as one side of its split may ask for another condition,
 * then, for one about a condition, those that make a call any value, as what it is told links the two sides, then, goal by goal, those stuck on any condition, or on what another call gives, and, for one about a condition, the goal alone where a def goes over a list in it, for an induction on that.
 * In the last round, how a loop raises what it starts from comes first, then, for one about a condition, whether another condition ever fails to hold.
 * None for any other helper law: they would use up the number its law's own have.
 */
async function* helpersIn(context: Context, open: Unproven, { general }: Helper): AsyncGenerator<Helper> {
  const { law } = open;
  if (!general && !isAboutCondition(law)) return;
  const goals = refusedGoals(open);
  if (open.isLast) for (const goal of goals) yield* raisedHelpers(goal, context);
  if (open.isLast && isAboutCondition(law)) for (const goal of goals) yield* settledHelpers(goal, context);
  for (const goal of goals) yield* choiceHelpers(goal, law.type, context);
  if (isAboutCondition(law)) yield* (await generalFor(goals, law, context)).filter((helper) => helper.early);
  for (const goal of goals) {
    yield* resultHelpers(goal, law.type, context);
    if (isAboutCondition(law)) yield* aloneHelpers(goal, law, context);
  }
}

/**
 * Try `helpers` for `open`, as many as it has left; whether one was found. They are stated for the goals of `stuck`: `open`, or a helper law of
 * its own. One about a condition, or told no fact, that isn't found gets helper laws in turn, out of the same number, and another turn after each that is. One still not found has a turn that splits further, and helper laws for the goals of that.
 */
export async function help(context: Context, open: Unproven, helpers: Iterable<Helper> | AsyncIterable<Helper>, stuck: Unproven = open): Promise<boolean> {
  const { stated, ways } = context;
  const { law } = open;
  for await (const helper of helpers) {
    if (open.helpers >= (open.isLast ? 2 : 1) * MAX_HELPERS) return false;
    const claim = claimOf(helper.law);
    if (stated.has(claim)) continue;
    stated.add(claim);
    open.helpers++;
    const named: BendLaw = { ...helper.law, name: helperName(stuck.law, context) };
    const tried = { ...unproven(context, named, helperShapes(named, helper.splits, ways), open.isLast), helps: law };
    for (const deeper of [false, true]) {
      const isFound = async (): Promise<boolean> => (await prove(context, tried)) === true || (deeper && (await prove(context, tried, true)) === true);
      if (await isFound()) return true;
      while (await help(context, open, helpersIn(context, tried, helper), tried)) if (await isFound()) return true;
    }
    open.claims.push(claim);
  }
  return false;
}

/** `proofs` without the helper laws that no proof after them uses, but for those stated for a law in `open`: the next search goes on from them. */
export const withoutUnused = (proofs: readonly FoundProof[], open: ReadonlySet<BendLaw>): readonly FoundProof[] =>
  proofs.reduceRight<readonly FoundProof[]>((later, p) => (p.helps && !open.has(p.helps) && !later.some((q) => q.how.uses.includes(provenName(p.law))) ? later : [p, ...later]), []);
