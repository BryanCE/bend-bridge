/**
 * Turns: one go at a law not found yet, and one at the helper laws for it.
 *
 * @module
 */
import type { BendLaw } from "../bend-term.ts";
import type { Disproof, FoundProof } from "../find-proof.ts";
import { attempts, type Answer, type Pass } from "./attempts.ts";
import { isAboutCondition, provenName } from "./candidate.ts";
import { splitResultFor, type Context } from "./context.ts";
import { rewritesFor } from "./endings.ts";
import { aloneHelpers, carriedHelpers, choiceHelpers, claimOf, constantHelpers, generalHelpers, loopHelpers, resultHelpers, tableHelpers, type GoalHelper, type Helper } from "./helper-laws.ts";
import type { Stuck } from "./in-hand.ts";
import { shapesOf, splitsBy, type Shape, type Ways } from "./shapes.ts";
import type { PrintedType } from "./terms.ts";

/** The most helper laws tried for one law. */
const MAX_HELPERS = 3;

/**
 * A law not found yet: the shapes its proof may have, Bend's answers so far, in the order they came, how many found laws its last
 * turn could rewrite with (undefined before its first), how many proofs had been found when that turn or a later one that splits
 * further began, how many attempts it has left, and how many helper laws were tried for it. `helps` is as in {@link FoundProof}.
 */
export type Unproven = { readonly law: BendLaw; readonly helps?: BendLaw; readonly shapes: readonly Shape[]; readonly answers: Map<string, Answer>; facts: number | undefined; proven: number | undefined; left: number; helpers: number };

/** `law` before its first turn, to be proven in one of `shapes`. */
export const unproven = ({ limit }: Context, law: BendLaw, shapes: readonly Shape[]): Unproven => ({ law, shapes, answers: new Map(), facts: undefined, proven: undefined, left: limit, helpers: 0 });

/** Bend's last answer about a law; undefined before its first. */
export const lastAnswer = ({ answers }: Unproven): Answer | undefined => [...answers.values()].at(-1);

/** Give `open` a turn, one that splits further when `deeper`: whether a proof was found, or the case that makes the law false. */
export async function prove(context: Context, open: Unproven, deeper = false): Promise<boolean | Disproof> {
  const { accepts, facts, found, keep, known, limit, ways } = context;
  const { law, answers } = open;
  if (!deeper && open.facts === facts.length) return false;
  const withFound = rewritesFor(context, law, { facts: [...facts, ...known], sides: ["lhs", "rhs"] });
  const first: readonly Pass[] = open.facts === undefined ? [{ rewrites: rewritesFor(context, law, { facts: [], sides: [] }) }, { rewrites: rewritesFor(context, law, { facts: known, sides: ["lhs"] }) }] : [];
  const passes: readonly Pass[] = deeper ? [{ rewrites: withFound, choices: ways.choices }] : [...first, { rewrites: withFound }];
  const moved = open.proven !== found.length;
  open.proven = found.length;
  if (!deeper) {
    open.facts = facts.length;
    open.left = limit;
  }
  const search = attempts(law, open.shapes, passes, answers, moved);
  let next = await search.next();
  for (; !next.done && open.left > 0; open.left--) {
    const { how, body: { lines } } = next.value;
    const refused = await accepts(law, lines, found);
    if (refused === undefined) {
      keep({ law, body: lines, how, ...(open.helps && { helps: open.helps }) });
      return true;
    }
    next = await search.next(refused);
  }
  return next.done ? (next.value ?? false) : false;
}

/** The first `<law>.helper<n>` that no proof in `found` has. */
function helperName(law: BendLaw, found: readonly FoundProof[]): string {
  const taken = new Set(found.map((p) => p.law.name));
  let n = 1;
  while (taken.has(`${law.name}.helper${n}`)) n++;
  return `${law.name}.helper${n}`;
}

/**
 * The goals of `open` Bend refused, those of the simplest shape first. A simpler shape splits fewer parameters, so its goals say more: a helper law from an induction arm would be about zero alone.
 * An arm that some candidate of the same shape closed needs no helper law, so none of its goals are here.
 */
function refusedGoals({ answers }: Unproven): readonly Stuck[] {
  const all = [...answers.values()];
  const keyOf = (shape: number, at: string | undefined): string => `${shape}: ${at}`;
  const closed = new Set(all.flatMap((answer) => answer.closed.map((at) => keyOf(answer.shape, at))));
  return all.filter(({ shape, at }) => !closed.has(keyOf(shape, at))).toSorted((a, b) => a.shape - b.shape).flatMap(({ stuck }) => stuck ?? []);
}

/** The helper laws for the goals `open` is stuck on, first the one to try. */
export async function* helpersFor({ typeOf }: Context, open: Unproven): AsyncGenerator<Helper> {
  const { law } = open;
  const last = lastAnswer(open)?.outcome;
  const goals = refusedGoals(open);
  const printedType = (fn: string): Promise<string | undefined> => typeOf(fn, law);
  if (last?.kind === "mismatch") yield* loopHelpers(last, printedType);
  for (const goal of goals) yield* carriedHelpers(goal, law.type, printedType);
  for (const goal of goals) yield* choiceHelpers(goal, law.type);
}

/** {@link generalHelpers} for each of `goals`, refused goals of `law`, in order. */
async function generalFor(goals: readonly Stuck[], law: BendLaw, printedType: PrintedType): Promise<readonly GoalHelper[]> {
  const general: GoalHelper[] = [];
  for (const goal of goals) for await (const helper of generalHelpers(goal, law, printedType)) general.push(helper);
  return general;
}

