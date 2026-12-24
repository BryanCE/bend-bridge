/**
 * The proof search: candidate proofs of a law, in a fixed order, until Bend accepts one. Nothing
 * here is trusted: every candidate is a Bend def, and Bend's checker decides.
 *
 * Pure: the caller gives the checker, which may take time, and writes the files. Each step is a file under `search/`.
 *
 * @module
 */
import type { BendLaw } from "./bend-term.ts";
import { contextOf } from "./search/context.ts";
import { reuseEarlier } from "./search/earlier.ts";
import type { Search, SearchInput } from "./search/input.ts";
import { searchFor } from "./search/passes.ts";
import { shapesOf } from "./search/shapes.ts";
import { lastOutput, unproven, withoutUnused } from "./search/turns.ts";

/**
 * Try to prove each law.
 *
 * The proofs in `earlier` that still hold are kept. Then the laws left go through the rounds of `search/passes.ts`, one law at a time, until a whole go over them finds nothing. The order is in tables, each beside the code that follows it:
 * - which rounds, and what starts them again: `ROUNDS` in `search/passes.ts`
 * - what a turn may rewrite with: the passes of `prove` in `search/turns.ts`
 * - what a proof splits: `shapesOf` in `search/shapes.ts`, simplest first
 * - how an arm may end: `endingsOf` and `rewritesWith` in `search/endings.ts`
 * - which helper laws are stated for a goal: `helpersFor`, `lastHelpersFor`, `tableHelpersFor` and `moreHelpersFor` in `search/turns.ts`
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
