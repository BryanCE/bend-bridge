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
import { casesOfType } from "./cases.ts";
import { countedCalls } from "./child-calls.ts";
import { callsOf, direct, type HostFn, type HostLaw, lawAsFn, opened, ownValues, partsOf, type Stmt, type Value } from "./host-ir.ts";
import { exactly, hull } from "./ranges/intervals.ts";
import type { Around, Checked, Limit, RangeFinding } from "./ranges/path.ts";
import { capped, type Decls, ofType, raised, type Reach, UNKNOWN } from "./ranges/reach.ts";
import { LOOP_ROUNDS, walkFunction } from "./ranges/walk.ts";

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

/** One text per function and how far its arguments reach. */
const callKey = (fn: HostFn, params: readonly Reach[]): string =>
  [fn.id, ...params.map(({ range, over }) => [range && `${range.lo}..${range.hi}`, ...[...over].map(([field, { lo, hi }]) => `${field}:${lo}..${hi}`).toSorted()].join(" "))].join("\n");

/** One check over `fns`: what its walks have found so far, by operation, and how to walk more. */
type Check = {
  readonly found: ReadonlyMap<Checked, RangeFinding>;
  /** Walk a function of `fns` for every input that fits its types. */
  readonly walkFn: (fn: HostFn) => void;
  /** Walk a law for every input that fits its types and meets its conditions, and what it calls with the arguments it gives. */
  readonly walkLaw: (law: HostLaw) => void;
};

function startCheck(fns: readonly HostFn[], decls: Decls): Check {
  const byId = new Map(fns.map((f) => [f.id, f]));
  const found = new Map<Checked, RangeFinding>();
  const walked = new Map<string, Reach>();
  const running = new Map<string, Running>();
  const counters = new Map(fns.flatMap((fn) => {
    if (!callsOf(fn.body).includes(fn.id)) return [];
    const counted = countedCalls({ ...fn, body: direct(fn.body) }, (k) => casesOfType(k, decls));
    const counter = counted.ok ? fn.params[counted.place] : undefined;
    return counter ? [[fn.id, counter.name] as const] : [];
  }));

  /** An operation is walked again for a wider call: a missing guard outranks a range, and a wider range a narrower one. */
  const report = (op: Checked, finding: RangeFinding): void => {
    const was = found.get(op);
    if (was?.kind === "needs-guard") return;
    found.set(op, was?.kind === "may-exceed" && finding.kind === "may-exceed" ? { ...finding, range: hull(was.range, finding.range) } : finding);
  };

  /** How far `fn` returns when its parameters reach `params`. */
  const walk = (fn: HostFn, params: readonly Reach[]): Reach => {
    const key = callKey(fn, params);
    const before = walked.get(key);
    if (before) return before;
    const outer = running.get(fn.id);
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
        walked.set(key, reach);
        return reach;
      }
      // Recursion returns more than its type holds, so what was worked out from that is too narrow.
      result = wider;
      walked.clear();
    }
  };

  const call = (id: string, args: readonly Reach[]): Reach => {
    const fn = byId.get(id);
    if (!fn) return UNKNOWN;
    const here = running.get(id);
    if (here) {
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
  return {
    found,
    walkFn: (fn) => void walk(fn, typed(fn.params)),
    // Nothing calls a law, so it stays out of `running`, where its name could be a function's id.
    walkLaw: (law) => void walkFunction(lawAsFn(law), typed(law.params), around),
  };
}

/** `fns` as they are walked: the operations found are those of these functions, so one check opens them once. */
const openedAll = (fns: readonly HostFn[], decls: Decls): readonly HostFn[] => fns.map((fn) => opened(fn, (k) => casesOfType(k, decls)));

const checkFns = (fns: readonly HostFn[], decls: Decls): Check => {
  const check = startCheck(fns, decls);
  fns.forEach(check.walkFn);
  return check;
};

/** Every operation in `fns` that JavaScript and Bend could compute differently. Empty when all arithmetic is exact for every input that fits the types. */
export function checkRanges(fns: readonly HostFn[], decls: Decls): readonly RangeFinding[] {
  const ready = openedAll(fns, decls);
  const { found } = checkFns(ready, decls);
  return ready.flatMap((fn) => opsOf(fn.body)).flatMap((op) => found.get(op) ?? []);
}

/**
 * Every operation each of `laws` needs that JavaScript and Bend could compute differently, for inputs that fit its types and
 * meet its conditions. These are the operations the law writes, then those in `fns` that are exact until this law's arguments
 * go past a parameter's type. What {@link checkRanges} finds in `fns` on their own is left to it.
 */
export function checkLawRanges(laws: readonly HostLaw[], fns: readonly HostFn[], decls: Decls): readonly RangeFinding[] {
  const ready = openedAll(fns, decls);
  const alone = checkFns(ready, decls).found;
  const inFns = ready.flatMap((fn) => opsOf(fn.body)).filter((op) => !alone.has(op));
  return laws.flatMap((law) => {
    const { found, walkLaw } = startCheck(ready, decls);
    walkLaw(law);
    return [...opsOf(lawAsFn(law).body), ...inFns].flatMap((op) => {
      const finding = found.get(op);
      return finding ? [{ ...finding, fn: law.name }] : [];
    });
  });
}

/**
 * What each of `laws` needs to stay exact in JavaScript, by the law's name: every operation it computes, its own or one in `fns`, whose result can leave
 * the exact range for an input that fits its types and meets its conditions. The law is proven of the host function for each input where none of them does.
 */
export function lawLimits(laws: readonly HostLaw[], fns: readonly HostFn[], decls: Decls): ReadonlyMap<string, readonly Limit[]> {
  const ready = openedAll(fns, decls);
  const inFns = ready.flatMap((fn) => opsOf(fn.body));
  return new Map(laws.map((law) => {
    const { found, walkLaw } = startCheck(ready, decls);
    walkLaw(law);
    const limits = new Map<string, Limit>();
    for (const op of [...opsOf(lawAsFn(law).body), ...inFns]) {
      const finding = found.get(op);
      if (finding?.kind === "may-exceed") limits.set(`${finding.at}: ${finding.what}`, finding);
    }
    return [law.name, [...limits.values()]];
  }));
}
