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
import { callsIn, withOutcomes } from "@bend-bridge/core";
import type { Decl, HostFn, HostLaw, Problem } from "@bend-bridge/core";
import type { Exported, KindReader } from "./read-types.ts";
import { overArray } from "./read/arrays.ts";
import { declaredBy } from "./read/calls.ts";
import { type Context, contextFor, type Found } from "./read/context.ts";
import { lawCalls, readLaws } from "./read/laws.ts";
import { calculated, extreme, joinedText, operation } from "./read/operators.ts";
import { reportRanges } from "./read/ranges.ts";
import { selectTargets, signatureOf } from "./read/select.ts";
import { readFunction } from "./read/statements.ts";
import { both, condition, kindOf, operand, value, withOther } from "./read/values.ts";
import { isLawsFile, listed, type ProveEntry } from "./select.ts";
import type { SourceFile, TsProject } from "./ts-project.ts";

/** The JSDoc tag that selects one function for translation. */
export const TARGET_TAG = "bend-ts";

/** The tag where a doc comment can write it: first on its line. It is looked for in the text, so a syntax error around it doesn't hide it. */
const WRITTEN_TAG = new RegExp(`^\\s*(?:/\\*\\*|\\*)\\s*@${TARGET_TAG}(?![\\w-])`, "m");

/** Whether the app asks bend-ts to read `file`: it is a laws file, `prove` lists it, or it tags a function. The files of the helpers those call are known only once they are read. */
export const isAskedFor = (file: SourceFile, prove: readonly ProveEntry[]): boolean => isLawsFile(file.fileName) || listed(prove, file.fileName) || WRITTEN_TAG.test(file.text);

/**
 * An app function bend-ts translates, selected or called by one that is: where it is (its declaration's and its name's start), and the symbol every reference to it resolves to.
 * `name` is what people call it, and `declared` the name the app gives it. The two differ for an instance of a generic function: `first<string>` and `first`.
 */
export type Target = { readonly id: string; readonly file: string; readonly name: string; readonly declared: string; readonly symbol: TsSymbol; readonly start: number; readonly nameStart: number };

/** A law the app declared, and the file it lives in. */
export type DeclaredLaw = HostLaw & { readonly file: string };

/** What the frontend read: the functions, the laws, and every problem. */
export type Frontend = {
  /** The functions the app selected, by a tag or a file. A generic one is here as its instances that a law is about, or as itself when nothing uses it. */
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
  readonly problems: readonly Problem[];
};

const isGeneric = ({ written }: Found): boolean => (written.fn.typeParameters?.length ?? 0) > 0;

/** Which functions a law has to be about, and which only help those. */
const rolesOf = ({ instances, helpers }: Pick<Context, "instances" | "helpers">, selected: readonly Found[], laws: readonly DeclaredLaw[]): Pick<Frontend, "targets" | "helpers"> => {
  const about = new Set(laws.flatMap((l) => callsIn(l.lhs, l.rhs)));
  const isProven = ({ target }: Found): boolean => about.has(target.id);
  const used = [...instances.values()];
  const targets = selected.flatMap((f) => {
    const own = used.filter(({ target }) => target.symbol.id === f.target.symbol.id);
    return own.length ? own.filter(isProven) : [f];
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
  const calls = await lawCalls(cx);
  const lawExports = calls.flatMap(({ exported }) => exported ?? []);
  // Every named type is known before a type written in place is named, so one of the same structure uses it.
  await kOf.expect([...selected.map(({ target: { file, declared } }) => ({ file, name: declared })), ...lawExports]);
  const plain = selected.filter((f) => !isGeneric(f));
  for (const f of plain) await signatureOf(cx, f);
  const fns: HostFn[] = [];
  const reached = new Set<Found>();
  const readAll = async (functions: Iterable<Found>): Promise<void> => {
    for (const f of functions) {
      if (reached.has(f)) continue;
      reached.add(f);
      const fn = await readFunction(cx, f);
      if (fn) fns.push(fn);
    }
  };
  /** Read each function that calls have asked for. A body can ask for more, of either kind. */
  const readCalled = async (): Promise<void> => {
    for (let before = -1; before < reached.size; ) {
      before = reached.size;
      await readAll(cx.helpers.values());
      await readAll(cx.instances.values());
    }
  };
  await readAll(plain);
  await readCalled();
  const laws = await readLaws(cx, calls);
  await readCalled();
  // From here a function that can throw is one that returns its outcome.
  const settled = withOutcomes(fns, laws, kOf.outcomes);
  cx.problems.push(...settled.problems);
  reportRanges(cx, settled.fns, settled.laws);
  return { ...rolesOf(cx, selected, settled.laws), fns: settled.fns, laws: settled.laws, throwing: settled.throwing, lawExports, problems: cx.problems };
}
