/**
 * Earlier proofs: what the last search found, tried again before anything is searched for.
 *
 * @module
 */
import { printLaw, type BendLaw } from "../bend-term.ts";
import type { FoundProof, SearchInput } from "../find-proof.ts";
import type { Context } from "./context.ts";
import { claimOf } from "./helper-laws.ts";

/** What a law says, as text: its name, parameters, conditions and claim, without its doc. */
const statementOf = (law: BendLaw): string => printLaw({ ...law, doc: [] }).join("\n");

/** The proofs of `earlier` to try for `laws`, in order: those of a law that still says the same, and of the helper laws stated for one. Each is about the law as it is in `laws`. */
function earlierFor({ laws, earlier }: SearchInput): readonly FoundProof[] {
  const same = new Map(laws.flatMap((law) => {
    const last = earlier.get(law.name);
    return last && statementOf(last.law) === statementOf(law) ? [[law.name, law] as const] : [];
  }));
  return [...earlier.values()].flatMap((proof): FoundProof[] => {
    const law = same.get((proof.helps ?? proof.law).name);
    if (!law) return [];
    return [proof.helps ? { ...proof, helps: law } : { ...proof, law }];
  });
}

/** Keep each earlier proof Bend still accepts, one attempt each; the developer's laws that have theirs. */
export async function reuseEarlier(input: SearchInput, { accepts, found, stated, keep }: Context): Promise<ReadonlySet<BendLaw>> {
  const reused = new Set<BendLaw>();
  for (const proof of earlierFor(input)) {
    if ((await accepts(proof.law, proof.body, found)) !== undefined) continue;
    keep(proof);
    if (proof.helps) stated.add(claimOf(proof.law));
    else reused.add(proof.law);
  }
  return reused;
}
