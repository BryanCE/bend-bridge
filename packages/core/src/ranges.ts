/**
 * Where a host function's arithmetic is exact. Bend's `Nat` has no top, stops at 0 on a
 * subtraction and gives a whole number on a division; JavaScript is exact only up to
 * {@link SAFE_MAX}, goes negative, and gives `NaN` or `Infinity` on a zero divisor. A law proved in
 * Bend holds of the host function only where the two agree, so {@link checkRanges} finds every
 * operation in a function where they might not, and {@link checkLawRanges} every one in a law. An
 * `Int` goes below 0 in both, so it only has to stay inside plus or minus {@link SAFE_MAX}. A `slice`
 * needs no check of its own: with its end below its start it is empty in both.
 *
 * Each function is walked with its parameters over their types' whole ranges, following what the
 * conditions on each path say. What is known is about values, not names: two expressions that
 * compute the same thing from the same values are one value, and a name given a new value leaves
 * what was known of the old one behind. An optional number has the range of the number it may hold, and an `either` that of its number case. A loop is walked until what its locals can hold stops
 * growing, where one the loop only adds to grows by at most what a round adds, once for each round. A `fold` is walked as the loop it is. A call that passes more than a parameter's type holds, as `f(a + b)` can, walks the
 * callee again with that wider range. What a function that counts a number down adds to its own result is added at most once for each number
 * it can count from, as what a loop adds is once for each round.
 *
 * @module
 */
import { countedFn, openedFn } from "./forms.ts";
import { callsOf, type HostFn, type HostLaw, lawAsFn, ownValues, partsOf, type Stmt, type Value } from "./host-ir.ts";
import { exactly, hull } from "./ranges/intervals.ts";
import type { Around, Checked, Limit, RangeFinding } from "./ranges/path.ts";
import { capped, type Decls, ofType, raised, type Reach, UNKNOWN } from "./ranges/reach.ts";
import { LOOP_ROUNDS, walkFunction } from "./ranges/walk.ts";
import { oncePer, oncePerPair } from "./remember.ts";

/** The operations in `v`, and the lists it makes from a count, in the order they run. */
const opsIn = (v: Value): readonly Checked[] => [...partsOf(v).flatMap(opsIn), ...(v.v === "op" || v.v === "series" ? [v] : [])];

/** The operations in `stmts`, in source order. */
const opsOf = (stmts: readonly Stmt[]): readonly Checked[] =>
  stmts.flatMap((s) => {
    switch (s.s) {
      case "return":
      case "let":
      case "set": return opsIn(s.value);
      case "continue":
      case "break": return [];
      case "each":
      case "count": return [...ownValues(s).flatMap(opsIn), ...opsOf(s.body)];
      case "if": return [...opsIn(s.cond), ...opsOf(s.yes), ...opsOf(s.no)];
      case "branch": return [...s.arms.flatMap((a) => opsOf(a.body)), ...opsOf(s.otherwise)];
    }
  });

/** A function being walked. A call back to it takes `result`, and sets `asked`: its walk then has to stay inside `result`. */
type Running = { readonly params: readonly Reach[]; readonly result: Reach; asked: boolean };

type Findings = ReadonlyMap<Checked, RangeFinding>;

/**
 * What one walk gives, with all it found there and in what it calls. `asked` has the functions around it that it called back: what those return was
 * only a guess so far, so where there are any the walk holds inside them alone. No `asked` is left in one that holds wherever it is called from.
 */
type Walked = { readonly reach: Reach; readonly found: Findings; readonly asked: ReadonlySet<string> };

/** One text per function and how far its arguments reach. */
const callKey = (fn: HostFn, params: readonly Reach[]): string =>
  [fn.id, ...params.map(({ range, over }) => [range && `${range.lo}..${range.hi}`, ...[...over].map(([field, { lo, hi }]) => `${field}:${lo}..${hi}`).toSorted()].join(" "))].join("\n");

