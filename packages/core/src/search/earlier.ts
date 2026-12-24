/**
 * Earlier proofs: what the last search found, checked again before anything is searched for.
 *
 * @module
 */
import type { BendLaw } from "../bend-term.ts";
import type { SearchInput } from "../find-proof.ts";
import type { FoundProof } from "../proof.ts";
import { provenName } from "./candidate.ts";
import { statementOf, type Context } from "./context.ts";
import { claimOf } from "./helper-laws.ts";

/** The proofs of `earlier` to try for `laws`, in order: those of a law that still says the same, and of the helper laws stated for one, found or still open. Each is about the law as it is in `laws`. A law given since then may have the name of a helper law, which goes. */
function earlierFor({ laws, earlier }: SearchInput, given: ReadonlySet<string>): readonly FoundProof[] {
  const now = new Map(laws.map((law) => [statementOf(law), law]));
  return [...earlier.values()].flatMap((proof): FoundProof[] => {
    const law = now.get(statementOf(proof.helps ?? proof.law));
    if (!law || (proof.helps && given.has(proof.law.name))) return [];
    return [proof.helps ? { ...proof, helps: law } : { ...proof, law }];
  });
}

/** `proofs` without the one at `at` and those that use it, straight or through another. */
function without(proofs: readonly FoundProof[], at: number): readonly FoundProof[] {
  const gone = new Set<string>();
  return proofs.filter(({ law, how }, i) => {
    const isGone = i === at || how.uses.some((name) => gone.has(name));
    if (isGone) gone.add(provenName(law));
    return !isGone;
  });
}

/**
 * Those of `proofs` that still hold, each after the laws it uses. All are checked as one: the last, over the others. Where Bend refuses that, the one it names is the first that
 * doesn't hold, as it checks them in order; where it names none, that one is found by halves.
 */
async function holding(check: SearchInput["checker"]["check"], proofs: readonly FoundProof[]): Promise<readonly FoundProof[]> {
  /** Bend's refusal of the first `n` proofs; undefined when all of them hold. */
  const refusalOf = async (n: number) => {
    const last = proofs[n - 1];
    const answer = last && (await check(last.law, last.body, proofs.slice(0, n - 1)));
    return answer?.kind === "refused" ? answer.outcome : undefined;
  };
  const outcome = await refusalOf(proofs.length);
  if (!outcome) return proofs;
  let bad = "def" in outcome ? proofs.findIndex(({ law }) => provenName(law) === outcome.def) : -1;
  if (bad < 0) {
    let [good, refused] = [0, proofs.length];
    while (refused - good > 1) {
      const half = Math.floor((good + refused) / 2);
      if (await refusalOf(half)) refused = half;
      else good = half;
    }
    bad = refused - 1;
  }
  return holding(check, without(proofs, bad));
}

/** Keep each earlier proof Bend still accepts; the developer's laws that have theirs. */
export async function reuseEarlier(input: SearchInput, { given, stated, keep }: Context): Promise<ReadonlySet<BendLaw>> {
  const reused = new Set<BendLaw>();
  for (const proof of await holding(input.checker.check, earlierFor(input, given))) {
    keep(proof);
    if (proof.helps) stated.add(claimOf(proof.law));
    else reused.add(proof.law);
  }
  return reused;
}
