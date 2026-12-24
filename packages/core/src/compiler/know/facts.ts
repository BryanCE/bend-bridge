/**
 * What the tests on a path show of the values they test. A fact is about a value by its {@link Key}, and holds on that path only.
 *
 * Every kind of fact goes through {@link both}, {@link either} and {@link areSame}, and nothing else looks inside. So a fact about numbers,
 * such as `a >= b`, is one more part of {@link Facts}, with its line in each of the three.
 *
 * @module
 */

/** What stands for one value: two that are computed the same way from the same values have the same key. What is inside an optional or an `either` where it is of case `tag` has the key {@link insideKey}. */
export type Key = string;

/** What is known on a path. A value with no key here can be anything its type and its name allow. */
export type Facts = {
  /** The cases a value can be, by its key. None has an empty list: no path has such a value. */
  readonly cases: ReadonlyMap<Key, readonly string[]>;
};

export const NO_FACTS: Facts = { cases: new Map() };

/** That the value of `key` is of case `tag`. */
export const isCase = (key: Key, tag: string): Facts => ({ cases: new Map([[key, [tag]]]) });

/** The key of what is inside the value of `key` where that is of case `tag`. */
export const insideKey = (key: Key, tag: string): Key => `${key}/${tag}`;

/** Whether `facts` show that nothing has the key `key`: it is of what is inside a value, and that value is of another case. */
const isOfNothing = (facts: Facts, key: Key): boolean => {
  const end = key.lastIndexOf("/");
  if (end < 0) return false;
  const around = key.slice(0, end);
  return facts.cases.get(around)?.includes(key.slice(end + 1)) === false || isOfNothing(facts, around);
};

/** What is known where all of `a` and all of `b` hold; undefined where the two can't, so that no path gets there. */
export const both = (a: Facts, b: Facts): Facts | undefined => {
  if (b.cases.size === 0) return a;
  if (a.cases.size === 0) return b;
  const cases = new Map(a.cases);
  for (const [key, tags] of b.cases) {
    const before = cases.get(key);
    const left = before ? before.filter((tag) => tags.includes(tag)) : tags;
    // A value is of one case, and each of the two facts leaves out what the other has.
    if (left.length === 0) return undefined;
    cases.set(key, left);
  }
  return { cases };
};

/** The facts of `a` about cases that hold where `b` does too, each with what `b` allows beside it. */
const keptBeside = (a: Facts, b: Facts): readonly (readonly [Key, readonly string[]])[] =>
  [...a.cases].flatMap(([key, tags]) => {
    const others = b.cases.get(key);
    if (others) return [[key, [...new Set([...tags, ...others])]] as const];
    return isOfNothing(b, key) ? [[key, tags] as const] : [];
  });

/** What is known where one of the two holds, and nothing says which: only what both say. A side that no path takes, which is undefined, says nothing against the other. */
export const either = (a: Facts | undefined, b: Facts | undefined): Facts | undefined => {
  if (!a || !b || a === b) return a ?? b;
  return { cases: new Map([...keptBeside(a, b), ...keptBeside(b, a)]) };
};

/** Whether `a` and `b` say the same. */
export const areSame = (a: Facts, b: Facts): boolean =>
  a === b || (a.cases.size === b.cases.size && [...a.cases].every(([key, tags]) => {
    const others = b.cases.get(key);
    return others?.length === tags.length && tags.every((tag) => others.includes(tag));
  }));
