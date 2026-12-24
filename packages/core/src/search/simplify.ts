/**
 * Normal form: a goal, or a fact in hand, with every lemma that only simplifies used wherever it applies, until none does.
 *
 * @module
 */
import { lemmasFor, rewriteWith, type Goal, type Lemma, type Rewrite, type Side, type Term } from "../bend-read.ts";
import { oncePer } from "../remember.ts";
import type { Known } from "./facts.ts";
import { rewritten } from "./in-hand.ts";
import { instanceIn } from "./instances.ts";
import { isSummed } from "./sums.ts";
import { termsIn, type Call } from "./terms.ts";

/** How much there is to compute in a term: `calls` it makes but for those of an operator whose terms are sorted (`search/sums.ts`), such as a sum, `inside` how many of those are in each of them, itself included, and `all` its calls, those operators' too. */
type Work = { readonly calls: number; readonly inside: number; readonly all: number };

const callsIn = (x: Term): readonly Call[] => termsIn(x).flatMap((at) => (at.t === "call" ? [at] : []));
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
export const isSimplifying = oncePer(({ params, lhs, rhs }: Lemma): boolean => {
  const [before, after] = [workOf(lhs), workOf(rhs)];
  const times = (x: Term, name: string): number => termsIn(x).filter((at) => at.t === "var" && at.name === name).length;
  if (after.calls > before.calls || params.some((name) => times(rhs, name) > times(lhs, name))) return false;
  return after.inside < before.inside || (after.inside === before.inside && after.all < before.all);
});

/** One rewrite of a goal, and the lemma it is with. */
type Simplified = { readonly lemma: Lemma; readonly side: Side; readonly made: Rewrite };

/** The lemmas of a list that only simplify, and the terms found to be in normal form by them so far. */
const simplifiersIn = oncePer((lemmas: readonly Lemma[]) => ({ simplest: lemmas.filter(isSimplifying), normal: new WeakSet<Term>() }));

/** The next rewrite of one of `sides` of `goal` with one of `lemmas` that {@link isSimplifying}; undefined when none applies. */
function nextOf(goal: Goal, lemmas: readonly Lemma[], sides: readonly Side[]): Simplified | undefined {
  const { simplest, normal } = simplifiersIn(lemmas);
  const left = sides.filter((side) => !normal.has(goal[side]));
  if (left.length === 0) return undefined;
  for (const lemma of lemmasFor(simplest, goal, left)) {
    for (const side of left) {
      const made = rewriteWith(lemma, goal, side);
      if (made) return { lemma, side, made };
    }
  }
  for (const side of left) normal.add(goal[side]);
  return undefined;
}

/** The rewrites that bring `sides` of `goal` to normal form, in order; none where it is in it. `lemmas` are in the form Bend prints them, and those that don't {@link isSimplifying} aren't used. */
export function* simplifying(goal: Goal, lemmas: readonly Lemma[], sides: readonly Side[]): Generator<Simplified> {
  for (let next = nextOf(goal, lemmas, sides); next; next = nextOf(next.made.goal, lemmas, sides)) yield next;
}

/** `known`, a fact in hand, in the normal form {@link simplifying} brings a goal to; `known` itself where it is in it. */
export function normalFact(known: Known, lemmas: readonly Lemma[]): Known {
  let normal = known;
  for (let next = nextOf(normal, lemmas, ["lhs", "rhs"]); next; next = nextOf(normal, lemmas, ["lhs", "rhs"])) {
    const by = instanceIn(next.lemma, normal[next.side]);
    const simpler = by && rewritten(normal, { ...by, facts: [next.lemma.name] });
    if (!simpler) break;
    normal = simpler;
  }
  return normal;
}