/** Add `finding` about `op` to `found`. An operation is walked again for a wider call: a missing guard outranks a range, and a wider range a narrower one. */
const note = (found: Map<Checked, RangeFinding>, op: Checked, finding: RangeFinding): void => {
  const was = found.get(op);
  if (was?.kind === "needs-guard") return;
  found.set(op, was?.kind === "may-exceed" && finding.kind === "may-exceed" ? { ...finding, range: hull(was.range, finding.range) } : finding);
};

/** The operations of a law's own, and what was found in it and in what it calls. */
type LawCheck = { readonly ops: readonly Checked[]; readonly found: Findings };

/** The check of one list of functions. Each function is walked once for each reach of its arguments, whichever law or function asks for it. */
type Check = {
  /** The operations in the functions, in source order. */
  readonly ops: readonly Checked[];
  /** What is found in the functions for every input that fits their types. */
  readonly alone: () => Findings;
  /** What is found for every input that fits a law's types and meets its conditions, with the arguments it gives what it calls. */
  readonly ofLaw: (law: HostLaw) => LawCheck;
};

const checkOf = oncePerPair((source: readonly HostFn[], decls: Decls): Check => {
  const fns = source.map((fn) => openedFn(fn, decls));
  const byId = new Map(fns.map((f) => [f.id, f]));
  const counters = new Map(source.flatMap((fn) => {
    if (!callsOf(fn.body).includes(fn.id)) return [];
    const counted = countedFn(fn, decls);
    const counter = counted.ok ? fn.params[counted.place] : undefined;
    return counter ? [[fn.id, counter.name] as const] : [];
  }));

  /** The walks that hold wherever they are called from. */
  const settled = new Map<string, Walked>();
  /** The walks that hold for the check being made, whose results rest on a guess that has held so far. */
  const guessed = new Map<string, Walked>();
  const running = new Map<string, Running>();
  /** What the walks being made have found and asked so far, the innermost last. */
  const walks: { readonly found: Map<Checked, RangeFinding>; readonly asked: Set<string> }[] = [];

  const report = (op: Checked, finding: RangeFinding): void => {
    const here = walks.at(-1);
    if (here) note(here.found, op, finding);
  };

  /** Give the walk around it what walk `x` found, and the functions it asked. */
  const passOn = (x: Walked): Reach => {
    for (const [op, finding] of x.found) report(op, finding);
    for (const id of x.asked) walks.at(-1)?.asked.add(id);
    return x.reach;
  };

  /** How far `fn` returns when its parameters reach `params`. */
  const walk = (fn: HostFn, params: readonly Reach[]): Reach => {
    const key = callKey(fn, params);
    const before = settled.get(key) ?? guessed.get(key);
    if (before) return passOn(before);
    const outer = running.get(fn.id);
    const own = { found: new Map<Checked, RangeFinding>(), asked: new Set<string>() };
    walks.push(own);
    let result = ofType(fn.ret, decls);
    for (let rounds = 0; ; rounds++) {
      const here: Running = { params, result, asked: false };
      running.set(fn.id, here);
      const { reach: walkedTo, counted } = walkFunction(fn, params, around);
      const reach = capped(walkedTo, counted?.whole);
      const past = here.asked ? raised(result, capped(walkedTo, counted?.inside)) : result;
      // What it returns with no step added can be worked out from its own result, and then no range from that holds: it is raised as any other.
      const wider = past === result || rounds >= LOOP_ROUNDS ? past : capped(past, counted?.inside);
      if (wider === result) {
        if (outer) running.set(fn.id, outer);
        else running.delete(fn.id);
        walks.pop();
        // What it asked of itself has held.
        own.asked.delete(fn.id);
        const done: Walked = { reach, ...own };
        (own.asked.size ? guessed : settled).set(key, done);
        return passOn(done);
      }
      // Recursion returns more than its type holds, so what was worked out from that is too narrow.
      result = wider;
      guessed.clear();
    }
  };

  const call = (id: string, args: readonly Reach[]): Reach => {
    const fn = byId.get(id);
    if (!fn) return UNKNOWN;
    const here = running.get(id);
    if (here) {
      walks.at(-1)?.asked.add(id);
      const params = here.params.map((p, i) => raised(p, args[i] ?? UNKNOWN));
      if (params.some((p, i) => p !== here.params[i])) return walk(fn, params);
      here.asked = true;
      return here.result;
    }
    return walk(fn, fn.params.map((p, i) => {
      const { range } = ofType(p.k, decls);
      const given = args[i] ?? UNKNOWN;
      return { range: range && given.range ? hull(range, exactly(given.range)) : range, over: given.over };
    }));
  };

  const around: Around = { decls, nameOf: (id) => byId.get(id)?.name ?? id, resultOf: (id) => byId.get(id)?.ret, countedBy: (id) => counters.get(id), call, report };
  const typed = (params: HostFn["params"]): readonly Reach[] => params.map((p) => ofType(p.k, decls));
  /** All that `make` finds, with nothing guessed before it. */
  const finding = (make: () => void): Findings => {
    const found = new Map<Checked, RangeFinding>();
    guessed.clear();
    walks.push({ found, asked: new Set() });
    make();
    walks.pop();
    return found;
  };
  let alone: Findings | undefined;
  return {
    ops: fns.flatMap((fn) => opsOf(fn.body)),
    alone: () => (alone ??= finding(() => fns.forEach((fn) => walk(fn, typed(fn.params))))),
    ofLaw: oncePer((law: HostLaw): LawCheck => {
      const fn = lawAsFn(law);
      // Nothing calls a law, so it stays out of `running`, where its name could be a function's id.
      return { ops: opsOf(fn.body), found: finding(() => void walkFunction(fn, typed(law.params), around)) };
    }),
  };
});

