/**
 * A fact an arm may know, and what using it takes.
 *
 * @module
 */
import type { Lemma, Term } from "../bend-read.ts";
import type { Param } from "../bend-term.ts";
import type { Call } from "./terms.ts";

/** What using a fact takes: the law's hypotheses, by name, each of which Bend lets a proof use once, and the smaller values the law under proof is called on. */
export type Uses = { readonly hypotheses: readonly string[]; readonly smaller: readonly string[] };

/** A fact an arm knows: an equality with no parameters, whose `name` is the term that proves it, and the lemmas and laws that term is by, by name. */
export type Known = Lemma & Uses & { readonly facts: readonly string[] };

/**
 * A fact an arm knows for every value of the variables `over`: what the law says of a smaller value whatever its other parameters are, or what a helper law is told of that.
 * `at` is the fact for some values of those, and `by` the call in it of a translated def that takes each of them as it is, loose or inside a constructor: a loop, on what it carries.
 */
export type Open = Uses & { readonly over: readonly Param[]; readonly by: Call; readonly at: (values: ReadonlyMap<string, Term>) => Known };
