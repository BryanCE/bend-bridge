/**
 * The TypeScript frontend of the translation: the app's selected functions (tagged `@bend-ts`, or
 * exported from a file listed under "prove" in bend-ts.json), the app functions they call, and its
 * `law(...)` declarations, read into core's language-neutral host IR (`HostFn`, `HostLaw`). Core owns what the IR means in Bend;
 * this module owns what TypeScript means, and refuses every form whose
 * JavaScript meaning the IR can't keep. Every name is resolved through the checker, never by its
 * spelling, and every problem is collected with where, why and the fix.
 *
 * @module
 */
import type { Symbol as TsSymbol } from "typescript/async";
import type { Decl, HostFn, HostLaw, Problem } from "@bend-bridge/core";
import type { Exported, KindReader } from "./read-types.ts";
import { overArray } from "./read/arrays.ts";
import { contextFor, type Found } from "./read/context.ts";
import { lawCalls, readLaws } from "./read/laws.ts";
import { calculated, extreme, joinedText, operation } from "./read/operators.ts";
import { reportRanges } from "./read/ranges.ts";
import { selectTargets, signatureOf } from "./read/select.ts";
import { readFunction } from "./read/statements.ts";
import { both, condition, kindOf, operand, value, withOther } from "./read/values.ts";
import type { ProveEntry } from "./select.ts";
import type { TsProject } from "./ts-project.ts";

/** The JSDoc tag that selects one function for translation. */
export const TARGET_TAG = "bend-ts";

/** An app function bend-ts translates, selected or called by one that is: where it is (its declaration's and its name's start), and the symbol every reference to it resolves to. */
export type Target = { readonly id: string; readonly file: string; readonly name: string; readonly symbol: TsSymbol; readonly start: number; readonly nameStart: number };

/** A law the app declared, and the file it lives in. */
export type DeclaredLaw = HostLaw & { readonly file: string };

/** What the frontend read: the functions, the laws, and every problem. */
export type Frontend = {
  /** The functions the app selected, by a tag or a file. */
  readonly targets: readonly Target[];
  /** The app functions those call, at any depth, that aren't selected themselves. */
  readonly helpers: readonly Target[];
  /** The targets and the helpers, as host functions. */
  readonly fns: readonly HostFn[];
  readonly laws: readonly DeclaredLaw[];
  /** Every law the app declares, a refused one too: a build depends on what each mentions, whether or not it could be read. */
  readonly lawExports: readonly Exported[];
  readonly problems: readonly Problem[];
};

/**
 * Read every selected function, the app functions they call, and every law in the app's sources.
 * @param runtime the runtime package's name: `law` and `eq` count only when imported from it
 * @param show a file's path as messages show it
 * @param prove the files and folders whose every exported function is selected
 */
export async function readFunctions(project: TsProject, kOf: KindReader, decls: ReadonlyMap<string, Decl>, runtime: string, show: (file: string) => string, prove: readonly ProveEntry[]): Promise<Frontend> {
  const cx = contextFor(project, kOf, {
    decls,
    tag: TARGET_TAG,
    runtime,
    show,
    read: { value, operand, condition, both, withOther, kindOf, operation, calculated, extreme, joinedText, overArray },
  });
  await selectTargets(cx, prove);
  const targetsOf = (list: Iterable<Found>): Target[] => [...list].map((f) => f.target);
  const targets = targetsOf(cx.selected.values());
  const calls = await lawCalls(cx);
  const lawExports = calls.flatMap(({ exported }) => exported ?? []);
  // Every named type is known before a type written in place is named, so one of the same structure uses it.
  await kOf.expect([...targets, ...lawExports]);
  for (const f of cx.selected.values()) await signatureOf(cx, f);
  const fns: HostFn[] = [];
  // A helper's body can add helpers, and a Map's iteration reaches those too.
  for (const functions of [cx.selected, cx.helpers])
    for (const f of functions.values()) {
      const fn = await readFunction(cx, f);
      if (fn) fns.push(fn);
    }
  const laws = await readLaws(cx, calls);
  reportRanges(cx, fns, laws);
  return { targets, helpers: targetsOf(cx.helpers.values()), fns, laws, lawExports, problems: cx.problems };
}
