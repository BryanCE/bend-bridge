/**
 * Disproofs: when a refused arm shows a law is false, and the case that shows it.
 *
 * @module
 */
import { neverEqual, type BendOutcome } from "../bend-failure.ts";
import { showTerm } from "../bend-read.ts";
import type { BendLaw } from "../bend-term.ts";
import type { Disproof } from "../find-proof.ts";
import { toldTo, valuesIn, type Arm } from "./candidate.ts";

/** How Bend prints a hypothesis that is true. */
const HOLDS = /^\{(True|False)\{\} == \1\{\} : Bool\}$/;

/**
 * The case that makes `law` false, when Bend's refusal in `arm` shows one: the sides can never be equal there, and each of the
 * law's conditions is true. The steps before a refused `{==}` rewrite with proven equalities, so its sides are as good as the law's.
 */
export function disproofOf(law: BendLaw, arm: Arm, outcome: BendOutcome): Disproof | undefined {
  if (outcome.kind !== "mismatch" || !neverEqual(outcome.expected, outcome.observed)) return undefined;
  const holds = (name: string): boolean => outcome.context.some((c) => c.name === name && HOLDS.test(c.type));
  if (!toldTo(law).every(holds)) return undefined;
  const values = valuesIn(arm);
  const when = law.params.flatMap(({ name }) => {
    const value = values.get(name);
    return value ? [{ param: name, value: showTerm(value) }] : [];
  });
  return { when, left: outcome.expected, right: outcome.observed };
}
