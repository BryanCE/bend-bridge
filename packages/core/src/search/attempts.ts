/**
 * The proofs tried in one turn: every shape in order, each of its arms settled on its own, and split when it has no ending left.
 *
 * @module
 */
import type { BendOutcome, Refusal } from "../bend-failure.ts";
import { showTerm } from "../bend-read.ts";
import type { BendLaw } from "../bend-term.ts";
import type { Refutation } from "../proof.ts";
import type { Refused } from "../proof-checker.ts";
import { armsIn, bodyWith, isAboutCondition, proofWith, provenName, usesSmaller, type Arm, type Computed, type Ending, type Matches, type Proof } from "./candidate.ts";
import type { Context } from "./context.ts";
import { disproofOf } from "./disproofs.ts";
import { endingsOf, type Rewrites } from "./endings.ts";
import { stuckOf, type Stuck } from "./in-hand.ts";
import { openingFor } from "./openings.ts";
import { MAX_ARMS, type PatternsOf, type Shape } from "./shapes.ts";

/** One go over every shape: the rewrites for the arms Bend refuses, and how to split a variable that an arm with no ending left waits on; no `rewrites` for a pass whose arms end in `{==}` alone, no `choices` for one that splits none. */
export type Pass = { readonly rewrites?: Rewrites; readonly choices?: PatternsOf };

/**
 * Bend's refusal of one arm: the body with that arm alone written, what Bend says of it, the goal and the facts in hand there when it is one, and which arm of which of the law's shapes, simplest first.
 * `output` is Bend's own text; undefined where the goal alone showed the refusal, and nothing was asked.
 */
export type Answer = { readonly body: readonly string[]; readonly output: string | undefined; readonly outcome: BendOutcome; readonly stuck: Stuck | undefined; readonly shape: number; readonly at: string };

/** What the search knows of one law's arms, each told apart by its shape and {@link keyOf}: Bend's refusals, by the body refused and in the order they came, the ending of each arm it accepted, and the arms it refused in a whole proof though their ending seemed to hold. */
export type Learned = { readonly refused: Map<string, Answer>; readonly closed: Map<string, Ending>; readonly doubted: Set<string> };

/** What is known of a law's arms before its first turn. */
export const nothingLearned = (): Learned => ({ refused: new Map(), closed: new Map(), doubted: new Set() });

/** An arm among those of its shape, by one name in what a search has {@link Learned}. */
export const armKey = (shape: number, at: string): string => `${shape}: ${at}`;

/** An arm that is only `{==}`. */
const BARE: Computed = { by: "computation", steps: [], smaller: [], open: [] };

/** One shape to try in one pass, and where it is among the law's. */
type Go = { readonly shape: Shape; readonly nth: number; readonly pass: Pass };

/**
 * Every shape of `law` in every pass, in the order to try them: all the shapes in one pass before the next, but for a helper law about a condition.
 * That one is stated to be split on the condition, so its simplest shape, that split alone, has every pass before a larger one uses up the tries.
 */
function goesOver(law: BendLaw, shapes: readonly Shape[], passes: readonly Pass[]): readonly Go[] {
  const inPass = (pass: Pass): readonly Go[] => shapes.map((shape, nth) => ({ shape, nth, pass }));
  const inShape = (shape: Shape, nth: number): readonly Go[] => passes.map((pass) => ({ shape, nth, pass }));
  return isAboutCondition(law) ? shapes.flatMap(inShape) : passes.flatMap(inPass);
}

/** What an arm is told apart by: the constructor each variable matched there is. */
const keyOf = ({ matched }: Arm): string => [...matched].map(([name, x]) => `${name} = ${showTerm(x)}`).join("\n");

