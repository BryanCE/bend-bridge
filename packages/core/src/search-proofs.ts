/**
 * The proof step of a translation, on the files a build wrote: find a proof of each law the developer's own file doesn't prove,
 * and have the installed Bend confirm every law the search calls false. The gate (`proveLaws`) then checks what was found.
 *
 * @module
 */
import type { BendDef, BendLaw } from "./bend-term.ts";
import { TRANSLATION_ALIASES } from "./bend-libraries.ts";
import type { Lemma } from "./bend-read.ts";
import { scanBend } from "./bend-source.ts";
import { readFoundProofs } from "./emit-translation.ts";
import { findProofs } from "./find-proof.ts";
import type { FoundProof } from "./proof.ts";
import type { Decl } from "./ir.ts";
import type { ProofChecker } from "./proof-checker.ts";
import { rolesOf, type Search } from "./search/input.ts";
import type { Files } from "./workspace.ts";

/** The most candidate proofs tried for one law in one turn. */
const ATTEMPTS = 40;

/** What the search is given. */
export type ProofSearch = {
  readonly files: Files;
  /** The proofs the last build found, and the developer's own. Either file may be missing. */
  readonly found: string;
  readonly proofs: string;
  readonly laws: readonly BendLaw[];
  /** The defs of the translated module, those of the laws' sides too. */
  readonly defs: readonly BendDef[];
  readonly decls: ReadonlyMap<string, Decl>;
  readonly lemmas: readonly Lemma[];
  readonly checker: ProofChecker;
  /** The installed Bend, which confirms what `checker` calls false. The two may be the same. */
  readonly installed: ProofChecker;
};

/** `owned` counts the laws the developer's own file proves, and `own` is whether there is one. `doubted` are the laws `checker` called false and the installed Bend didn't: they are among the open. */
export type Searched = Search & { readonly owned: number; readonly own: boolean; readonly doubted: readonly string[] };

/** The laws a proofs file proves, by name. */
const provenBy = (proofs: string | undefined): ReadonlySet<string> => new Set(scanBend(proofs ?? "").flatMap((item) => (item.kind === "def" ? [item.name] : [])));

export async function searchProofs({ files, found, proofs, laws, defs, decls, lemmas, checker, installed }: ProofSearch): Promise<Searched> {
  const own = files.read(proofs);
  const owned = provenBy(own);
  const unowned = laws.filter((l) => !owned.has(`${TRANSLATION_ALIASES.laws}.${l.name}`));
  const search = await findProofs({ laws: unowned, decls, lemmas, earlier: readFoundProofs(files.read(found) ?? ""), checker, roles: rolesOf(defs), limit: ATTEMPTS });
  const judged = await Promise.all(search.refuted.map(async (r) => ({ ...r, ...(await confirmed(installed, r)) })));
  const doubted = judged.filter((r) => !r.isFalse);
  return {
    ...search,
    refuted: judged.filter((r) => r.isFalse),
    open: [...search.open, ...doubted.map(({ law, output }) => ({ law, output }))],
    owned: laws.length - unowned.length,
    own: own !== undefined,
    doubted: doubted.map(({ law }) => law.name),
  };
}

/** Whether the installed Bend refuses the same proof with the same two sides, which can never be equal: only then is the law false. */
async function confirmed(installed: ProofChecker, { law, body, proven, left, right }: Search["refuted"][number]): Promise<{ readonly isFalse: boolean; readonly output: string }> {
  const answer = await installed.check(law, body, proven);
  if (answer.kind === "accepted") return { isFalse: false, output: "ALL PROOFS CHECK" };
  const { outcome, output } = answer;
  return { isFalse: outcome.kind === "mismatch" && outcome.expected === left && outcome.observed === right, output };
}

/** The laws among `found` that the search stated itself. The statements file holds them beside the developer's. */
export const helperLaws = (found: readonly FoundProof[]): readonly BendLaw[] => found.flatMap(({ law, helps }) => (helps ? [law] : []));
