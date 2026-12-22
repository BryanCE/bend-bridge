/**
 * What the steps of one search share: Bend, the attempts a law gets, the lemmas, and the proofs found so far.
 *
 * @module
 */
import { readBendOutcome } from "../bend-failure.ts";
import { readTerm, type Lemma } from "../bend-read.ts";
import { printExpr, type BendLaw } from "../bend-term.ts";
import type { FoundProof, SearchInput } from "../find-proof.ts";
import { isAboutCondition, provenName } from "./candidate.ts";
import { claimOf, type SplitResult } from "./helper-laws.ts";
import { waysToSplit, type Ways } from "./shapes.ts";
import { namesIn, resultOf } from "./terms.ts";

/**
 * What a goal may be rewritten with: a lemma or a found law, at any place its left side is, or a found helper law stated for
 * a goal, which rewrites only a goal it would be stated for again. `claim` is that law's {@link claimOf}. An `implication` is a lemma that
 * needs facts, which rewrites only a goal it proves from the facts in hand.
 */
export type Fact = { readonly kind: "lemma"; readonly lemma: Lemma } | { readonly kind: "stated"; readonly name: string; readonly claim: string } | { readonly kind: "implication"; readonly name: string };

/** `lemma` as a fact. One whose left side lacks a parameter needs a fact for it: a value alone can't be missing, as nothing would say what it is. */
function lemmaFact(lemma: Lemma): Fact {
  const named = namesIn(lemma.lhs);
  return lemma.params.every((name) => named.has(name)) ? { kind: "lemma", lemma } : { kind: "implication", name: lemma.name };
}

/** The type of a def or a law as Bend prints it, asked for in a file about `law`, once it has; undefined when Bend prints none. */
type TypeOf = (name: string, law: BendLaw) => Promise<string | undefined>;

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
  return async (name, law) => {
    if (!printed.has(name)) {
      const outcome = readBendOutcome((await accepts(law, [`  ${name}`], found)) ?? "");
      printed.set(name, outcome.kind === "wrong-proof" ? outcome.observed : undefined);
    }
    return printed.get(name);
  };
}

/** A proven law as a fact later laws may rewrite with; none for a law with conditions, which holds only where they do. */
function factOf({ law, helps }: FoundProof): readonly Fact[] {
  if (law.given.length > 0) return [];
  const name = provenName(law);
  const stated: readonly Fact[] = helps ? [{ kind: "stated", name, claim: claimOf(law) }] : [];
  // A helper law about a condition holds where it is told what that equals, and one about `&&`, `||` and `!` is over Bools alone. One about a loop splits its rounds, never a Bool.
  if (helps && (isAboutCondition(law) || law.params.every((p) => p.type === "Bool"))) return stated;
  const lhs = readTerm(printExpr(law.lhs));
  const rhs = readTerm(printExpr(law.rhs));
  return lhs && rhs ? [...stated, { kind: "lemma", lemma: { name, params: law.params.map((p) => p.name), lhs, rhs, type: law.type } }] : stated;
}

/** What each call in the goals of `law` gives, where a proof can split it. */
export const splitResultFor = ({ typeOf, ways }: Context, law: BendLaw): SplitResult => async (at) => {
  const gives = await resultOf(at, (fn) => typeOf(fn, law));
  const patterns = gives === undefined ? undefined : ways.choices(gives);
  return gives !== undefined && patterns && patterns.length > 1 ? { gives, patterns } : undefined;
};

/** A search over `input` that has found nothing yet. */
export function contextOf(input: SearchInput): Context {
  const { accepts, limit, decls, lemmas } = input;
  const found: FoundProof[] = [];
  const facts: Fact[] = [];
  return {
    accepts,
    limit,
    ways: waysToSplit(decls),
    known: lemmas.map(lemmaFact),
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
