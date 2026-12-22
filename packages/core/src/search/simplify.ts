/**
 * Normal form: a goal, or a fact in hand, with every lemma that only simplifies used wherever it applies, until none does.
 *
 * @module
 */
import { rewriteWith, type Goal, type Lemma, type Side, type Term } from "../bend-read.ts";
import { rewritten, type Known } from "./in-hand.ts";
import { instanceFor } from "./instances.ts";
import { isSummed } from "./sums.ts";
import { termsIn, type Call } from "./terms.ts";

/** How much there is to compute in a term: `calls` it makes but for those of an operator whose terms are sorted (`search/sums.ts`), such as a sum, `inside` how many of those are in each of them, itself included, and `all` its calls, those operators' too. */
type Work = { readonly calls: number; readonly inside: number; readonly all: number };

const callsIn = (x: Term): readonly Call[] => [...termsIn(x)].flatMap((at) => (at.t === "call" ? [at] : []));
/** The calls in `x` but for those of an operator such as a sum, whose terms a later step sorts however they are grouped. */
const countedIn = (x: Term): readonly Call[] => callsIn(x).filter(({ fn }) => !isSummed(fn));

const workOf = (x: Term): Work => {
  const counted = countedIn(x);
  return { calls: counted.length, inside: counted.reduce((sum, at) => sum + countedIn(at).length, 0), all: callsIn(x).length };
};

/**
 * Whether `lemma`, read left to right, only simplifies: it leaves less to compute, whatever its parameters are. `xs.concat(ys).length` is two
 * calls, one on what the other gives, and `xs.length + ys.length` is two on the lists themselves. One that says the same in another order or grouping leaves as much.
 *
 * It makes no more calls, and has no parameter more often on the right, so a larger term around it, or in place of a parameter, gets no more to compute either: using such lemmas ends.
 */
export function isSimplifying({ params, lhs, rhs }: Lemma): boolean {
  const [before, after] = [workOf(lhs), workOf(rhs)];
  const times = (x: Term, name: string): number => [...termsIn(x)].filter((at) => at.t === "var" && at.name === name).length;
  if (after.calls > before.calls || params.some((name) => times(rhs, name) > times(lhs, name))) return false;
  return after.inside < before.inside || (after.inside === before.inside && after.all < before.all);
}

/** One rewrite of a goal: the lemma it is with, by name, its proof line, and the goal after it. */
type Simplified = { readonly fact: string; readonly line: string; readonly goal: Goal };

/** The next rewrite of one of `sides` of `goal` with one of `lemmas`, with that lemma and side; undefined when none applies. */
function nextOf(goal: Goal, lemmas: readonly Lemma[], sides: readonly Side[]): Simplified & { readonly lemma: Lemma; readonly side: Side } | undefined {
  for (const lemma of lemmas) {
    for (const side of sides) {
      const made = rewriteWith(lemma, goal, side);
      if (made) return { fact: lemma.name, lemma, side, ...made };
    }
  }
  return undefined;
}

/** The rewrites that bring `sides` of `goal` to normal form, in order; none where it is in it. `lemmas` are in the form Bend prints them, and those that don't {@link isSimplifying} aren't used. */
export function* simplifying(goal: Goal, lemmas: readonly Lemma[], sides: readonly Side[]): Generator<Simplified> {
  const simplest = lemmas.filter(isSimplifying);
  for (let next = nextOf(goal, simplest, sides); next; next = nextOf(next.goal, simplest, sides)) yield next;
}

/** `known`, a fact in hand, in the normal form {@link simplifying} brings a goal to; `known` itself where it is in it. */
export function normalFact(known: Known, lemmas: readonly Lemma[]): Known {
  const simplest = lemmas.filter(isSimplifying);
  let normal = known;
  for (let next = nextOf(normal, simplest, ["lhs", "rhs"]); next; next = nextOf(normal, simplest, ["lhs", "rhs"])) {
    const by = instanceFor(next.lemma, normal, next.side);
    const simpler = by && rewritten(normal, { ...by, facts: [next.fact] });
    if (!simpler) break;
    normal = simpler;
  }
  return normal;
}
