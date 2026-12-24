/**
 * The changes no law catches: each function is broken on purpose, one change at a time, and the
 * laws are run on the broken copy. It all runs on the host IR (the reading of the functions), so it
 * needs no prover and no app code.
 *
 * @module
 */
import { callsIn, hostProgram, hostValue, lawAsFn, mutantCode, mutantsOf, type Decl, type HostFn, type HostLaw, type HostProgram, type HostRun, type HostValue, type LoopBounds, type Mutant } from "@bend-bridge/core";
import { areFew, caseRows, drawnParams, type Drawn } from "../runtime/cases.ts";
import { sameOf, show } from "../runtime/equality.ts";
import { lawTargets } from "./translation.ts";

export type WeakLaws = {
  /** For each function id, the deliberate changes every law still accepted, in plain words, in source order. */
  readonly uncaught: ReadonlyMap<string, readonly string[]>;
  /** Laws that fail on bend-ts's reading of the functions as they are. The laws held on the real TypeScript, so each one is a mistake in the reading. */
  readonly misread: readonly { readonly law: string; readonly args: string; readonly why: string }[];
};

type Row = readonly unknown[];
type RowsOf = (round: number) => readonly Row[];
type Same = ReturnType<typeof sameOf>;

/** A law ready to run: its conditions and sides, compiled, and the equality of its type. */
type LawCode = { readonly given: readonly HostValue[]; readonly lhs: HostValue; readonly rhs: HostValue; readonly isSame: Same };

/** What a law comes to on one row: why it fails, or whether its conditions hold. */
type Verdict = { readonly why: string } | { readonly why?: undefined; readonly applies: boolean };
const HOLDS: Verdict = { applies: true };
const SAYS_NOTHING: Verdict = { applies: false };

/** `law` on `args`, calling the functions of `program`. Its conditions are run outermost first, and the first that is false or stops decides. It says nothing of a row where JavaScript rounds a whole number, and holds on one where that happens in a side. */
function judged(program: HostProgram, law: LawCode, args: Row): Verdict {
  for (const condition of law.given) {
    const met = program.evaluate(condition, args);
    if (met.kind === "stuck") return { why: `a condition stopped: ${met.why}` };
    if (met.kind === "inexact" || met.value !== true) return SAYS_NOTHING;
  }
  const lhs = program.evaluate(law.lhs, args);
  if (lhs.kind === "stuck") return { why: `the left side stopped: ${lhs.why}` };
  if (lhs.kind === "inexact") return HOLDS;
  const rhs = program.evaluate(law.rhs, args);
  if (rhs.kind === "stuck") return { why: `the right side stopped: ${rhs.why}` };
  if (rhs.kind === "inexact" || law.isSame(lhs.value, rhs.value)) return HOLDS;
  return { why: `left side ${show(lhs.value)} isn't the right side ${show(rhs.value)}` };
}

/** The rows of one law that call one function, and how many calls they make in all. Only on these can the law notice a change to that function. */
type Judge = { readonly law: LawCode; readonly rows: Row[]; calls: number };

/** One law run on the functions as they are: where it fails, or for each function it calls, the law as a judge of it. */
type Tried = { readonly law: HostLaw; readonly failure: WeakLaws["misread"][number] | undefined; readonly judges: ReadonlyMap<string, Judge> };

/** A law that applies to no row judges nothing. */
function tryLaw(program: HostProgram, law: HostLaw, code: LawCode, rows: readonly Row[]): Tried {
  const judges = new Map<string, Judge>();
  const calls: string[] = [];
  const noted = program.noting((id) => calls.push(id));
  let applied = false;
  for (const args of rows) {
    calls.length = 0;
    const verdict = judged(noted, code, args);
    if (verdict.why !== undefined) return { law, failure: { law: law.name, args: args.map(show).join(", "), why: verdict.why }, judges: new Map() };
    applied ||= verdict.applies;
    for (const id of new Set(calls)) {
      const judge = judges.get(id) ?? { law: code, rows: [], calls: 0 };
      judge.rows.push(args);
      judge.calls += calls.length;
      judges.set(id, judge);
    }
  }
  return { law, failure: undefined, judges: applied ? judges : new Map() };
}

/**
 * How many rounds of rows a change is looked for in, one after another until its function returns something else. A change that shows on
 * one input in a thousand is seldom among the 200 of one round, and most often among those of ten.
 */
const ROUNDS = Array.from({ length: 10 }, (_, round) => round);

/** What `make` gives for a round, made the first time it is asked for. */
const eachRound = <T>(make: (round: number) => T): ((round: number) => T) => {
  const made = new Map<number, T>();
  return (round) => {
    const known = made.get(round);
    if (known !== undefined) return known;
    const now = make(round);
    made.set(round, now);
    return now;
  };
};

/**
 * The rows of a round of each function by its id and each law by its name. Those with parameters of the same types share their rows, which are
 * made for the numbers and strings written in the code of all of them. Where the first round has every input there is, the others have none.
 */
