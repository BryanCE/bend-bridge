/**
 * What the steps of one search share: Bend, the attempts a law gets, the lemmas, and the proofs found so far.
 *
 * @module
 */
import { readBendOutcome } from "../bend-failure.ts";
import { readTerm, type Lemma } from "../bend-read.ts";
import { printExpr, type BendLaw } from "../bend-term.ts";
import type { FoundProof, SearchInput } from "../find-proof.ts";
import { isEquation, provenName } from "./candidate.ts";
import { claimOf } from "./helper-laws.ts";
import { waysToSplit, type Ways } from "./shapes.ts";

/**
 * What a goal may be rewritten with: a lemma or a found law, at any place its left side is, or a found helper law stated for
 * a goal, which rewrites only a goal it would be stated for again. `claim` is that law's {@link claimOf}.
 */
export type Fact = { readonly kind: "lemma"; readonly lemma: Lemma } | { readonly kind: "stated"; readonly name: string; readonly claim: string };

/** The type of a def or a law as Bend prints it, asked for in a file about `law`; undefined when Bend prints none. */
type TypeOf = (name: string, law: BendLaw) => string | undefined;

/** One search. `found` and `facts` grow as proofs are kept. */
export type Context = Pick<SearchInput, "accepts" | "limit"> & {
  readonly ways: Ways;
  /** The lemmas the search was given. */
  readonly known: readonly Fact[];
  /** The proofs found so far. */
  readonly found: readonly FoundProof[];
  /** The laws found so far that a goal may be rewritten with. */
  readonly facts: readonly Fact[];
  /** The claims of the helper laws tried so far, for any law. */
  readonly stated: Set<string>;
  readonly typeOf: TypeOf;
  /** Add a proof Bend accepted. */
  readonly keep: (proof: FoundProof) => void;
};

/** Has Bend print types: a name alone as a proof is refused with its type. Each is printed once. `found` holds the proofs found so far. */
function printerOf({ accepts }: SearchInput, found: readonly FoundProof[]): TypeOf {
  const printed = new Map<string, string | undefined>();
  return (name, law) => {
    if (!printed.has(name)) {
      const outcome = readBendOutcome(accepts(law, [`  ${name}`], found) ?? "");
      printed.set(name, outcome.kind === "wrong-proof" ? outcome.observed : undefined);
    }
    return printed.get(name);
  };
}

/** A proven law as a fact later laws may rewrite with; none for a law with conditions, which holds only where they do. */
function factOf({ law, helps }: FoundProof): readonly Fact[] {
  if (law.given.length > 0) return [];
  const name = provenName(law);
  // A helper law about a condition is told what it equals, and one about `&&`, `||` and `!` is over Bools alone. One about a loop splits its rounds, never a Bool.
  if (helps && (law.params.some(isEquation) || law.params.every((p) => p.type === "Bool"))) return [{ kind: "stated", name, claim: claimOf(law) }];
  const lhs = readTerm(printExpr(law.lhs));
  const rhs = readTerm(printExpr(law.rhs));
  return lhs && rhs ? [{ kind: "lemma", lemma: { name, params: law.params.map((p) => p.name), lhs, rhs, type: law.type } }] : [];
}

/** A search over `input` that has found nothing yet. */
export function contextOf(input: SearchInput): Context {
  const { accepts, limit, decls, lemmas } = input;
  const found: FoundProof[] = [];
  const facts: Fact[] = [];
  return {
    accepts,
    limit,
    ways: waysToSplit(decls),
    known: lemmas.map((lemma) => ({ kind: "lemma", lemma })),
    found,
    facts,
    stated: new Set(),
    typeOf: printerOf(input, found),
    keep: (proof) => {
      found.push(proof);
      facts.push(...factOf(proof));
    },
  };
}
