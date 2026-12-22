/**
 * What a lemma is about at the place it rewrites: the values of its parameters there, and the equality it is for them.
 *
 * @module
 */
import { childrenOf, rewriteWith, showTerm, substitute, type Goal, type Lemma, type Side, type Term } from "../bend-read.ts";
import { termsIn, withValues } from "./terms.ts";

const ALL = "All";

/** Several terms as one, so that they are matched, or read back, together. */
export const all = (args: readonly Term[]): Term => ({ t: "ctor", ctor: ALL, args });

/** The value each parameter of `lemma` has at the first place of `side` of `goal` its left side is; undefined where it is nowhere. */
export function valuesFor(lemma: Omit<Lemma, "rhs">, goal: Goal, side: Side): ReadonlyMap<string, Term> | undefined {
  // Read as a rewrite to its own parameters, the lemma leaves their values where it was.
  const read = rewriteWith({ ...lemma, rhs: all(lemma.params.map((name) => ({ t: "var", name }))) }, goal, side);
  const place = read && [...termsIn(read.goal[side])].find((x) => x.t === "ctor" && x.ctor === ALL);
  return place && new Map(childrenOf(place).map((x, i) => [lemma.params[i] ?? "", x]));
}

/** The equality `lemma` is at that place, with no parameters. */
export function instanceFor(lemma: Lemma, goal: Goal, side: Side): Lemma | undefined {
  const values = valuesFor(lemma, goal, side);
  return values && {
    name: `${lemma.name}(${[...values.values()].map(showTerm).join(", ")})`, params: [],
    lhs: substitute(lemma.lhs, values), rhs: substitute(lemma.rhs, values), type: withValues(lemma.type, values),
  };
}
