/**
 * `@bend-bridge/ts/check`: the property runner `bend-ts build` starts in a child process.
 *
 * It runs each law against the app's original TS function, on the inputs {@link caseRows} makes. It runs each original,
 * bend-ts's reading of it (the host IR) and its translated candidate on the same inputs, so a
 * disagreement names the step that is wrong. A failing case is shrunk before it is reported. An input past
 * compiled Bend's whole-number limit is compared with the reading only, and is counted on its own.
 * One where JavaScript itself rounds a whole number is counted apart too, and says nothing: a law is
 * proven for the inputs where every number stays exact.
 * Nothing here reads files or the clock: the seed and the inputs come in.
 *
 * @module
 */
import { hostFromJson, hostProgram, type Decl, type HostRun } from "@bend-bridge/core";
import { caseRows, combinationCount, generatorsOver, type Drawn } from "./cases.ts";
import { asBound, same, sameOf, show } from "./equality.ts";
import { BendRuntimeError, BridgeError, NAT_MAX } from "./index.ts";
import { isClaim, isLaw, outcomeOf, THREW } from "./laws.ts";

/** What an input is where JavaScript rounds a whole number, as messages say it. */
export const PAST_EXACT = "past the whole numbers JavaScript holds exactly (2^53 - 1)";

/** What an input past compiled Bend's whole-number limit is, as messages say it. */
export const PAST_BEND_WHOLE = "past the whole numbers compiled Bend can hold (2^48 - 1)";

/** How a Bend stop at that limit is worded: by Bend's runtime for a Nat, and by the `int` codec for an Int result one below its lowest. */
const LIMIT_STOPS: readonly RegExp[] = [/a Nat past the largest immediate/, /^an Int result -\d+ is past -\d+$/];

/**
 * Whether `e` says only that a whole number passed what compiled Bend holds (2^48 - 1 either side of 0):
 * Bend stopped on it, or a codec refused it on the way in. JavaScript is exact up to 2^53 - 1, so this
 * says nothing about the translation.
 */
const pastBendLimit = (e: unknown): boolean =>
  e instanceof BendRuntimeError ? LIMIT_STOPS.some((stop) => stop.test(e.reason))
  : e instanceof BridgeError && typeof e.value === "number" && Number.isInteger(e.value) && Math.abs(e.value) > NAT_MAX;

/** What happened on one input: a value, Bend's whole-number limit, another Bend stop, or another throw. */
type Outcome<T> = { readonly kind: "value"; readonly value: T } | { readonly kind: "beyond-bend" | "stop" | "threw"; readonly message: string };
const attempt = <T>(f: () => T): Outcome<T> => {
  try {
    return { kind: "value", value: f() };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (pastBendLimit(e)) return { kind: "beyond-bend", message };
    return { kind: e instanceof BendRuntimeError ? "stop" : "threw", message };
  }
};

/** One law to run against the original: its name, its parameters, and the exported `law(...)`. */
export type LawCase = { readonly name: string; readonly params: readonly Drawn[]; readonly law: unknown };
/** One translated function: the original TS, its reading and the candidate (the bound Bend translation). */
export type CompareCase = {
  readonly name: string;
  /** The function's id in the reading. */
  readonly fn: string;
  readonly params: readonly Drawn[];
  /** Whether the original can throw. The reading and the candidate then give an outcome, that it threw or the value it returned, and the original is compared by its own. */
  readonly canThrow: boolean;
  /** Methods, so any function with typed parameters is one (the generated inputs are of those types). */
  original(...args: unknown[]): unknown;
  candidate(...args: unknown[]): unknown;
};

/** How many combinations of the parameters' top-level cases ran, out of how many there are. */
export type Pairs = { readonly covered: number; readonly of: number };

