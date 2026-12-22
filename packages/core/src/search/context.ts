/**
 * What the steps of one search share: Bend, the attempts a law gets, the lemmas, and the proofs found so far.
 *
 * @module
 */
import { readBendOutcome } from "../bend-failure.ts";
import { readTerm, type Lemma } from "../bend-read.ts";
import { printExpr, type BendLaw } from "../bend-term.ts";
import { TRANSLATION_ALIASES } from "../emit-translation.ts";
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

/** What one search has learned so far. A turn has its own copy, put back when the turn is taken. */
type Learned = {
  /** The proofs found so far. */
  readonly found: FoundProof[];
  /** The laws found so far that a goal may be rewritten with. */
  readonly facts: Fact[];
  /** The claims of the helper laws tried so far, for any law. */
  readonly stated: Set<string>;
  /** The types Bend printed that may depend on what is found or on the law asked about, by both names. */
  readonly printed: Map<string, Promise<string | undefined>>;
};

/** One search, or one turn of it. `found` and `facts` grow as proofs are kept. */
export type Context = Pick<SearchInput, "accepts" | "limit"> & Omit<Learned, "found" | "facts" | "printed"> & {
  readonly ways: Ways;
  /** The lemmas the search was given. */
  readonly known: readonly Fact[];
  readonly found: readonly FoundProof[];
  readonly facts: readonly Fact[];
  readonly typeOf: TypeOf;
  /** Add a proof Bend accepted. */
  readonly keep: (proof: FoundProof) => void;
  /** A copy for one turn: nothing the turn learns is here until `take` puts it back. Once `isStopped`, its next check rejects instead. */
  readonly turn: (isStopped: () => boolean) => Turn;
};

/** One turn's copy of a {@link Context}. */
type Turn = { readonly context: Context; readonly take: () => void };

/** The name of a def or a lemma of a library or of the translated module: Bend prints the same type for it in every file, whatever is found. */
const isShared = (name: string): boolean => /^[\w.]+$/.test(name) && !name.startsWith(`${TRANSLATION_ALIASES.laws}.`);

/** Has Bend print types: a name alone as a proof is refused with its type. Each is printed once: a shared one for the whole search, by `always`, as no turn's end may leave it unprinted, any other for the turn, `own`. `found` holds the proofs found so far. */
function printerOf(accepts: SearchInput["accepts"], always: SearchInput["accepts"], library: Learned["printed"], { found, printed: own }: Learned): TypeOf {
  const print = async (check: SearchInput["accepts"], name: string, law: BendLaw, proven: readonly FoundProof[]): Promise<string | undefined> => {
    const outcome = readBendOutcome((await check(law, [`  ${name}`], proven)) ?? "");
    return outcome.kind === "wrong-proof" ? outcome.observed : undefined;
  };
  return (name, law) => {
    const [cache, key, proven] = isShared(name) ? [library, name, []] : [own, `${law.name}: ${name}`, found];
    const known = cache.get(key) ?? print(isShared(name) ? always : accepts, name, law, proven);
    cache.set(key, known);
    return known;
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
export function contextOf({ accepts: check, limit, decls, lemmas }: SearchInput): Context {
  const ways = waysToSplit(decls);
  const known = lemmas.map(lemmaFact);
  const library: Learned["printed"] = new Map();
  const over = (learned: Learned, isStopped: () => boolean): Context => {
    const accepts: SearchInput["accepts"] = async (law, body, proven) => {
      if (isStopped()) throw new StoppedTurn();
      return check(law, body, proven);
    };
    const { found, facts, stated, printed } = learned;
    return {
      accepts, limit, ways, known, found, facts, stated,
      typeOf: printerOf(accepts, check, library, learned),
      keep: (proof) => {
        found.push(proof);
        facts.push(...factOf(proof));
      },
      turn: (stopped) => {
        const own: Learned = { found: [...found], facts: [...facts], stated: new Set(stated), printed: new Map(printed) };
        const start = { found: found.length, facts: facts.length };
        const take = (): void => {
          found.push(...own.found.slice(start.found));
          facts.push(...own.facts.slice(start.facts));
          for (const claim of own.stated) stated.add(claim);
          for (const [name, type] of own.printed) printed.set(name, type);
        };
        return { context: over(own, stopped), take };
      },
    };
  };
  return over({ found: [], facts: [], stated: new Set(), printed: new Map() }, () => false);
}

/** Thrown where a turn whose result is dropped would check another candidate. */
class StoppedTurn extends Error {
  override readonly name = "StoppedTurn";
}
