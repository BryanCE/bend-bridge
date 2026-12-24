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
import { callsIn, withOutcomes } from "@bend-bridge/core";
import type { Decl, HostFn, HostLaw, Problem } from "@bend-bridge/core";
import type { KindReader } from "./read-types.ts";
import { askAhead } from "./read/ahead.ts";
import { overArray } from "./read/arrays.ts";
import { declaredBy } from "./read/calls.ts";
import { type Context, contextFor, type Found } from "./read/context.ts";
import { lawCalls } from "./read/law-calls.ts";
import { readLaws } from "./read/laws.ts";
import { calculated, extreme, joinedText, operation } from "./read/operators.ts";
import { reportRanges } from "./read/ranges.ts";
import { isGeneric, selectTargets, signatureOf } from "./read/select.ts";
import { readFunction } from "./read/statements.ts";
import { both, condition, kindOf, operand, value, withOther } from "./read/values.ts";
import { isLawsFile, listed, type ProveEntry } from "./select.ts";
import type { Exported } from "./tracing.ts";
import type { AppFile, TsProject } from "./ts-project.ts";

/** The JSDoc tag that selects one function for translation. */
export const TARGET_TAG = "bend-ts";

/** The tag where a doc comment can write it: anywhere on a line of one. It is looked for in the text, so a syntax error around it doesn't hide it. */
const WRITTEN_TAG = new RegExp(`^\\s*(?:/\\*\\*|\\*).*@${TARGET_TAG}(?![\\w-])`, "m");

/** Whether the app asks bend-ts to read `file`: it is a laws file, `prove` lists it, or it tags a function. The files of the helpers those call are known only once they are read. */
export const isAskedFor = (file: AppFile, prove: readonly ProveEntry[]): boolean => isLawsFile(file.fileName) || listed(prove, file.fileName) || WRITTEN_TAG.test(file.text);

/**
 * An app function bend-ts translates, selected or called by one that is: where it is (its declaration's and its name's start).
 * `name` is what people call it, and `declared` the name the app gives it. The two differ for an instance of a generic function: `first<string>` and `first`.
 */
export type Target = { readonly id: string; readonly file: string; readonly name: string; readonly declared: string; readonly start: number; readonly nameStart: number };

/** A law the app declared, and the file it lives in. */
export type DeclaredLaw = HostLaw & { readonly file: string };

/** What the frontend read: the functions, the laws, and every problem. */
export type Frontend = {
  /** The functions the app selected, by a tag or a file. A generic one is here as its instances that a law is about, or as itself when there is none. */
  readonly targets: readonly Target[];
  /** The app functions those call, at any depth, that aren't selected themselves, and the instances of selected ones that only a translated function uses. */
  readonly helpers: readonly Target[];
  /** The targets and the helpers, as host functions. */
  readonly fns: readonly HostFn[];
  readonly laws: readonly DeclaredLaw[];
  /** The id of each of `fns` that can throw: what it returns here is its outcome (core's `withOutcomes`). */
  readonly throwing: ReadonlySet<string>;
  /** Every law the app declares, a refused one too: a build depends on what each mentions, whether or not it could be read. */
  readonly lawExports: readonly Exported[];
  /** The exports by which the app's own files pass the runtime's `law` on. */
  readonly lawPassedOn: readonly Exported[];
  readonly problems: readonly Problem[];
};

/** The functions of `known` that nothing has taken yet, in the order they were put in, with those that are put in while they are taken. */
const untakenOf = (known: ReadonlyMap<string, Found>): (() => Iterable<Found>) => {
  const inOrder = known.values();
  let taken = 0;
  return function* () {
    // An iterator that has once come to the end gives nothing put in later, so it is never asked for more than there is.
    for (; taken < known.size; taken++) {
      const { done, value } = inOrder.next();
      if (!done) yield value;
    }
  };
};

/** Which functions a law has to be about, and which only help those. */
const rolesOf = ({ instances, helpers }: Pick<Context, "instances" | "helpers">, selected: readonly Found[], laws: readonly DeclaredLaw[]): Pick<Frontend, "targets" | "helpers"> => {
  const about = new Set(laws.flatMap((l) => callsIn(l.lhs, l.rhs)));
  const isProven = ({ target }: Found): boolean => about.has(target.id);
  const used = [...instances.values()];
  const ownOf = new Map<number, Found[]>();
  for (const f of used) {
    const own = ownOf.get(f.symbol.id);
    if (own) own.push(f);
    else ownOf.set(f.symbol.id, [f]);
  }
  const targets = selected.flatMap((f) => {
    const proven = (ownOf.get(f.symbol.id) ?? []).filter(isProven);
    return proven.length ? proven : [f];
  });
  const called = [...helpers.values(), ...used.filter((f) => !isProven(f))];
  return { targets: targets.map((f) => f.target), helpers: called.map((f) => f.target) };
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
    read: { value, operand, condition, both, withOther, kindOf, operation, calculated, extreme, joinedText, declaredBy, overArray },
  });
  await selectTargets(cx, prove);
  const selected = [...cx.selected.values()];
  const declared = await lawCalls(cx);
  const lawExports = declared.calls.flatMap(({ exported }) => exported ?? []);
  // Every named type is known before a type written in place is named, so one of the same structure uses it.
  await kOf.expect([...selected.map(({ target: { file, declared } }) => ({ file, name: declared })), ...lawExports]);
  const plain = selected.filter((f) => !isGeneric(f));
  await askAhead(cx, plain, declared.calls);
  for (const f of plain) await signatureOf(cx, f);
  const fns: HostFn[] = [];
  /** Read each of `functions`, and say how many there were. */
  const readAll = async (functions: Iterable<Found>): Promise<number> => {
    let read = 0;
    for (const f of functions) {
      const fn = await readFunction(cx, f);
      if (fn) fns.push(fn);
      read++;
    }
    return read;
  };
  const waiting = [untakenOf(cx.helpers), untakenOf(cx.instances)];
  /** Read each function that calls have asked for. A body can ask for more, of either kind. */
  const readCalled = async (): Promise<void> => {
    let read: number;
    do {
      read = 0;
      for (const untaken of waiting) read += await readAll(untaken());
    } while (read);
  };
  await readAll(plain);
  await readCalled();
  const laws = await readLaws(cx, declared);
  await readCalled();
  // From here a function that can throw is one that returns its outcome.
  const settled = withOutcomes(fns, laws, kOf.outcomes);
  cx.problems.push(...settled.problems);
  reportRanges(cx, settled.fns, settled.laws);
  return { ...rolesOf(cx, selected, settled.laws), fns: settled.fns, laws: settled.laws, throwing: settled.throwing, lawExports, lawPassedOn: declared.passedOn, problems: cx.problems };
}