/** Every operation in `fns` that JavaScript and Bend could compute differently. Empty when all arithmetic is exact for every input that fits the types. */
export function checkRanges(fns: readonly HostFn[], decls: Decls): readonly RangeFinding[] {
  const { ops, alone } = checkOf(fns, decls);
  return ops.flatMap((op) => alone().get(op) ?? []);
}

/**
 * Every operation each of `laws` needs that JavaScript and Bend could compute differently, for inputs that fit its types and
 * meet its conditions. These are the operations the law writes, then those in `fns` that are exact until this law's arguments
 * go past a parameter's type. What {@link checkRanges} finds in `fns` on their own is left to it.
 */
export function checkLawRanges(laws: readonly HostLaw[], fns: readonly HostFn[], decls: Decls): readonly RangeFinding[] {
  const { ops, alone, ofLaw } = checkOf(fns, decls);
  const inFns = ops.filter((op) => !alone().has(op));
  return laws.flatMap((law) => {
    const own = ofLaw(law);
    return [...own.ops, ...inFns].flatMap((op) => {
      const finding = own.found.get(op);
      return finding ? [{ ...finding, fn: law.name }] : [];
    });
  });
}

/**
 * What each of `laws` needs to stay exact in JavaScript, by the law's name: every operation it computes, its own or one in `fns`, whose result can leave
 * the exact range for an input that fits its types and meets its conditions. The law is proven of the host function for each input where none of them does.
 */
export function lawLimits(laws: readonly HostLaw[], fns: readonly HostFn[], decls: Decls): ReadonlyMap<string, readonly Limit[]> {
  const { ops, ofLaw } = checkOf(fns, decls);
  return new Map(laws.map((law) => {
    const own = ofLaw(law);
    const limits = new Map<string, Limit>();
    for (const op of [...own.ops, ...ops]) {
      const finding = own.found.get(op);
      if (finding?.kind === "may-exceed") limits.set(`${finding.at}: ${finding.what}`, finding);
    }
    return [law.name, [...limits.values()]];
  }));
}
