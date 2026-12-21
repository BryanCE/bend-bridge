/**
 * The changes no law catches: each function is broken on purpose, one change at a time, and the
 * laws are run on the broken copy. It all runs on the host IR (the reading of the functions), so it
 * needs no prover and no app code.
 *
 * @module
 */
import { callsIn, evalHost, mutantsOf, runHost, type Decl, type HostFn, type HostLaw, type HostRun } from "@bend-bridge/core";
import { caseRows, same, show } from "../runtime/check.ts";

export type WeakLaws = {
  /** For each function id, the deliberate changes every law still accepted, in plain words, in source order. */
  readonly uncaught: ReadonlyMap<string, readonly string[]>;
  /** Laws that fail on bend-ts's reading of the functions as they are. The laws held on the real TypeScript, so each one is a mistake in the reading. */
  readonly misread: readonly { readonly law: string; readonly args: string; readonly why: string }[];
};

type Fns = ReadonlyMap<string, HostFn>;
type Decls = ReadonlyMap<string, Decl>;

/** Why `law` does not hold on `args` when it calls `fns`, or undefined when it does. */
function failureOn(fns: Fns, decls: Decls, law: HostLaw, args: readonly unknown[]): string | undefined {
  const vars = new Map(law.params.map((p, i) => [p.name, args[i]]));
  const lhs = evalHost(fns, decls, law.lhs, vars);
  if (lhs.kind === "stuck") return `the left side stopped: ${lhs.why}`;
  const rhs = evalHost(fns, decls, law.rhs, vars);
  if (rhs.kind === "stuck") return `the right side stopped: ${rhs.why}`;
  return same(lhs.value, rhs.value) ? undefined : `left side ${show(lhs.value)} isn't the right side ${show(rhs.value)}`;
}

/** Whether two runs return the same: equal values, or no value from either. */
const sameRun = (a: HostRun, b: HostRun): boolean => (a.kind === "value" ? b.kind === "value" && same(a.value, b.value) : b.kind === "stuck");

/**
 * Run every law on the functions as they are, then on each mutant of each function. A law that
 * already fails is reported in `misread`, judges no mutant, and the functions it calls are not
 * mutated. A mutant that returns what the function returns on every row is left out.
 */
export function weakLaws(input: { readonly fns: readonly HostFn[]; readonly laws: readonly HostLaw[]; readonly decls: readonly Decl[]; readonly seed: number; readonly runs: number }): WeakLaws {
  const decls: Decls = new Map(input.decls.map((d) => [d.name, d]));
  const fns: Fns = new Map(input.fns.map((f) => [f.id, f]));
  const rowsFor = (params: HostLaw["params"]) => caseRows(decls, params.map((p) => p.k), input.seed, input.runs);

  const tried = input.laws.map((law) => {
    const rows = rowsFor(law.params);
    for (const args of rows) {
      const why = failureOn(fns, decls, law, args);
      if (why !== undefined) return { law, rows, failure: { law: law.name, args: args.map(show).join(", "), why } };
    }
    return { law, rows, failure: undefined };
  });
  const held = tried.filter((t) => !t.failure);
  const doubted = new Set(tried.flatMap(({ law, failure }) => (failure ? callsIn(law.lhs, law.rhs) : [])));

  const uncaughtIn = (fn: HostFn): readonly string[] => {
    if (doubted.has(fn.id)) return [];
    const rows = rowsFor(fn.params);
    const before = rows.map((args) => runHost(fns, decls, fn.id, args));
    return mutantsOf(fn, decls).flatMap((mutant) => {
      const broken: Fns = new Map(fns).set(fn.id, mutant.fn);
      if (rows.every((args, i) => sameRun(before[i]!, runHost(broken, decls, fn.id, args)))) return [];
      const accepted = held.every((t) => t.rows.every((args) => failureOn(broken, decls, t.law, args) === undefined));
      return accepted ? [mutant.change] : [];
    });
  };

  return {
    uncaught: new Map(input.fns.map((fn) => [fn.id, uncaughtIn(fn)])),
    misread: tried.flatMap((t) => (t.failure ? [t.failure] : [])),
  };
}