/** The runner's report, one entry per law and per function. A failure carries the shrunk case and the seed that found it. */
export type CheckReport = {
  readonly seed: number;
  /**
   * `applied`: how many of the cases run met every condition of the law, so reached an `eq`.
   * `beyondExact`: how many took a whole number past what JavaScript holds exactly, so were not run.
   */
  readonly laws: readonly ({ readonly name: string; readonly cases: number; readonly applied: number; readonly beyondExact: number; readonly pairs: Pairs } & ({ readonly ok: true } | { readonly ok: false; readonly args: string; readonly why: string }))[];
  /**
   * `reading`: how many inputs the reading agreed with the original on. `agreed`: how many the translation did.
   * `beyondBend`: how many were past compiled Bend's whole-number limit, so the translation neither agreed nor failed.
   * `beyondExact`: how many took a whole number past what JavaScript holds exactly, so neither the reading nor the translation was compared.
   */
  readonly compared: readonly ({ readonly name: string; readonly cases: number; readonly pairs: Pairs; readonly reading: number; readonly agreed: number; readonly beyondBend: number; readonly beyondExact: number } & ({ readonly ok: true } | { readonly ok: false; readonly args: string; readonly why: string }))[];
};

/** A failing case, shrunk while it still fails (a bounded number of steps): its arguments as shown, and why it fails. */
const shrink = (args: unknown[], why: string, failure: (a: unknown[]) => string | undefined, params: readonly Drawn[], genOf: ReturnType<typeof generatorsOver>): { args: string; why: string } => {
  let best = { args, why };
  for (let step = 0, better = true; better && step < 500; step++) {
    better = false;
    for (const [i, x] of best.args.entries()) {
      const p = params[i];
      for (const s of p ? genOf(p).smaller(x, p.k) : []) {
        const next = best.args.map((y, j) => (i === j ? s : y));
        const w = failure(next);
        if (w === undefined) continue;
        best = { args: next, why: w };
        better = true;
        break;
      }
      if (better) break;
    }
  }
  return { args: best.args.map(show).join(", "), why: best.why };
};

/** One law case: its `eq` held, a condition was false so there was nothing to check, or it failed. */
type Verdict = { readonly kind: "held" } | { readonly kind: "inapplicable" } | { readonly kind: "failed"; readonly why: string; readonly threw: boolean };
const failed = (why: string, threw = false): Verdict => ({ kind: "failed", why, threw });

/** `isSame` compares two values of the law's type. */
const judgeClaim = (said: unknown, isSame: typeof same): Verdict => {
  if (!isClaim(said)) return failed("the law didn't return eq(lhs, rhs) or implies(when, claim)");
  switch (said.kind) {
    case "eq": return isSame(said.lhs, said.rhs) ? { kind: "held" } : failed(`left side ${show(said.lhs)} isn't the right side ${show(said.rhs)}`);
    case "implies": return said.when ? judgeClaim(said.claim(), isSame) : { kind: "inapplicable" };
  }
};

const judge = (law: unknown, isSame: typeof same, args: unknown[]): Verdict => {
  if (!isLaw(law)) return failed("this export isn't a law(...) (the build read it as one)");
  const run = attempt(() => judgeClaim(law.holds(...args), isSame));
  return run.kind === "value" ? run.value : failed(`the law threw: ${run.message}`, true);
};

/** bend-ts's reading of the functions, each by its id, and of the laws, each as the function core's `lawAsFn` makes of it. */
type Reading = {
  readonly run: (fn: string, args: readonly unknown[]) => HostRun;
  /** What function `fn` returned, as its bindings give it back ({@link asBound}). */
  readonly bound: (fn: string, returned: unknown) => unknown;
  /** Equality of two values of the type `fn` returns, and of a law's two sides ({@link sameOf}). */
  readonly sameFrom: (fn: string) => typeof same;
};

/**
 * What law `name` comes to on `args`, or that it takes a whole number past what JavaScript holds exactly. A side that throws ends the
 * law before the other side runs, so there the reading says whether both throw, which makes them equal. The comparison of each function
 * with its reading is what that rests on.
 */
const lawVerdict = ({ name, law }: LawCase, reading: Reading, args: unknown[]): Verdict | { readonly kind: "beyond-exact" } => {
  const read = reading.run(name, args);
  if (read.kind === "inexact") return { kind: "beyond-exact" };
  const verdict = judge(law, reading.sameFrom(name), args);
  const bothThrow = verdict.kind === "failed" && verdict.threw && read.kind === "value" && same(read.value, [THREW, THREW]);
  return bothThrow ? { kind: "held" } : verdict;
};