function sharedRows(program: HostProgram, decls: ReadonlyMap<string, Decl>, { fns, laws, bounds, seed, runs }: Parameters<typeof weakLaws>[0]): (id: string) => RowsOf {
  const groups = new Map<string, { readonly rows: RowsOf; readonly ids: string[] }>();
  const byId = new Map<string, RowsOf>();
  const rowsOf = (params: readonly Drawn[], ids: readonly string[]): RowsOf =>
    eachRound((round) => (round > 0 && areFew(decls, params, runs) ? [] : caseRows(decls, params, seed ^ (round << 16), runs, new Set(ids.flatMap((id) => [...program.literals(id)])))));
  for (const { id, params, bounding } of [...fns.map((f) => ({ id: f.id, params: f.params, bounding: bounds.fns.get(f.id) })), ...laws.map((l) => ({ id: l.name, params: l.params, bounding: bounds.laws.get(l.name) }))]) {
    const drawn = drawnParams(params, bounding);
    const key = JSON.stringify(drawn);
    const known = groups.get(key);
    const ids = known?.ids ?? [];
    ids.push(id);
    const { rows } = known ?? { rows: rowsOf(drawn, ids) };
    groups.set(key, { rows, ids });
    byId.set(id, rows);
  }
  return (id) => byId.get(id) ?? (() => []);
}

/** Whether two runs return the same: equal values, or no value from either. */
const sameRun = (a: HostRun, b: HostRun, isSame: Same): boolean => (a.kind === "value" ? b.kind === "value" && isSame(a.value, b.value) : b.kind === a.kind);

/**
 * Run every law on the functions as they are, then on each mutant of each function. A law that
 * already fails is reported in `misread`, judges no mutant, and the functions it calls are not
 * mutated. A law that applies to no row of the functions as they are judges no mutant. A mutant that returns what the function returns on every row of every one of {@link ROUNDS} is left out.
 * `bounds` names the parameters that bound a loop, which are drawn small.
 *
 * A mutant is judged only by the rows of a law that call its function, since the others can't change, the law with the fewest calls first, and by no more laws once one fails. Those rows are of the rounds up to the first that shows the change.
 */
export function weakLaws(input: { readonly fns: readonly HostFn[]; readonly laws: readonly HostLaw[]; readonly bounds: LoopBounds; readonly decls: readonly Decl[]; readonly seed: number; readonly runs: number }): WeakLaws {
  const decls: ReadonlyMap<string, Decl> = new Map(input.decls.map((d) => [d.name, d]));
  const program = hostProgram(new Map([...input.fns, ...input.laws.map(lawAsFn)].map((f) => [f.id, f])), decls);
  const rowsFor = sharedRows(program, decls, input);

  const misread = new Map<string, WeakLaws["misread"][number]>();
  const triedLaws = input.laws.map((law) => {
    const compiled = (v: HostLaw["lhs"]): HostValue => hostValue(v, law.params.map((p) => p.name), decls);
    const code: LawCode = { given: law.given.map(compiled), lhs: compiled(law.lhs), rhs: compiled(law.rhs), isSame: sameOf(law.k, decls) };
    const rows = rowsFor(law.name);
    return eachRound((round) => {
      const tried = tryLaw(program, law, code, rows(round));
      if (tried.failure && !misread.has(law.name)) misread.set(law.name, tried.failure);
      return tried;
    });
  });
  const doubted = new Set(triedLaws.map((tried) => tried(0)).flatMap(({ law, failure }) => (failure ? [...lawTargets(law), ...callsIn(...law.given)] : [])));

  const uncaughtIn = (fn: HostFn): readonly string[] => {
    const mutants = doubted.has(fn.id) ? [] : mutantsOf(fn, decls);
    if (mutants.length === 0) return [];
    const isSame = sameOf(fn.ret, decls);
    const rows = rowsFor(fn.id);
    const before = eachRound((round) => rows(round).map((args) => ({ args, run: program.run(fn.id, args) })));
    const judges = eachRound((round) => triedLaws.flatMap((tried) => tried(round).judges.get(fn.id) ?? []).toSorted((a, b) => a.calls - b.calls));
    const isUncaught = (mutant: Mutant): boolean => {
      const broken = program.with(mutant.fn);
      const shown = ROUNDS.find((round) => before(round).some(({ args, run }) => !sameRun(run, broken.run(fn.id, args), isSame)));
      if (shown === undefined) return false;
      return ROUNDS.slice(0, shown + 1).every((round) => judges(round).every(({ law, rows: called }) => called.every((args) => judged(broken, law, args).why === undefined)));
    };
    const known = new Map<string, boolean>();
    return mutants.flatMap((mutant) => {
      const code = mutantCode(mutant);
      const uncaught = known.get(code) ?? isUncaught(mutant);
      known.set(code, uncaught);
      return uncaught ? [mutant.change] : [];
    });
  };

  // First, since a law can fail in a later round too.
  const uncaught = new Map(input.fns.map((fn) => [fn.id, uncaughtIn(fn)]));
  return { uncaught, misread: [...misread.values()] };
}
