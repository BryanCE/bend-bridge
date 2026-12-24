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
import { contextOf } from "./search/context.ts";
import type { ProofChecker } from "./proof-checker.ts";
import { reuseEarlier } from "./search/earlier.ts";
import { searchFor, type Refuted } from "./search/passes.ts";
import { shapesOf } from "./search/shapes.ts";
import { lastOutput, unproven, withoutUnused } from "./search/turns.ts";

/**
 * How a proof goes. `method` is induction when an arm uses the law on a smaller value, cases when it splits and no arm does, else
 * computation. `on` has the law's parameters it splits, in the order the law declares them, each before the fields of it that are
 * split because a goal or a condition waited on them (`account`, `account.suspended`). `uses` has the lemmas and laws it rewrites with, as the proof
 * names them (`N.<lemma>`, `L.<law>`), in the order it first does.
 */
export type How = { readonly method: "computation" | "cases" | "induction"; readonly on: readonly string[]; readonly uses: readonly string[] };

/**
 * A proof bend-bridge found: the law, how the proof goes, and its body as Bend lines indented under the def. The
 * body calls every law, its own included, as `L.<law>`: every file a proof is checked in names them so.
 * `helps` is there when the search stated the law itself, and is the law it was stated for: such a
 * helper isn't one of the developer's laws, and the statements file needs it too.
 */
export type FoundProof = { readonly law: BendLaw; readonly body: readonly string[]; readonly how: How; readonly helps?: BendLaw };

/**
 * A case that makes a law false: what each parameter the search split is there, in the order the law declares them, and the two
 * sides, which are unequal for every value of the variables left. All as Bend prints them. `when` is empty for a law whose sides
 * are unequal with no split.
 */
export type Disproof = { readonly when: readonly { readonly param: string; readonly value: string }[]; readonly left: string; readonly right: string };

/**
 * A {@link Disproof} and what shows it: the proof whose refusal gave the case, with every arm but that one left open, and the proven laws it was checked over, which it may name.
 * The checker only gives a hint, so the installed Bend must refuse the same proof before a build calls the law false.
 */
export type Refutation = Disproof & { readonly body: readonly string[]; readonly proven: readonly FoundProof[] };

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
