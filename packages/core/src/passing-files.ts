/**
 * The names of the files a build writes for a moment and removes: a text before it takes its place, a script it runs. Each has the
 * process that writes it in its name, so two builds never share one, and a build that was killed leaves none that can't be told.
 *
 * @module
 */

/** The start of each such name. */
export const PASSING = ".bend-ts-";

/** The name for the `count`th such file of the process `id`, for something called `name`. */
export const passingName = (id: number, count: number, name: string): string => `${PASSING}${id}-${count}-${name}`;

/** The process that writes the file called `name`; undefined when it isn't such a file. */
export function writerOf(name: string): number | undefined {
  const id = name.startsWith(PASSING) ? /^\d+(?=-\d+-)/.exec(name.slice(PASSING.length))?.[0] : undefined;
  return id === undefined ? undefined : Number(id);
}
