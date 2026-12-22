/**
 * Facts in hand: what an arm knows where Bend refused its goal, and which of that a proof may still use.
 *
 * @module
 */
import type { Refusal } from "../bend-failure.ts";
import { printedLemma, showTerm, type Lemma } from "../bend-read.ts";
import type { BendLaw } from "../bend-term.ts";
import { toldTo, type Computed } from "./candidate.ts";

/** What using a fact takes: the law's hypotheses, by name, each of which Bend lets a proof use once, and the smaller values the law under proof is called on. */
export type Uses = { readonly hypotheses: readonly string[]; readonly smaller: readonly string[] };

/** What a step that rewrites with a lemma or a found law alone takes. */
export const NO_USES: Uses = { hypotheses: [], smaller: [] };

/** A fact an arm knows: an equality with no parameters, whose `name` is the term that proves it. */
export type Known = Lemma & Uses;

/** `known` read right to left. */
export const flipped = (known: Known): Known => ({ ...known, name: `Equal.sym(${known.type}, ${showTerm(known.lhs)}, ${showTerm(known.rhs)}, ${known.name})`, lhs: known.rhs, rhs: known.lhs });

/** A goal Bend refused, and the facts its arm may still use there, those about smaller values first. */
export type Stuck = Refusal & { readonly inHand: readonly Known[] };

/** What using all of `uses` takes. */
export const usesOf = (uses: readonly Uses[]): Uses => ({ hypotheses: uses.flatMap((u) => u.hypotheses), smaller: uses.flatMap((u) => u.smaller) });

/** Whether one proof may use all of `uses`: no two take the same hypothesis. */
export function fitTogether(uses: readonly Uses[]): boolean {
  const { hypotheses } = usesOf(uses);
  return new Set(hypotheses).size === hypotheses.length;
}

/** Those of `known` that one proof may use together, the first ones first. */
export const together = <Used extends Uses>(known: readonly Used[]): readonly Used[] =>
  known.reduce<readonly Used[]>((kept, next) => (fitTogether([...kept, next]) ? [...kept, next] : kept), []);

/** The refused goal of an arm of `law` that ends as `ending` says, with the facts it hasn't used up: what the law says of smaller values, and each hypothesis that says what a condition computes to. */
export function stuckOf(law: BendLaw, refused: Refusal, { steps, smaller }: Computed): Stuck {
  const told = new Set(toldTo(law));
  const hypotheses = refused.context.flatMap(({ name, type }): Known[] => {
    const known = told.has(name) ? printedLemma(name, type) : undefined;
    // A condition that is a variable is split instead: each side then says more than this one value of it.
    return known?.lhs.t === "call" ? [{ ...known, hypotheses: [name], smaller: [] }] : [];
  });
  return { ...refused, inHand: [...smaller, ...hypotheses].filter((known) => fitTogether([usesOf(steps), known])) };
}
