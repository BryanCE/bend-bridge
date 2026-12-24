/**
 * What a proof search is given and what it returns.
 *
 * @module
 */
import type { Lemma } from "../bend-read.ts";
import { TRANSLATION_ALIASES } from "../bend-libraries.ts";
import type { BendDef, BendLaw, DefRole } from "../bend-term.ts";
import type { Decl } from "../ir.ts";
import type { ProofChecker } from "../proof-checker.ts";
import type { FoundProof, Refutation } from "../proof.ts";

/** What each translated def is for, by the name a printed goal has for it, `P.<def>`. */
export type Roles = ReadonlyMap<string, DefRole>;

/** The roles of the defs of a translated module. */
export const rolesOf = (defs: readonly BendDef[]): Roles => new Map(defs.map(({ name, role }) => [`${TRANSLATION_ALIASES.module}.${name}`, role]));

/** A law that is false, with the case that shows it. */
export type Refuted = { readonly law: BendLaw } & Refutation;

/**
 * What a search returns: the proofs found, each after the laws it uses, how many of the laws it was given have the proof from an
 * earlier search, the laws that are false, each with a case that shows it, and the laws still open, each with Bend's output for its
 * last attempt. `found` has the helper laws proven for a law still open too: given back as `earlier`, the next search goes on from them.
 */
export type Search = {
  readonly found: readonly FoundProof[];
  readonly reused: number;
  readonly refuted: readonly Refuted[];
  readonly open: readonly { readonly law: BendLaw; readonly output: string }[];
};

/** What a search is given. */
export type SearchInput = {
  readonly laws: readonly BendLaw[];
  readonly decls: ReadonlyMap<string, Decl>;
  /** Facts the search may rewrite with, as `lemmasOf` reads them, each named the way an attempt file refers to it. */
  readonly lemmas: readonly Lemma[];
  /** The proofs an earlier search found, by law name, each after the laws it uses; empty when there are none. Bend checks each again. */
  readonly earlier: ReadonlyMap<string, FoundProof>;
  /** Bend's answers about one proof at a time. A proof may use the laws it is checked over, and the law itself, as `L.<law>`. */
  readonly checker: Pick<ProofChecker, "check" | "goals" | "typeOf">;
  /** What each def of the translated module is for. */
  readonly roles: Roles;
  /** The most tries for one law in one turn. A try is an ending for every arm of a proof, so that a law with more cases has as many for each. */
  readonly limit: number;
};
