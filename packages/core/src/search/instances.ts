/**
 * What a lemma is about at the place it rewrites: the equality it is for the values its parameters have there.
 *
 * @module
 */
import { showTerm, substitute, valuesAt, withValues, type Lemma, type Term } from "../bend-read.ts";

/** The equality `lemma` is at the first place in `x` its left side is, with no parameters; undefined where it is nowhere. */
export function instanceIn(lemma: Lemma, x: Term): Lemma | undefined {
  const values = valuesAt(lemma, x);
  return values && {
    name: `${lemma.name}(${[...values.values()].map(showTerm).join(", ")})`, params: [],
    lhs: substitute(lemma.lhs, values), rhs: substitute(lemma.rhs, values), type: withValues(lemma.type, values),
  };
}