/** Why one law case fails, or undefined when it holds or says nothing (so a shrunk case still meets the conditions). */
const lawFailure = (l: LawCase, reading: Reading, args: unknown[]): string | undefined => {
  const verdict = lawVerdict(l, reading, args);
  return verdict.kind === "failed" ? verdict.why : undefined;
};

/** The step that got a function wrong: bend-ts reading its TypeScript, or translating that reading to Bend. */
type Culprit = "reader" | "translator";

/** One input run through all three: they agreed, the original has no value there and neither does its reading, compiled Bend can't hold it, JavaScript can't hold it exactly, or one differs. */
type Comparison = { readonly kind: "agreed" | "outside" | "beyond-bend" | "beyond-exact" } | { readonly kind: "differs"; readonly culprit: Culprit; readonly why: string };

/** `ours`: what the original did. `reading`: what its reading did. */
const misread = (c: CompareCase, ours: string, reading: string): Comparison => ({
  kind: "differs",
  culprit: "reader",
  why: `bend-ts read ${c.name} differently from your TypeScript: your TypeScript ${ours}, the reading ${reading}; this is a bug in bend-ts's TypeScript reader, please report it`,
});

/** `value`: what the original and its reading returned. `translation`: what the translation did. */
const mistranslated = (c: CompareCase, value: unknown, translation: string): Comparison => ({
  kind: "differs",
  culprit: "translator",
  why: `the Bend translation of ${c.name} differs from bend-ts's reading of it: the reading returned ${show(value)}, the translation ${translation}; this is a bug in bend-ts's translator, please report it`,
});

const compareOn = (c: CompareCase, reading: Reading, args: unknown[]): Comparison => {
  const original = attempt(() => (c.canThrow ? outcomeOf(() => c.original(...args)) : c.original(...args)));
  const read = reading.run(c.fn, args);
  if (read.kind === "inexact") return { kind: "beyond-exact" };
  if (original.kind !== "value") return read.kind === "stuck" ? { kind: "outside" } : misread(c, `threw (${original.message})`, `returned ${show(read.value)}`);
  if (read.kind === "stuck") return misread(c, `returned ${show(original.value)}`, `stopped (${read.why})`);
  const isSame = reading.sameFrom(c.fn);
  if (!isSame(original.value, read.value)) return misread(c, `returned ${show(original.value)}`, `returned ${show(read.value)}`);
  const translation = attempt(() => c.candidate(...args));
  switch (translation.kind) {
    case "value": return isSame(reading.bound(c.fn, read.value), translation.value) ? { kind: "agreed" } : mistranslated(c, read.value, `returned ${show(translation.value)}`);
    case "beyond-bend": return { kind: "beyond-bend" };
    case "stop": return mistranslated(c, read.value, `stopped (${translation.message})`);
    case "threw": return mistranslated(c, read.value, `threw (${translation.message})`);
  }
};

/** Why `culprit` is wrong on one input, or undefined when it isn't (so a shrunk case still shows the same mistake). */
const mistakeOf = (culprit: Culprit, c: CompareCase, reading: Reading, args: unknown[]): string | undefined => {
  const comparison = compareOn(c, reading, args);
  return comparison.kind === "differs" && comparison.culprit === culprit ? comparison.why : undefined;
};

