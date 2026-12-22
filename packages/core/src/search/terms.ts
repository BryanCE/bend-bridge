/**
 * What a printed goal is made of: its terms, and the defs bend-bridge lifted out of a translated function.
 *
 * @module
 */
import { childrenOf, type Term } from "../bend-read.ts";
import { TRANSLATION_ALIASES } from "../emit-translation.ts";

export type Call = Extract<Term, { t: "call" }>;

/** `x` and every term in it, outermost first and left to right. */
export function* termsIn(x: Term): Generator<Term> {
  yield x;
  for (const term of childrenOf(x)) yield* termsIn(term);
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
