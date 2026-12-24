/**
 * What a proof search says of a law: the proof it found, or the case that makes the law false.
 *
 * @module
 */
import type { BendLaw } from "./bend-term.ts";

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
