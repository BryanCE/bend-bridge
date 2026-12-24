/**
 * What every pass of the compiler is given and gives.
 *
 * @module
 */
import type { Decl, K, Problem } from "../ir.ts";
import type { BlockFn, BlockLaw } from "./block.ts";

/** A function's types, for its callers. */
export type Signature = { readonly params: readonly K[]; readonly ret: K };

/** What a program's code refers to: its declared types by name, and its functions' types by id. */
export type Types = { readonly decls: ReadonlyMap<string, Decl>; readonly fns: ReadonlyMap<string, Signature> };

/** A program in block form. */
export type BlockProgram = { readonly fns: readonly BlockFn[]; readonly laws: readonly BlockLaw[] };

/** What a pass gives: its result, and what the source says that it can't keep, each with where, why and the fix. With a problem there, the result is only good for finding more of them. */
export type Passed<T> = { readonly result: T; readonly problems: readonly Problem[] };