/**
 * The helper laws to try for `open` when nothing else finds it: those that keep every constant a loop carries, then those for a goal stuck on a
 * condition that no `if` or `pick` asks for, or that needs what the law says of a smaller value, or on what another call gives, then those about a field of a record that a def goes over. Where what the law says of a smaller value
 * brings a call to both sides of the goal, that call is made any value at all before any split, as what `insert` does to a sorted list it does to any list, and so is one the goal says nothing else of. Where the goal has it on both sides as it is, or the fact is put in place of a constant such as `True{}`, that says less, and goes after them.
 */
export async function* lastHelpersFor(context: Context, open: Unproven): AsyncGenerator<Helper> {
  const { stated, typeOf } = context;
  const { law } = open;
  const goals = refusedGoals(open);
  const printedType = (fn: string): Promise<string | undefined> => typeOf(fn, law);
  for (const goal of goals) yield* constantHelpers(goal, printedType);
  // A truth table settles its goal whole, so one not tried yet goes before a split on any condition in it.
  if (goals.flatMap(tableHelpers).some((table) => !stated.has(claimOf(table.law)))) return;
  const general = await generalFor(goals, law, printedType);
  yield* general.filter((helper) => helper.early);
  for (const goal of goals) yield* resultHelpers(goal, law.type, splitResultFor(context, law));
  for (const goal of goals) yield* aloneHelpers(goal, law, context.ways, printedType);
  yield* general.filter((helper) => !helper.early);
}

/** The helper laws to try for `open` when not even those find it: those for a goal with nothing left but `&&`, `||` and `!` put together differently. */
export function* tableHelpersFor(open: Unproven): Generator<Helper> {
  for (const goal of refusedGoals(open)) yield* tableHelpers(goal);
}

/** The shapes a proof of the helper law `named` may have, where `splits` says what each of them splits. The result a law is about may be an optional or a list, and is split as one where there is no induction on it. */
function helperShapes(named: BendLaw, splits: Helper["splits"], ways: Ways): readonly Shape[] {
  if (splits === "every") return [splitsBy(named, ways.cases)];
  const on = named.params.find((p) => p.name === splits.on)?.type;
  const inducted = on !== undefined && ways.inductions.some((way) => way(on));
  const cases: Ways["cases"] = (type) => (type === on && (isAboutCondition(named) || !inducted) ? ways.choices : ways.cases)(type);
  return shapesOf(named, { ...ways, cases }).filter((shape) => shape.some((split) => split.on === splits.on));
}

/**
 * The helper laws for the goals of `open`, itself the helper law `helper`: for one about a condition, or one told no fact, those stuck on an `if` or a `pick`, as one side of its split may ask for another condition,
 * then, for one about a condition, those that make a call any value, as what it is told links the two sides, then, goal by goal, those stuck on any condition, or on what another call gives, and, for one about a condition, the goal alone where a def goes over a list in it, for an induction on that.
 * None for any other helper law: they would use up the number its law's own have.
 */
async function* helpersIn(context: Context, open: Unproven, { general }: Helper): AsyncGenerator<Helper> {
  const { law } = open;
  if (!general && !isAboutCondition(law)) return;
  const goals = refusedGoals(open);
  for (const goal of goals) yield* choiceHelpers(goal, law.type);
  if (isAboutCondition(law)) yield* (await generalFor(goals, law, (fn) => context.typeOf(fn, law))).filter((helper) => helper.early);
  for (const goal of goals) {
    yield* resultHelpers(goal, law.type, splitResultFor(context, law));
    if (isAboutCondition(law)) yield* aloneHelpers(goal, law, context.ways, (fn) => context.typeOf(fn, law));
  }
}

/**
 * Try `helpers` for `open`, as many as it has left; whether one was found. They are stated for the goals of `stuck`: `open`, or a helper law of
 * its own. One about a condition, or told no fact, that isn't found gets helper laws in turn, out of the same number, and another turn after each that is. One still not found has a turn that splits further, and helper laws for the goals of that.
 */
export async function help(context: Context, open: Unproven, helpers: Iterable<Helper> | AsyncIterable<Helper>, stuck: Unproven = open): Promise<boolean> {
  const { found, stated, ways } = context;
  const { law } = open;
  for await (const helper of helpers) {
    if (open.helpers === MAX_HELPERS) return false;
    const claim = claimOf(helper.law);
    if (stated.has(claim)) continue;
    stated.add(claim);
    open.helpers++;
    const named: BendLaw = { ...helper.law, name: helperName(stuck.law, found) };
    const tried = { ...unproven(context, named, helperShapes(named, helper.splits, ways)), helps: law };
    for (const deeper of [false, true]) {
      const isFound = async (): Promise<boolean> => (await prove(context, tried)) === true || (deeper && (await prove(context, tried, true)) === true);
      if (await isFound()) return true;
      while (await help(context, open, helpersIn(context, tried, helper), tried)) if (await isFound()) return true;
    }
  }
  return false;
}

/** `proofs` without the helper laws that no proof after them uses. */
export const withoutUnused = (proofs: readonly FoundProof[]): readonly FoundProof[] =>
  proofs.reduceRight<readonly FoundProof[]>((later, p) => (p.helps && !later.some((q) => q.how.uses.includes(provenName(p.law))) ? later : [p, ...later]), []);
