/**
 * What a printed goal is made of: its terms, where its two sides differ, and the defs bend-bridge lifted out of a translated function.
 *
 * @module
 */
import { childrenOf, showTerm, type Term } from "../bend-read.ts";
import { TRANSLATION_ALIASES } from "../emit-translation.ts";

export type Call = Extract<Term, { t: "call" }>;

/** `x` and every term in it, outermost first and left to right. */
export function* termsIn(x: Term): Generator<Term> {
  yield x;
  for (const term of childrenOf(x)) yield* termsIn(term);
}

/** What `x` is but for the terms right inside it. */
function headOf(x: Term): string {
  switch (x.t) {
    case "call": return `${x.fn}()`;
    case "ctor": return `${x.ctor}{}`;
    case "succ": return `${x.n}n+`;
    case "cons": return "<>";
    case "var":
    case "lit": return showTerm(x);
  }
}

/** What `settle` says of each place `a` and `b` differ, outermost first; undefined when they differ at a place it says nothing of. */
export function differencesBetween<Said>(a: Term, b: Term, settle: (a: Term, b: Term) => Said | undefined): readonly Said[] | undefined {
  if (showTerm(a) === showTerm(b)) return [];
  const said = settle(a, b);
  if (said !== undefined) return [said];
  const [inA, inB] = [childrenOf(a), childrenOf(b)];
  if (headOf(a) !== headOf(b) || inA.length !== inB.length) return undefined;
  const inside = inA.map((x, i) => differencesBetween(x, inB[i] ?? x, settle));
  return inside.every((places) => places !== undefined) ? inside.flat() : undefined;
}

/** Base's defs on a Bool, by what each computes. Each matches its first argument. */
export const BOOL_DEFS: ReadonlyMap<string, (first: boolean, second: boolean) => boolean> = new Map([
  ["Bool.and", (first, second) => first && second],
  ["Bool.or", (first, second) => first || second],
  ["Bool.not", (first) => !first],
]);

/** The name of a def lifted out of a translated function for one of `roles`, as `lowerFunctions` names it: `P.f.<role>_x`. */
export function helperDef(...roles: readonly string[]): RegExp {
  return new RegExp(`^${TRANSLATION_ALIASES.module}\\.\\w+(?:\\.\\w+)*\\.(?:${roles.join("|")})_\\w+$`);
}
