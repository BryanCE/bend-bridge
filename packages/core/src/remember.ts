/**
 * Pure work done once: what a function gives is kept, and given again for the same input. So `work` may read nothing but that input, and the input may never change:
 * a list that grows is no key.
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

/**
 * `work`, done once for each two objects it is asked about together, such as a function and the types it is read with. What it gives is kept as long as both are.
 * Ask with the object that comes with many others second: the answers are kept by that one first.
 */
export function oncePerPair<On extends object, With extends object, Made>(work: (on: On, other: With) => Made): (on: On, other: With) => Made {
  const by = oncePer((other: With) => oncePer((on: On) => work(on, other)));
  return (on, other) => by(other)(on);
}

/** The most texts {@link oncePerText} keeps. */
const MOST_TEXTS = 2000;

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
