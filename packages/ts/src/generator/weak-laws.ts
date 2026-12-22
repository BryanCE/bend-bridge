/**
 * The changes no law catches: each function is broken on purpose, one change at a time, and the
 * laws are run on the broken copy. It all runs on the host IR (the reading of the functions), so it
 * needs no prover and no app code.
 *
 * @module
 */
import { callsIn, evalHost, mutantsOf, runHost, type Decl, type HostFn, type HostLaw, type HostRun, type LoopBounds } from "@bend-bridge/core";
import { caseRows, drawnParams, same, show } from "../runtime/check.ts";
import { lawTargets } from "./translation.ts";

export type WeakLaws = {
  /** For each function id, the deliberate changes every law still accepted, in plain words, in source order. */
  readonly uncaught: ReadonlyMap<string, readonly string[]>;
  /** Laws that fail on bend-ts's reading of the functions as they are. The laws held on the real TypeScript, so each one is a mistake in the reading. */
  readonly misread: readonly { readonly law: string; readonly args: string; readonly why: string }[];
};

type Fns = ReadonlyMap<string, HostFn>;
type Decls = ReadonlyMap<string, Decl>;

const varsOf = (law: HostLaw, args: readonly unknown[]): ReadonlyMap<string, unknown> => new Map(law.params.map((p, i) => [p.name, args[i]]));

/** Whether `law` applies to a row: its conditions are run outermost first, and the first that is false or stops decides. It says nothing of a row where JavaScript rounds a whole number. */
function conditionsOn(fns: Fns, decls: Decls, law: HostLaw, vars: ReadonlyMap<string, unknown>): { readonly applies: boolean } | { readonly stopped: string } {
  for (const condition of law.given) {
    const met = evalHost(fns, decls, condition, vars);
    if (met.kind === "stuck") return { stopped: met.why };
    if (met.kind === "inexact") return { applies: false };
    if (met.value !== true) return { applies: false };
  }
  return { applies: true };
}

/** Why `law` does not hold on `args` when it calls `fns`, or undefined when it does, or doesn't apply to them. */
function failureOn(fns: Fns, decls: Decls, law: HostLaw, args: readonly unknown[]): string | undefined {
  const vars = varsOf(law, args);
  const conditions = conditionsOn(fns, decls, law, vars);
  if ("stopped" in conditions) return `a condition stopped: ${conditions.stopped}`;
  if (!conditions.applies) return undefined;
  const lhs = evalHost(fns, decls, law.lhs, vars);
  if (lhs.kind === "stuck") return `the left side stopped: ${lhs.why}`;
  if (lhs.kind === "inexact") return undefined;
  const rhs = evalHost(fns, decls, law.rhs, vars);
  if (rhs.kind === "stuck") return `the right side stopped: ${rhs.why}`;
  if (rhs.kind === "inexact") return undefined;
  return same(lhs.value, rhs.value) ? undefined : `left side ${show(lhs.value)} isn't the right side ${show(rhs.value)}`;
}

/** Whether two runs return the same: equal values, or no value from either. */
const sameRun = (a: HostRun, b: HostRun): boolean => (a.kind === "value" ? b.kind === "value" && same(a.value, b.value) : b.kind === a.kind);

/**
 * Run every law on the functions as they are, then on each mutant of each function. A law that
 * already fails is reported in `misread`, judges no mutant, and the functions it calls are not
 * mutated. A law that applies to no row of the functions as they are judges no mutant. A mutant that returns what the function returns on every row is left out.
 * `bounds` names the parameters that bound a loop, which are drawn small.
 */
export function weakLaws(input: { readonly fns: readonly HostFn[]; readonly laws: readonly HostLaw[]; readonly bounds: LoopBounds; readonly decls: readonly Decl[]; readonly seed: number; readonly runs: number }): WeakLaws {
  const decls: Decls = new Map(input.decls.map((d) => [d.name, d]));
  const fns: Fns = new Map(input.fns.map((f) => [f.id, f]));
  const rowsFor = (params: HostLaw["params"], bounding: ReadonlySet<string> | undefined) => caseRows(decls, drawnParams(params, bounding), input.seed, input.runs);

  const tried = input.laws.map((law) => {
    const rows = rowsFor(law.params, input.bounds.laws.get(law.name));
    for (const args of rows) {
      const why = failureOn(fns, decls, law, args);
      if (why !== undefined) return { law, rows, failure: { law: law.name, args: args.map(show).join(", "), why } };
    }
    return { law, rows, failure: undefined };
  });
  const applies = (law: HostLaw, args: readonly unknown[]): boolean => {
    const conditions = conditionsOn(fns, decls, law, varsOf(law, args));
    return "applies" in conditions && conditions.applies;
  };
  const judges = tried.filter((t) => !t.failure && t.rows.some((args) => applies(t.law, args)));
  const doubted = new Set(tried.flatMap(({ law, failure }) => (failure ? [...lawTargets(law), ...callsIn(...law.given)] : [])));

  const uncaughtIn = (fn: HostFn): readonly string[] => {
    if (doubted.has(fn.id)) return [];
    const rows = rowsFor(fn.params, input.bounds.fns.get(fn.id));
    const before = rows.map((args) => runHost(fns, decls, fn.id, args));
    return mutantsOf(fn, decls).flatMap((mutant) => {
      const broken: Fns = new Map(fns).set(fn.id, mutant.fn);
      if (rows.every((args, i) => sameRun(before[i]!, runHost(broken, decls, fn.id, args)))) return [];
      const accepted = judges.every((t) => t.rows.every((args) => failureOn(broken, decls, t.law, args) === undefined));
      return accepted ? [mutant.change] : [];
    });
  };

  return {
    uncaught: new Map(input.fns.map((fn) => [fn.id, uncaughtIn(fn)])),
    misread: tried.flatMap((t) => (t.failure ? [t.failure] : [])),
  };
}
