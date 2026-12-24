/**
 * What each def lifted out of a function holds, for its doc line, and the code that needs it, for messages.
 *
 * @module
 */
import type { LiftedRole } from "./bend-term.ts";

/** For each role, its doc line after the function's name, given what the def is `on`; and what in the source needs such a def. */
export const ROLES: Readonly<Record<LiftedRole, { readonly doc: (on: string) => string; readonly needs: string }>> = {
  on: { doc: (on) => `from its branch on ${on}`, needs: "branch" },
  after: { doc: (on) => `after its branch on ${on}`, needs: "branch" },
  let: { doc: (on) => `after its local ${on}`, needs: "local" },
  if: { doc: (on) => `from its if on ${on}`, needs: "condition" },
  pick: { doc: (on) => `the value it picks by ${on}`, needs: "condition" },
  when: { doc: (on) => `the value it gives by whether ${on} is present`, needs: "optional value" },
  cases: { doc: (on) => `the value it gives by the case of ${on}`, needs: "choice by case" },
  is: { doc: (on) => `its tag test on ${on}`, needs: "tag test" },
  for: { doc: (on) => `its loop over each ${on}`, needs: "loop" },
  forIndex: { doc: (on) => `its loop over each ${on} and its position`, needs: "loop" },
  times: { doc: (on) => `its loop that counts ${on}`, needs: "loop" },
  body: { doc: (on) => `what its loop does with each ${on}`, needs: "loop" },
  end: { doc: (on) => `after its loop over each ${on}`, needs: "loop" },
  some: { doc: (on) => `whether some ${on} passes its test`, needs: "loop" },
  every: { doc: (on) => `whether every ${on} passes its test`, needs: "loop" },
  filter: { doc: (on) => `each ${on} that passes its test`, needs: "loop" },
  find: { doc: (on) => `the first ${on} that passes its test`, needs: "loop" },
  findIndex: { doc: (on) => `the position of the first ${on} that passes its test`, needs: "loop" },
  map: { doc: (on) => `the list it makes from each ${on}`, needs: "loop" },
  series: { doc: (on) => `the list it makes from each ${on} below a count`, needs: "loop" },
  sort: { doc: (on) => `its list with each ${on} in order`, needs: "sort" },
  insert: { doc: (on) => `one ${on} put in its place in a sorted list`, needs: "sort" },
  each: { doc: (on) => `what it computes from each ${on}`, needs: "loop" },
  of: { doc: (on) => `what it returns for ${on}, from its answers for the parts of that`, needs: "loop" },
  pass: { doc: (on) => `the ${on} it calls itself with`, needs: "argument" },
  down: { doc: (on) => `what it returns for each ${on}, down to 0`, needs: "number" },
  step: { doc: (on) => `what it returns for ${on} above 0`, needs: "number" },
  zero: { doc: (on) => `what it returns where ${on} is 0`, needs: "number" },
};

/** The doc line of the def that function `name` needs for `role`, which is on `on`. */
export const roleDoc = (name: string, role: LiftedRole, on: string): string => `${name}, ${ROLES[role].doc(on)}.`;
