/**
 * The order of a search: its rounds, each a pass over the laws still open, in the order the laws are given.
 *
 * @module
 */
import type { Context } from "./context.ts";
import type { Helper } from "./helper-laws.ts";
import type { Refuted } from "./input.ts";
import { help, helpersFor, lastHelpersFor, moreHelpersFor, prove, tableHelpersFor, type Unproven } from "./turns.ts";

/** The laws left after a round, those it showed false, and whether it found a proof. */
type Passed = { readonly isFound: boolean; readonly open: readonly Unproven[]; readonly refuted: readonly Refuted[] };

/** A pass over the open laws. */
type Round = (context: Context, open: readonly Unproven[]) => Promise<Passed>;

/** Each law has a turn, one that splits further when `deeper`. */
const turns = (deeper: boolean): Round => async (context, open) => {
  const left: Unproven[] = [];
  const refuted: Refuted[] = [];
  let isFound = false;
  for (const law of open) {
    const said = await prove(context, law, deeper);
    if (said === true) isFound = true;
    else if (said === false) left.push(law);
    else refuted.push({ law: law.law, ...said });
  }
  return { isFound, open: left, refuted };
};

/** Each law gets the helper laws `helpers` gives for it, until one is found. One that has got to its last round gets those of that alone: they are every kind there is. */
const helpBy = (helpers: (context: Context, open: Unproven) => Iterable<Helper> | AsyncIterable<Helper>, isLast = false): Round => async (context, open) => {
  for (const law of open.filter((at) => isLast || !at.isLast)) if (await help(context, law, helpers(context, law))) return { isFound: true, open, refuted: [] };
  return { isFound: false, open, refuted: [] };
};

/** The rounds, cheapest first. One that finds a proof starts them again from the first, as every law left may use it; the search ends when none does. */
const ROUNDS: readonly Round[] = [
  turns(false),
  helpBy(helpersFor),
  turns(true),
  helpBy(lastHelpersFor),
  helpBy((_, open) => tableHelpersFor(open)),
  helpBy(moreHelpersFor, true),
];

/** Give the laws in `open` the {@link ROUNDS} until none finds a proof: those still open, and the ones shown false. */
export async function searchFor(context: Context, open: readonly Unproven[]): Promise<Omit<Passed, "isFound">> {
  const refuted: Refuted[] = [];
  let left = open;
  for (let round = 0; round < ROUNDS.length;) {
    const passed = await ROUNDS[round]?.(context, left);
    if (!passed) break;
    left = passed.open;
    refuted.push(...passed.refuted);
    round = passed.isFound ? 0 : round + 1;
  }
  return { open: left, refuted };
}