/** What Bend prints where a side has a function in it, a lambda or a def alone: two that read differently may still be equal. */
const HAS_FUNCTION = /=>|\\\{|\.[a-z]\w*(?![\w.(])/;

/** What the goal of an arm says of `{==}` there, with no check: it holds where the sides read the same, and Bend refuses it where they don't. Undefined where they may be equal though they read differently. */
function computes(goal: Refusal): { readonly kind: "checks" } | ({ readonly kind: "mismatch" } & Refusal) | undefined {
  if (goal.expected === goal.observed) return { kind: "checks" };
  return HAS_FUNCTION.test(goal.expected) || HAS_FUNCTION.test(goal.observed) ? undefined : { kind: "mismatch", ...goal };
}

/** How many tries a turn has left. One is an ending for every arm of a shape, so an arm's own is its share of one, and what Bend said before costs none. */
export type Budget = { left: number };

/** The arms of a proof with these matches, of the law's shape number `nth`, and what each has to prove, by its place. */
type Arms = { readonly matches: Matches; readonly nth: number; readonly arms: readonly Arm[]; readonly goals: ReadonlyMap<number, Refusal> };

/**
 * Look for a proof of `law`: every shape by computation and induction in each of `passes`, as {@link goesOver} orders them, where a pass rewrites the arms Bend refuses, and may split them further.
 * The first arm that shows `law` is false ends it.
 */
export async function proofOf(context: Context, law: BendLaw, shapes: readonly Shape[], passes: readonly Pass[], learned: Learned, budget: Budget): Promise<Proof | Refutation | undefined> {
  /** What Bend says of the body with these arms' endings and the others left open: its refusal, or undefined. A body with none left open is a whole proof. */
  const refusalOf = async ({ matches, arms }: Pick<Arms, "matches" | "arms">, endings: ReadonlyMap<number, Ending>): Promise<{ readonly body: readonly string[]; readonly refused: Refused | undefined }> => {
    const body = bodyWith(law, matches, endings).lines;
    const { answer, isNew } = await (endings.size === arms.length ? context.check(law, body) : context.goals(law, body));
    const refused = answer.kind === "refused" ? answer : undefined;
    if (isNew && refused) budget.left -= endings.size / arms.length;
    return { body, refused };
  };

  /** Keep Bend's refusal of the arm at `i`. */
  const refuse = ({ arms, nth }: Arms, i: number, ending: Ending, body: readonly string[], outcome: BendOutcome, output: string | undefined): void => {
    const arm = arms[i];
    if (!arm) return;
    const at = keyOf(arm);
    const stuck = outcome.kind === "mismatch" ? stuckOf(law, outcome, ending.by === "computation" ? ending : BARE, arm) : undefined;
    const said = `${nth}\n${body.join("\n")}`;
    if (!learned.refused.has(said)) learned.refused.set(said, { body, output, outcome, stuck, shape: nth, at });
  };

  /** The refutation the refusal of the arm at `i` is, if it shows a case where `law` is false. */
  const refutationBy = (arm: Arm, body: readonly string[], outcome: BendOutcome): Refutation | undefined => {
    const disproof = disproofOf(law, arm, outcome);
    return disproof && { ...disproof, body, proven: [...context.found] };
  };

  /** What each arm has to prove, from one check with all of them open; undefined where Bend refuses the matches themselves. */
  const goalsOf = async (matches: Matches, arms: readonly Arm[]): Promise<ReadonlyMap<number, Refusal> | undefined> => {
    const open = bodyWith(law, matches, new Map());
    const { answer, isNew } = await context.goals(law, open.lines);
    if (isNew) budget.left -= 1;
    if (answer.kind === "refused") return undefined;
    return new Map(answer.goals.flatMap(({ expected, observed, context: scope, line }): (readonly [number, Refusal])[] => {
      const at = open.arms[line];
      return at === undefined || at >= arms.length ? [] : [[at, { expected, observed, context: scope, def: provenName(law), line }]];
    }));
  };

  /** Try the endings of the arm at `i`, in order, until Bend accepts one, with every other arm open; `{==}` with no question asked where its goal shows that it computes. What it still has to prove where there is none. */
  const close = async (from: Arms, i: number, arm: Arm, rewrites: Rewrites | undefined): Promise<{ readonly ending: Ending } | { readonly refusals: readonly Refusal[] } | Refutation> => {
    const refusals: Refusal[] = [];
    // A proof with one arm has no goal here: it is asked about whole.
    const goal = learned.doubted.has(armKey(from.nth, keyOf(arm))) ? undefined : from.goals.get(i);
    const shown = goal && computes(goal);
    if (shown?.kind === "checks") return { ending: BARE };
    const tries = endingsOf(law, arm, rewrites);
    for (let next = await tries.next(); !next.done && budget.left > 0;) {
      const ending = next.value;
      const isBare = ending.by === "computation" && ending.steps.length === 0;
      const known = isBare ? shown : undefined;
      const written = new Map([[i, ending]]);
      const { body, refused } = known ? { body: bodyWith(law, from.matches, written).lines, refused: undefined } : await refusalOf(from, written);
      const outcome = known ?? refused?.outcome;
      if (!outcome) return { ending };
      refuse(from, i, ending, body, outcome, refused?.output);
      // The law on a smaller value isn't proven yet, so a goal rewritten with it says nothing of the values where that is false.
      const refutation = usesSmaller(ending) ? undefined : refutationBy(arm, body, outcome);
      if (refutation) return refutation;
      if (outcome.kind === "mismatch") refusals.push(outcome);
      next = await tries.next(outcome);
    }
    return { refusals };
  };

  /** A proof of one shape: each arm on its own, split further when it has no ending left, then all of them together. */
  const settle = async ({ shape, nth, pass: { rewrites, choices } }: Go): Promise<Proof | Refutation | undefined> => {
    let matches: Matches = { shape, openings: [] };
    for (let arms = armsIn(law, matches); arms.length <= MAX_ARMS && budget.left > 0; arms = armsIn(law, matches)) {
      // A proof with one arm is whole once that is written, and Bend's refusal of it has its goal.
      const goals = arms.length === 1 ? new Map<number, Refusal>() : await goalsOf(matches, arms);
      if (!goals) return undefined;
      const from: Arms = { matches, nth, arms, goals };
      for (const [i, goal] of goals) {
        const arm = arms[i];
        const known = computes(goal);
        const refutation = arm && known?.kind === "mismatch" ? refutationBy(arm, bodyWith(law, matches, new Map([[i, BARE]])).lines, known) : undefined;
        if (refutation) return refutation;
      }
      const endings: Ending[] = [];
      let stuck: { readonly arm: Arm; readonly refusals: readonly Refusal[] } | undefined;
      for (const [i, arm] of arms.entries()) {
        const key = armKey(nth, keyOf(arm));
        const closed = learned.closed.get(key);
        const made = closed ? { ending: closed } : await close(from, i, arm, rewrites);
        if ("when" in made) return made;
        if ("refusals" in made) {
          stuck = { arm, refusals: made.refusals };
          break;
        }
        learned.closed.set(key, made.ending);
        endings.push(made.ending);
      }
      if (!stuck) {
        const proof = proofWith(law, matches, endings);
        const { answer } = await context.check(law, proof.body.lines);
        if (answer.kind === "accepted") return proof;
        const at = "line" in answer.outcome ? proof.body.arms[answer.outcome.line] : undefined;
        const arm = at === undefined ? undefined : arms[at];
        const key = arm && armKey(nth, keyOf(arm));
        if (key === undefined || learned.doubted.has(key)) return undefined;
        learned.doubted.add(key);
        learned.closed.delete(key);
        continue;
      }
      const opening = choices && openingFor(stuck.arm, stuck.refusals, choices, context.roles);
      if (!opening) return undefined;
      matches = { shape, openings: [...matches.openings, opening] };
    }
    return undefined;
  };

  // Computation alone comes first for every law, a helper law whose shapes all split something too: its goal says the most.
  const plain: Go = { shape: [], nth: 0, pass: {} };
  for (const go of [plain, ...goesOver(law, shapes, passes)]) {
    const made = await settle(go);
    if (made) return made;
    if (budget.left <= 0) return undefined;
  }
  return undefined;
}
