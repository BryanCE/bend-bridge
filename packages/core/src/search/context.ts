/**
 * What the steps of one search share: the checker and what it answered, the tries a law gets, the lemmas, and the proofs found so far.
 *
 * @module
 */
import { readTerm, type Lemma } from "../bend-read.ts";
import { TRANSLATION_ALIASES } from "../bend-libraries.ts";
import { printExpr, printLaw, type BendLaw } from "../bend-term.ts";
import type { SearchInput } from "../find-proof.ts";
import type { FoundProof } from "../proof.ts";
import type { CheckAnswer, GoalsAnswer } from "../proof-checker.ts";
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

/** The type of a def, a law or a proof as Bend prints it, for a proof of `law`; undefined when there is none. */
type TypeOf = (name: string, law: BendLaw) => Promise<string | undefined>;

/** An answer, and whether the checker had to be asked: what it said before costs nothing. */
type Told<Answer> = { readonly answer: Answer; readonly isNew: boolean };

/** One search. `found` and `facts` grow as proofs are kept. */
export type Context = Pick<SearchInput, "limit"> & {
  readonly ways: Ways;
  /** The lemmas the search was given. */
  readonly known: readonly Fact[];
  /** The proofs found so far. */
  readonly found: readonly FoundProof[];
  /** The laws found so far that a goal may be rewritten with. */
  readonly facts: readonly Fact[];
  /** The claims of the helper laws tried so far, for any law. */
  readonly stated: Set<string>;
  /** The names of the laws the search was given, which no helper law may have. */
  readonly given: ReadonlySet<string>;
  /** What the checker says of a whole proof of `law`, over the proofs found so far. */
  readonly check: (law: BendLaw, body: readonly string[]) => Promise<Told<CheckAnswer>>;
  /** What the checker says of a proof of `law` with arms left open, over the proofs found so far. */
  readonly goals: (law: BendLaw, body: readonly string[]) => Promise<Told<GoalsAnswer>>;
  readonly typeOf: TypeOf;
  /** Add a proof Bend accepted. */
  readonly keep: (proof: FoundProof) => void;
};

/** What a law says, as text: its name, parameters, conditions and claim, without its doc. */
export const statementOf = (law: BendLaw): string => printLaw({ ...law, doc: [] }).join("\n");

/** Every proven law a proof names, its own included. */
const NAMED_LAW = new RegExp(`(?<![\\w.])${TRANSLATION_ALIASES.laws}(?:\\.\\w+)+`, "g");

/** Asks `ask` about each proof once: an answer depends on what the law says, the proof, and what each proven law it names says. */
function remembering<Answer>(ask: (law: BendLaw, body: readonly string[], proven: readonly FoundProof[]) => Promise<Answer>, found: readonly FoundProof[]): (law: BendLaw, body: readonly string[]) => Promise<Told<Answer>> {
  const answers = new Map<string, Answer>();
  return async (law, body) => {
    const text = body.join("\n");
    const names = new Set(text.match(NAMED_LAW));
    const key = [statementOf(law), text, ...found.flatMap((p) => (names.has(provenName(p.law)) ? [statementOf(p.law)] : []))].join("\n\n");
    const known = answers.get(key);
    if (known !== undefined) return { answer: known, isNew: false };
    const answer = await ask(law, body, found);
    answers.set(key, answer);
    return { answer, isNew: true };
  };
}

/** Whether `term` is the name of a def, a lemma or a law, and no other term. */
const isName = (term: string): boolean => /^\w+(?:\.\w+)*$/.test(term);

/** Has Bend say types, each once. The checker knows that of a name; that of any other proof is in what it says where it isn't one of `law`. */
function typesFrom({ typeOf }: SearchInput["checker"], check: Context["check"], found: readonly FoundProof[]): TypeOf {
  const types = new Map<string, string | undefined>();
  return async (term, law) => {
    if (!isName(term)) {
      const { answer } = await check(law, [`  ${term}`]);
      return answer.kind === "refused" && answer.outcome.kind === "wrong-proof" ? answer.outcome.observed : undefined;
    }
    if (types.has(term)) return types.get(term);
    const type = await typeOf(term, found);
    types.set(term, type);
    return type;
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
export function contextOf({ laws, checker, limit, decls, lemmas }: SearchInput): Context {
  const found: FoundProof[] = [];
  const facts: Fact[] = [];
  const check = remembering(checker.check, found);
  return {
    limit, found, facts, check,
    ways: waysToSplit(decls),
    known: lemmas.map(lemmaFact),
    stated: new Set(),
    given: new Set(laws.map((law) => law.name)),
    goals: remembering(checker.goals, found),
    typeOf: typesFrom(checker, check, found),
    keep: (proof) => {
      found.push(proof);
      facts.push(...factOf(proof));
    },
  };
}
