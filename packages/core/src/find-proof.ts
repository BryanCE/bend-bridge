/**
 * The proof search: candidate proofs of a law, in a fixed order, until Bend accepts one. Nothing
 * here is trusted: every candidate is a Bend def, and Bend's checker decides.
 *
 * Pure: the caller gives the checker, which may take time, and writes the files. Each step is a file under `search/`.
 *
 * @module
 */
import type { Lemma } from "./bend-read.ts";
import type { BendLaw } from "./bend-term.ts";
import type { Decl } from "./ir.ts";
import type { FoundProof, Refutation } from "./proof.ts";
import { contextOf } from "./search/context.ts";
import type { ProofChecker } from "./proof-checker.ts";
import { reuseEarlier } from "./search/earlier.ts";
import { searchFor, type Refuted } from "./search/passes.ts";
import { shapesOf } from "./search/shapes.ts";
import { lastOutput, unproven, withoutUnused } from "./search/turns.ts";

/**
 * What a search returns: the proofs found, each after the laws it uses, how many of the laws it was given have the proof from an
 * earlier search, the laws that are false, each with a case that shows it, and the laws still open, each with Bend's output for its
 * last attempt. `found` has the helper laws proven for a law still open too: given back as `earlier`, the next search goes on from them.
 */
export type Search = {
  readonly found: readonly FoundProof[];
  readonly reused: number;
  readonly refuted: readonly Refuted[];
  readonly open: readonly { readonly law: BendLaw; readonly output: string }[];
};

/** What a search is given. */
export type SearchInput = {
  readonly laws: readonly BendLaw[];
  readonly decls: ReadonlyMap<string, Decl>;
  /** Facts the search may rewrite with, as `lemmasOf` reads them, each named the way an attempt file refers to it. */
  readonly lemmas: readonly Lemma[];
  /** The proofs an earlier search found, by law name, each after the laws it uses; empty when there are none. Bend checks each again. */
  readonly earlier: ReadonlyMap<string, FoundProof>;
  /** Bend's answers about one proof at a time. A proof may use the laws it is checked over, and the law itself, as `L.<law>`. */
  readonly checker: Pick<ProofChecker, "check" | "goals" | "typeOf">;
  /** The most tries for one law in one turn. A try is an ending for every arm of a proof, so that a law with more cases has as many for each. */
  readonly limit: number;
};

/**
 * Try to prove each law.
 *
 * The proofs in `earlier` that still hold are kept. Then the laws left go through the rounds of `search/passes.ts`, one law at a time, until a whole go over them finds nothing. The order is in tables, each beside the code that follows it:
 * - which rounds, and what starts them again: `ROUNDS` in `search/passes.ts`
 * - what a turn may rewrite with: the passes of `prove` in `search/turns.ts`
 * - what a proof splits: `shapesOf` in `search/shapes.ts`, simplest first
 * - how an arm may end: `endingsOf` and `rewritesWith` in `search/endings.ts`
 * - which helper laws are stated for a goal: `helpersFor` and `lastHelpersFor` in `search/turns.ts`
 *
 * A search ends: a turn has `limit` tries, a law has a few helper laws, and only a proof found starts the rounds again.
 */
export async function findProofs(input: SearchInput): Promise<Search> {
  const context = contextOf(input);
  const reused = await reuseEarlier(input, context);
  const { open, refuted } = await searchFor(context, input.laws.filter((law) => !reused.has(law)).map((law) => unproven(context, law, shapesOf(law, context.ways))));
  const left: { readonly law: BendLaw; readonly output: string }[] = [];
  for (const one of open) left.push({ law: one.law, output: await lastOutput(context, one) });
  return { found: withoutUnused(context.found, new Set(open.map((one) => one.law))), reused: reused.size, refuted, open: left };
}
