/**
 * The attempts of one turn: every shape in order, each arm Bend refuses given its next ending, or split when it has none left.
 *
 * @module
 */
import { readBendOutcome, type BendOutcome, type Refusal } from "../bend-failure.ts";
import { showTerm } from "../bend-read.ts";
import type { BendLaw } from "../bend-term.ts";
import type { Disproof } from "../find-proof.ts";
import { armsIn, isAboutCondition, proofWith, usesSmaller, type Arm, type Ending, type Matches, type Computed, type Proof } from "./candidate.ts";
import { disproofOf } from "./disproofs.ts";
import { endingsOf, type Rewrites } from "./endings.ts";
import { stuckOf, type Stuck } from "./in-hand.ts";
import { openingFor } from "./openings.ts";
import { MAX_ARMS, type PatternsOf, type Shape } from "./shapes.ts";

/** The proofs to try, in order. Each `yield` hands one over, and resumes with Bend's output when Bend refuses it. A refusal that shows the law is false ends them, with the case. */
type Attempts = AsyncGenerator<Proof, Disproof | undefined, string>;

/** One go over every shape: the rewrites for the arms Bend refuses, and how to split a variable that an arm with no ending left waits on; no `choices` for a pass that splits none. */
export type Pass = { readonly rewrites: Rewrites; readonly choices?: PatternsOf };

/**
 * Why Bend refused a candidate: its output, what that says, the arm it points at, the goal and the facts in hand there when it is one, and where the candidate's shape is among the law's, simplest first.
 * `at` is what that arm is told apart by, and `closed` what each arm before it is: Bend checks the arms in order, so it accepted those.
 */
export type Answer = { readonly output: string; readonly outcome: BendOutcome; readonly arm: number | undefined; readonly stuck: Stuck | undefined; readonly shape: number; readonly at: string | undefined; readonly closed: readonly string[] };

/** An arm that is only `{==}`. */
const BARE: Computed = { by: "computation", steps: [], smaller: [], open: [] };

/** An arm being settled: how it ends now, the endings left to try, and Bend's refusals of its goal so far: before any rewrite first, then after those it tried. */
type Unsettled = { readonly arm: Arm; readonly left: ReturnType<typeof endingsOf>; readonly goals: Refusal[]; ending: Ending };

/** One shape to try in one pass, and where it is among the law's. */
type Go = { readonly shape: Shape; readonly nth: number; readonly pass: Pass };

/**
 * Every shape of `law` in every pass, in the order to try them: all the shapes in one pass before the next, but for a helper law about a condition.
 * That one is stated to be split on the condition, so its simplest shape, that split alone, has every pass before a larger one uses up the attempts.
 */
function goesOver(law: BendLaw, shapes: readonly Shape[], passes: readonly Pass[]): readonly Go[] {
  const inPass = (pass: Pass): readonly Go[] => shapes.map((shape, nth) => ({ shape, nth, pass }));
  const inShape = (shape: Shape, nth: number): readonly Go[] => passes.map((pass) => ({ shape, nth, pass }));
  return isAboutCondition(law) ? shapes.flatMap(inShape) : passes.flatMap(inPass);
}

/** What an arm is told apart by: the constructor each variable matched there is. */
const keyOf = ({ matched }: Arm): string => [...matched].map(([name, x]) => `${name} = ${showTerm(x)}`).join("\n");

/** `arm` of a proof of `law`, with its first ending. */
async function unsettled(law: BendLaw, arm: Arm, rewrites: Rewrites): Promise<Unsettled> {
  const left = endingsOf(law, arm, rewrites);
  return { arm, left, goals: [], ending: (await left.next()).value ?? BARE };
}

/**
 * The proofs of `law` to try in one turn, in order: every shape by computation and induction in each of `passes`, as {@link goesOver} orders them, where a
 * pass rewrites the arms Bend refuses, and may split them further. A candidate in `answers` was refused in an earlier turn, and isn't handed over again: a law found
 * since then doesn't change what Bend says of a proof that doesn't name it. `moved` is whether it moved the line proofs start at. The first refusal that shows `law` is false ends them.
 */
export async function* attempts(law: BendLaw, shapes: readonly Shape[], passes: readonly Pass[], answers: Map<string, Answer>, moved: boolean): Attempts {
  // `{==}` alone is one line, so where Bend refuses it is where every body of this turn starts.
  const bare = proofWith(law, { shape: [], openings: [] }, [BARE]);
  const known = moved ? undefined : answers.get(bare.body.lines.join("\n"));
  const refusal = known?.output ?? (yield bare);
  const computed = readBendOutcome(refusal);
  const start = computed.kind === "mismatch" ? computed.line : 0;
  /** Keep Bend's `output` for `proof`, which has the law's shape number `shape` and the arms `at`. */
  const answered = ({ endings, body: { lines, arms } }: Proof, output: string, shape: number, at: readonly Arm[]): Answer => {
    const outcome = readBendOutcome(output);
    const arm = "line" in outcome ? arms[outcome.line - start] : undefined;
    const ending = arm === undefined ? undefined : endings[arm];
    const keys = at.map(keyOf);
    const answer: Answer = { output, outcome, arm, stuck: outcome.kind === "mismatch" ? stuckOf(law, outcome, ending?.by === "computation" ? ending : BARE, at[arm ?? 0] ?? { fields: [] }) : undefined, shape, at: arm === undefined ? undefined : keys[arm], closed: keys.slice(0, arm ?? 0) };
    answers.set(lines.join("\n"), answer);
    return answer;
  };
  answered(bare, refusal, 0, armsIn(law, { shape: [], openings: [] }));
  /** Proofs of one shape: each arm Bend refuses changes its ending, or is split when it has none left, until none is refused, one has nothing left, or one shows the law is false. */
  const settle = async function* ({ shape, nth, pass: { rewrites, choices } }: Go): Attempts {
    let matches: Matches = { shape, openings: [] };
    let arms: Unsettled[] = [];
    for (const arm of armsIn(law, matches)) arms.push(await unsettled(law, arm, rewrites));
    while (arms.length <= MAX_ARMS) {
      const proof = proofWith(law, matches, arms.map((a) => a.ending));
      const { outcome, arm: at } = answers.get(proof.body.lines.join("\n")) ?? answered(proof, yield proof, nth, arms.map((a) => a.arm));
      const refused = at === undefined ? undefined : arms[at];
      if (!refused) return undefined;
      // The law on a smaller value isn't proven yet, so a goal rewritten with it says nothing of the values where that is false.
      const disproof = usesSmaller(refused.ending) ? undefined : disproofOf(law, refused.arm, outcome);
      if (disproof) return disproof;
      if (outcome.kind === "mismatch") refused.goals.push(outcome);
      const next = await refused.left.next(outcome);
      if (!next.done) {
        refused.ending = next.value;
        continue;
      }
      const opening = choices && openingFor(refused.arm, refused.goals, choices);
      if (!opening) return undefined;
      matches = { shape, openings: [...matches.openings, opening] };
      const kept = new Map(arms.map((a) => [keyOf(a.arm), a]));
      arms = [];
      for (const arm of armsIn(law, matches)) arms.push(kept.get(keyOf(arm)) ?? (await unsettled(law, arm, rewrites)));
    }
    return undefined;
  };
  for (const go of goesOver(law, shapes, passes)) {
    const disproof = yield* settle(go);
    if (disproof) return disproof;
  }
  return undefined;
}