/** Run every law against the originals, and compare every original with its reading and its candidate, on `runs` cases each. `reading` is the functions and laws as bend-ts read them, written by `hostToJson`. */
export function runChecks(input: { readonly decls: readonly Decl[]; readonly reading: string; readonly seed: number; readonly runs: number; readonly laws: readonly LawCase[]; readonly compare: readonly CompareCase[] }): CheckReport {
  const decls = new Map(input.decls.map((d) => [d.name, d]));
  const fns = new Map(hostFromJson(input.reading).map((f) => [f.id, f]));
  const program = hostProgram(fns, decls);
  const lawNames = new Set(input.laws.map(({ name }) => name));
  // A law as a function returns the list of its two sides, and the type of a side tells those apart.
  const equalities = new Map([...fns.values()].map(({ id, ret }) => [id, sameOf(lawNames.has(id) && ret.k === "array" ? ret.item : ret, decls)]));
  const reading: Reading = {
    run: program.run,
    bound: (fn, returned) => {
      const ret = fns.get(fn)?.ret;
      return ret ? asBound(returned, ret, decls) : returned;
    },
    sameFrom: (fn) => equalities.get(fn) ?? same,
  };
  /** The cases of one law or function ({@link caseRows}), by its id in the reading, and how many case combinations the first `ran` of them cover, but for those in `skipped`. */
  const cases = (id: string, params: readonly Drawn[], salt: number): { readonly genOf: ReturnType<typeof generatorsOver>; readonly rows: readonly unknown[][]; readonly pairs: (ran: number, skipped: ReadonlySet<number>) => Pairs } => {
    const literals = program.literals(id);
    const genOf = generatorsOver(decls, literals);
    const rows = caseRows(decls, params, input.seed ^ salt, input.runs, literals);
    const of = combinationCount(params.map((p) => genOf(p).shapeCount(p.k)));
    // Read before any run: a function under test may write to its arguments.
    const hit = rows.map((args) => params.map((p, j) => genOf(p).shapeOf(args[j], p.k)));
    return { genOf, rows, pairs: (ran, skipped) => ({ covered: new Set(hit.slice(0, ran).filter((h, n) => !skipped.has(n) && !h.includes(-1)).map(String)).size, of }) };
  };
  const laws = input.laws.map((l, i) => {
    const { genOf, rows, pairs } = cases(l.name, l.params, i + 1);
    let applied = 0;
    const inexact = new Set<number>();
    for (const [n, args] of rows.entries()) {
      const verdict = lawVerdict(l, reading, args);
      if (verdict.kind === "beyond-exact") {
        inexact.add(n);
        continue;
      }
      if (verdict.kind !== "inapplicable") applied++;
      if (verdict.kind === "failed") return { name: l.name, cases: rows.length, applied, beyondExact: inexact.size, pairs: pairs(n + 1, inexact), ok: false as const, ...shrink(args, verdict.why, (a) => lawFailure(l, reading, a), l.params, genOf) };
    }
    const ran = { name: l.name, cases: rows.length, applied, beyondExact: inexact.size, pairs: pairs(rows.length, inexact) };
    const untested = inexact.size === rows.length ? `every one of the ${rows.length} generated inputs is ${PAST_EXACT}` : `the law's condition held on none of the ${rows.length - inexact.size} generated inputs${inexact.size === 0 ? "" : " that stay exact"}`;
    return applied === 0
      ? { ...ran, ok: false as const, args: "(every case)", why: `${untested}, so nothing was tested` }
      : { ...ran, ok: true as const };
  });
  const compared = input.compare.map((c, i) => {
    const { genOf, rows, pairs } = cases(c.fn, c.params, 1000 + i);
    let read = 0;
    let agreed = 0;
    let beyondBend = 0;
    const inexact = new Set<number>();
    for (const [n, args] of rows.entries()) {
      const comparison = compareOn(c, reading, args);
      if (comparison.kind !== "beyond-exact" && (comparison.kind !== "differs" || comparison.culprit !== "reader")) read++;
      switch (comparison.kind) {
        case "differs": {
          const { culprit, why } = comparison;
          return { name: c.name, cases: rows.length, pairs: pairs(n + 1, inexact), reading: read, agreed, beyondBend, beyondExact: inexact.size, ok: false as const, ...shrink(args, why, (a) => mistakeOf(culprit, c, reading, a), c.params, genOf) };
        }
        case "agreed": agreed++; break;
        case "beyond-bend": beyondBend++; break;
        case "beyond-exact": inexact.add(n); break;
        case "outside": break;
      }
    }
    const ran = { name: c.name, cases: rows.length, pairs: pairs(rows.length, inexact), reading: read, agreed, beyondBend, beyondExact: inexact.size };
    return inexact.size === rows.length
      ? { ...ran, ok: false as const, args: "(every case)", why: `every one of the ${rows.length} generated inputs is ${PAST_EXACT}, so nothing was compared` }
      : { ...ran, ok: true as const };
  });
  return { seed: input.seed, laws, compared };
}
