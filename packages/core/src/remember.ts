/**
 * Pure work done once: what a function gives is kept, and given again for the same input.
 *
 * @module
 */

/** `work`, done once for each object it is asked about. What it gives is kept as long as that object is. */
export function oncePer<On extends object, Made>(work: (on: On) => Made): (on: On) => Made {
  const known = new WeakMap<On, { readonly made: Made }>();
  return (on) => {
    const before = known.get(on);
    if (before) return before.made;
    const made = work(on);
    known.set(on, { made });
    return made;
  };
}

/** The most texts {@link oncePerText} keeps. */
const MOST_TEXTS = 20_000;

/** `work`, done once for each text it is asked about. It forgets them all once it holds {@link MOST_TEXTS}, so a long run doesn't grow without end. */
export function oncePerText<Made>(work: (text: string) => Made): (text: string) => Made {
  const known = new Map<string, { readonly made: Made }>();
  return (text) => {
    const before = known.get(text);
    if (before) return before.made;
    const made = work(text);
    if (known.size >= MOST_TEXTS) known.clear();
    known.set(text, { made });
    return made;
  };
}
