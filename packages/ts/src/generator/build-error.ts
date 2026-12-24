/**
 * How a build stops: the one error every step throws, and how its details list problems.
 *
 * @module
 */
import type { Problem } from "@bend-bridge/core";

/** Why a build stopped. `problems` is set when your types can't cross into Bend. */
export class BuildError extends Error {
  override readonly name = "BuildError";
  constructor(message: string, readonly details?: string, readonly problems?: readonly Problem[]) {
    super(message);
  }
}

/** Problems as a build error's details. */
export const listed = (problems: readonly Problem[]): string => problems.map((x) => `  - ${x.where}\n      ${x.problem}\n      fix: ${x.fix}`).join("\n\n");

/** Throws {@link BuildError} when there are problems: `what` says how many of what. */
export function stopAt(problems: readonly Problem[], what: (count: number) => string): void {
  if (problems.length) throw new BuildError(`${what(problems.length)}; fix them and rebuild (nothing was written)`, listed(problems), problems);
}
