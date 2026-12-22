/**
 * Passes: the open laws' turns side by side, each on its own copy of what the search has learned, and which results are taken.
 *
 * @module
 */
import type { BendLaw } from "../bend-term.ts";
import type { Disproof } from "../find-proof.ts";
import type { Context } from "./context.ts";
import type { Helper } from "./helper-laws.ts";
import { help, prove, type Unproven } from "./turns.ts";

/** What one law's turn came to: what `said` it, the law as the turn left it, and how to put back what it learned. */
type Turned<Said> = { readonly said: Said; readonly after: Unproven; readonly take: () => void };

/** `turn` for `open`, on copies of both: what it changes is put back by `take`, and is in `after`. */
async function turned<Said>(context: Context, open: Unproven, turn: (context: Context, open: Unproven) => Promise<Said>, isStopped: () => boolean): Promise<Turned<Said>> {
  const own = context.turn(isStopped);
  const after: Unproven = { ...open, answers: new Map(open.answers) };
  const said = await turn(own.context, after);
  return { said, after, take: own.take };
}

/** A pass over the open laws: those still open, and the ones shown false, in the laws' order. */
export type Passed = { readonly open: readonly Unproven[]; readonly refuted: readonly ({ readonly law: BendLaw } & Disproof)[] };

/** Give each of `open` a turn, one that splits further when `deeper`, all at once. A law found, or shown false, is settled; one that isn't keeps what its turn learned only where no law before it was found. */
export async function turnsFor(context: Context, open: readonly Unproven[], deeper: boolean): Promise<Passed> {
  const turns = await Promise.all(open.map((o) => turned(context, o, (own, law) => prove(own, law, deeper), () => false)));
  const left: Unproven[] = [];
  const refuted: ({ readonly law: BendLaw } & Disproof)[] = [];
  let isFirst = true;
  for (const [i, { said, after, take }] of turns.entries()) {
    const before = open[i] ?? after;
    if (said === true) {
      take();
      isFirst = false;
    } else if (said !== false) refuted.push({ law: before.law, ...said });
    else if (isFirst) {
      take();
      left.push(after);
    } else left.push(before);
  }
  return { open: left, refuted };
}

/** Try the helper laws `helpers` gives for each of `open`, all at once, up to the first law, in order, for which one is found: whether there is one, and the laws after it. Those after it are as they were. */
export async function helpFor(context: Context, open: readonly Unproven[], helpers: (context: Context, open: Unproven) => Iterable<Helper> | AsyncIterable<Helper>): Promise<{ readonly isHelped: boolean; readonly open: readonly Unproven[] }> {
  let isStopped = false;
  const turns = open.map((o) => turned(context, o, (own, law) => help(own, law, helpers(own, law)), () => isStopped));
  // One that is stopped rejects, and nothing waits for it.
  for (const turn of turns) turn.catch(() => undefined);
  const after = [...open];
  try {
    for (const [i, turn] of turns.entries()) {
      const { said, after: law, take } = await turn;
      take();
      after[i] = law;
      if (said) return { isHelped: true, open: after };
    }
    return { isHelped: false, open: after };
  } finally {
    isStopped = true;
  }
}
