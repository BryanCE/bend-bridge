/**
 * The forms of a host function that more than one reader needs, each worked out once: the lowering and the range check read the same ones.
 *
 * @module
 */
import { casesOfType } from "./cases.ts";
import { withCasesLeft } from "./cases-left.ts";
import { countedCalls, type CountedCalls } from "./child-calls.ts";
import { direct, type HostFn, opened } from "./host-ir.ts";
import type { Decl } from "./ir.ts";
import { oncePerPair } from "./remember.ts";

type Decls = ReadonlyMap<string, Decl>;

/** `fn` where one name has one type ({@link opened}). */
export const openedFn = oncePerPair((fn: HostFn, decls: Decls): HostFn => opened(fn, (k) => casesOfType(k, decls)));

/** {@link openedFn} of `fn` with every variable named directly ({@link direct}), and the cases that get to each branch ({@link withCasesLeft}). */
export const directFn = oncePerPair((fn: HostFn, decls: Decls): HostFn => withCasesLeft({ ...fn, body: direct(openedFn(fn, decls).body) }, decls));

/** `fn` by the number it counts down ({@link countedCalls}). */
export const countedFn = oncePerPair((fn: HostFn, decls: Decls): CountedCalls => countedCalls(directFn(fn, decls), (k) => casesOfType(k, decls)));
