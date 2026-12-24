/**
 * Host IR -> Bend: the translation's rules, owned once for every language frontend.
 *
 * - A branch on a variable's tag becomes a `match` on it, one arm per constructor in declared
 *   order. Code after the branch is written once: in a `_` arm when the constructors that reach it
 *   do nothing first, else in a helper def `f.after_x`. It is copied into each arm only when it is
 *   just a `return`, or when it depends on which case the variable is. Copies multiply from branch to
 *   branch, so past {@link COPIES} of them that code is one def `f.after_x` too, which every path calls and
 *   which matches the variable again. The code of an arm for several constructors is one def `f.on_x` then. A function whose copies
 *   call it can't share them, since no def before it can call it, so past more of them it is refused.
 * - A constructor that no path brings to a branch ({@link withCasesLeft}) has an arm that gives a {@link standIn}: Bend asks for one, and it never runs.
 * - Bend matches variables only in binder order, so a branch on an earlier variable than the last
 *   one matched moves to a helper def `f.on_x`, where that variable comes first.
 * - A local's value is computed where it is bound and passed to a helper def `f.let_x`, which holds
 *   the statements after it: Bend matches only parameters and fields. A local bound to a plain
 *   variable is that variable.
 * - A `bind` is a call of a helper def `f.let_x` too, which takes its value and returns its body, so the value is computed once. One of a plain
 *   variable is that variable.
 * - An `if` passes its condition to a helper def `f.if_a_b`, named after the variables the condition
 *   reads, which matches it.
 * - A `pick` is a call of a helper def `f.pick_a_b`, named the same way, which takes the condition
 *   first, matches it and returns the chosen side. It returns the value's type, where every other
 *   helper returns the function's.
 * - An `is` is a call of a helper def `f.is_a_b`, named after the variables the value it tests reads,
 *   which matches that value and returns a Bool. Tests that would write the same def share one.
 * - An optional value is Base's `Maybe`. A branch on an optional variable matches `None{}` and `Some{x}`, where `x` has the
 *   variable's own Bend name and is its inner value.
 * - An `either` is a type with a constructor per case, each around the plain value, which a `wrap` builds. A branch on a variable of one
 *   binds that value as `Some{x}` does.
 * - A `when` is a call of a helper def `f.when_a_b`, named after the variables the optional value reads, which takes that value
 *   first, matches it and returns the side for it. One that only falls back to a variable or a literal (`a ?? 0`) is Base's
 *   `Maybe.default`, or `Maybe.or` when that fallback may be absent too.
 * - A `cases` is a call of a helper def `f.cases_a_b`, named after the variables the value it chooses by reads, which takes that value first
 *   and branches on it. A variable it branches on is that value too, so its case is known in each arm by either name.
 * - An `over` is a call of a helper def named after its item, which takes the list first, then the
 *   variables its body reads, and recurses on the rest of the list: `f.some_x`, `f.every_x`,
 *   `f.filter_x`, `f.find_x`, `f.findIndex_x`, `f.map_x`. A count has no body, so it is Base's `List.length`, with no helper def.
 *   `some`, `every`, `find` and `findIndex` take the rest as a function (Base's `List.any.if`, `List.all.if` and `List.find.if`, and int.bend's `Int.position.if`), which
 *   runs only when the item doesn't settle the answer, so they end in a `Unit`. The others build on
 *   what the rest gives, so none is tail-recursive: a proof by induction needs that plain shape (with the items so far in a
 *   parameter, its hypothesis says nothing about the goal), and compiled Bend only meets small lists, those the build compares on.
 *   One that names the item's position takes that after the list: 0 at the first call, and one more for the rest of the list.
 *   The item's record is opened in the def itself; a body that needs more than that is a def `f.each_x`.
 *   A `fold` is the exception: it is the loop that sets one local ({@link foldLoop}), and lowers as that loop does, to `f.for_x`.
 * - A `series` is a call of a helper def `f.series_i`, named after its index, which takes how many items are left first and recurses on that, then
 *   the index where that has a name, 0 at the first call, then the variables its body reads. Like a `map`'s it builds on what the rest gives.
 * - A `sort` is an insertion sort in two helper defs named after its first item: `f.sort_x` takes the list, then the variables its body
 *   reads, sorts the rest of the list and puts the first item into that with `f.insert_x`. That takes the item, the sorted list and the
 *   same variables, and puts the item before the first one it goes no later than. The item in front goes in last, so items the body doesn't
 *   tell apart keep their order. Both recurse on the list alone, as an `over`'s def does.
 * - An `at` is Base's `List.get`, and a `slice` is `List.drop`, inside a `List.take` when it has an end. How many items that takes is
 *   counted as the rounds of a counted loop are. A `reverse` is `List.reverse`, and a `flat` is `List.concat`.
 * - A `lookup` is map.bend's `Map.lookup`, however it is written, so both sides of a law read a key by one def. An `entries` is Base's
 *   `Map.set` for each entry, in order, over its base or an empty map.
 * - A `listing` is Base's `Map.keys` or `Map.values`, and the count of one is `Map.size`, which lists nothing.
 * - A `tuple` is its declared type's one constructor, and an `item` is read as a record's field is.
 * - A field or tuple element of a value that isn't a variable is read from a local: the value is bound to one first,
 *   as a `let` binds it. So `a.b.c` binds `a.b`, and reads `c` from that.
 * - A `set` gives the local a new binding on its path. A local copied from a variable takes the
 *   binding the variable has there, so a later `set` of one leaves the other alone.
 * - A loop becomes a helper def `f.for_x` that takes the list first (Bend recurses on it) and then
 *   the variables the loop and the code after it use. The empty list runs the code after the loop.
 *   An item runs the body, which ends by calling `f.for_x` on the rest of the list.
 *   One that names the item's position is `f.forIndex_x`, which takes that after the list, as `f.times_i` takes its index: the
 *   search tells by a def's name which parameters only say what round it is at.
 * - A counted loop becomes a helper def `f.times_i` of the same two shapes. It takes how many rounds are left first (Bend recurses
 *   on it, and `Nat` induction works on it), then the index, then what a loop over a list carries. That count is `Nat.sub(to, from)`,
 *   or `to` itself from 0, since Bend doesn't compute `Nat.sub(n, 0n)` for a variable `n`.
 * - Bend has no mutual recursion, so a loop body that needs a helper def can't call `f.for_x` from
 *   it. That body moves to a def `f.body_x` and takes the rest of the loop as a function, `next`: a
 *   path that goes on calls it, and a path that returns doesn't. Bend compiles both forms to a flat loop.
 * - A function that calls itself inside a loop, on the items of a list its parameter holds, is one recursive def `f.walk_x`, since the
 *   loop's def can't call the function. It takes the parameter, then a step: at 0 it returns what the function does, and at n the
 *   answers for each item of the nth list of that case, so its type is a def of the step, `f.out_x`. A list has to be opened before the
 *   step, as Bend matches in binder order, and what is left of it goes back in the parameter's own constructor (`All{rest}`), which
 *   Bend counts as smaller. The function's own statements are in a def `f.of_<case>`, which takes the answers and calls itself
 *   nowhere ({@link childCalls}). A loop there is over the answers, or takes them first and goes through both lists at once.
 * - A function that calls itself with one less than its number `n` ({@link countedCalls}) is one recursive def that matches `n`: what the
 *   function does at 0, and at `1n+p`, where each call is of the def on `p`. A test of `n` against 0 is settled in each arm, so none is left. That
 *   def is the function itself where Bend can see that it ends: Bend reads a call's arguments in order, and each has to stay as it is up
 *   to the one that shrinks. Else it is a def `f.down_n`, which takes `n` first. An arm that needs a helper def moves to a def `f.step_n`, and takes
 *   the def for `p` as a function, `next`, as a loop's body does: so a call runs only on the paths that make it. Bend uses a function at most once on
 *   a path, so an arm like that calls itself once on each.
 * - A `continue` goes on with the next round from where it stands, as the end of the body does. A
 *   `break` goes on with the code after the loop: copied there when it is just a `return`, else in a
 *   helper def `f.end_x`, which the loop calls too where no round is left.
 * - A `join` puts a one-item list before the rest with a `Con`, so a law's `[x, ...rest]` computes. Any
 *   other two lists are joined by Base's `List.append`, which recurses once for each item of the first
 *   list, so compiled Bend runs out of stack when that list is long (between 5,000 and 10,000 items in Node).
 * - Bend reads a file top down, so a function is written after those it calls.
 * - Inside an arm the variable is known: its fields are the arm's binders, and the variable
 *   itself is rebuilt from them (Bend's `match` consumes what it opens).
 * - A side or condition of a law that holds a `pick`, an `is`, a field, a tuple's element, a `cases` or a `when` with a helper is a call of a def of its own,
 *   `law.<law>.left`, `law.<law>.right` or `law.<law>.given1`: the function of the law's parameters
 *   that returns it, lowered as any other. Every other side is written in the law itself.
 * - A field read of a record variable, or an element read of a tuple variable, opens it with a `match` first, where the read is returned.
 * - Bend picks every name; a name one path uses twice is marked `+` by the printer.
 *
 * Each problem names where, why and the fix; lowering goes on past a problem so all are reported.
 *
 * @module
 */
import { isBendName } from "./bend-names.ts";
import { type BendDef, type BendLaw, type Expr, hypothesesOf } from "./bend-term.ts";
import { casesOfType } from "./cases.ts";
import { childCalls, COUNTED_RULE } from "./child-calls.ts";
import { TRANSLATION_ALIASES } from "./bend-libraries.ts";
import { countedFn, directFn } from "./forms.ts";
import { callsInLoops, callsOf, type HostFn, type HostLaw, overKind, reboundIn, type Value } from "./host-ir.ts";
import { BOOL, type Decl, type K, type Problem } from "./ir.ts";
import { block } from "./lower/blocks.ts";
import { bind, cases, is, pick, when } from "./lower/choices.ts";
import { type DefCx, returning } from "./lower/defs.ts";
import { over, series } from "./lower/lists.ts";
import { needsDef } from "./lower/reads.ts";
import { countDown, walk } from "./lower/self-calls.ts";
import { sort } from "./lower/sorts.ts";
import { bindParams, type DefName, type LiftedValues, type ModuleCx, problem, type Signature, typeOf, value, type ValueCx } from "./lower/values.ts";

/** `fns` with each after those it calls, else in source order; functions that call each other in a ring are a problem. */
function inCallOrder(fns: readonly HostFn[]): { readonly ordered: readonly HostFn[]; readonly problems: readonly Problem[] } {
  const byId = new Map(fns.map((f) => [f.id, f]));
  const ordered = new Set<HostFn>();
  const problems: Problem[] = [];
  const visit = (fn: HostFn, path: readonly HostFn[]): void => {
    if (ordered.has(fn)) return;
    const at = path.indexOf(fn);
    if (at >= 0) {
      const ring = [...path.slice(at), fn].map((f) => f.name).join(" -> ");
      problems.push({ where: fn.at, problem: `these functions call each other: ${ring}`, fix: "merge them into one function (Bend has no mutual recursion)" });
      return;
    }
    for (const id of callsOf(fn.body)) {
      const callee = byId.get(id);
      if (callee && callee !== fn) visit(callee, [...path, fn]);
    }
    ordered.add(fn);
  };
  for (const fn of fns) visit(fn, []);
  return { ordered: [...ordered], problems };
}

/** Defs, and what was refused on the way to them. */
type LoweredDefs = { readonly defs: readonly BendDef[]; readonly problems: readonly Problem[] };

/** The context of the translated module, whose functions have `sigs` and are named there without an alias. */
const moduleOf = (sigs: ReadonlyMap<string, Signature>, decls: ReadonlyMap<string, Decl>, defName: DefName): ModuleCx => ({
  decls, sigs, defName, types: `${TRANSLATION_ALIASES.types}.`, taken: new Set([...sigs.keys()].flatMap((id) => defName(id) ?? [])),
});

/** Lower one function to its def `name`, after the helper defs it needs. */
const lowerFunction = (fn: HostFn, name: string, role: "function" | "side", module: ModuleCx): LoweredDefs => {
  const read = directFn(fn, module.decls);
  const lifted: LiftedValues = {
    pick: (v, want, scope) => pick(returning(cx, want), v, scope),
    when: (v, want, scope) => when(returning(cx, want), v, scope),
    bind: (v, want, scope) => bind(returning(cx, want), v, scope),
    cases: (v, want, scope) => cases(returning(cx, want), v, scope),
    is: (v, scope) => is(returning(cx, BOOL), v, scope),
    over: (v, scope) => over(returning(cx, overKind(v)), v, scope),
    series: (v, scope) => series(returning(cx, { k: "array", item: v.to }), v, scope),
    sort: (v, scope) => sort(returning(cx, { k: "array", item: v.k }), v, scope),
  };
  const problems: Problem[] = [];
  const cx: DefCx = { ...module, problems, lifted, fn: read, name, returns: fn.ret, helpers: new Map(), shared: [], copies: { made: 0 }, choices: new Map(), block };

  const { scope, params } = bindParams(cx, fn.params);
  for (const s of reboundIn(fn.params.map((p) => p.name), fn.body)) problem(cx, s.at, `\`${s.name}\` is bound again where it already has a value`, "give each local a name of its own");
  const calls = callsInLoops(read.body).includes(fn.id) ? childCalls(read, (k) => casesOfType(k, module.decls)) : undefined;
  const counted = !calls?.ok && callsOf(read.body).includes(fn.id) ? countedFn(fn, module.decls) : undefined;
  if (calls && !calls.ok && !counted?.ok) return { defs: [], problems: [...problems, ...calls.problems] };
  const body = calls?.ok ? walk(cx, calls, scope) : counted?.ok ? countDown(cx, counted, scope) : block(cx, read.body, scope, { go: "nowhere", at: fn.at });
  if (counted && !counted.ok && counted.why !== undefined && !problems.length) problem(cx, fn.at, `${fn.name} calls itself where Bend can't see that it ends`, `${COUNTED_RULE}: ${counted.why}`);
  return { defs: [...cx.helpers.values(), { doc: fn.doc, role, name, params: params.map((p) => ({ name: p.name, type: typeOf(cx, p.k) })), ret: typeOf(cx, fn.ret), body }], problems };
};

/**
 * Lower host functions to Bend defs over the types in `decls`, each after the defs it calls. A
 * function with a problem is left out and its problems are returned; the others still lower.
 */
export function lowerFunctions(fns: readonly HostFn[], decls: ReadonlyMap<string, Decl>, defName: DefName): LoweredDefs {
  const module = moduleOf(new Map(fns.map((f) => [f.id, { params: f.params.map((p) => p.k), ret: f.ret }])), decls, defName);
  const { ordered, problems: rings } = inCallOrder(fns);
  const defs: BendDef[] = [];
  const problems: Problem[] = [...rings];
  for (const fn of ordered) {
    const name = defName(fn.id);
    // A keyword is no name either, so no function is named `law`, which starts the names of the laws' defs.
    if (!name || !isBendName(name)) {
      problems.push({ where: fn.at, problem: `${fn.name} has no Bend name`, fix: "rename the function to a plain name (letters, digits and _) that isn't a Bend keyword" });
      continue;
    }
    const lowered = lowerFunction(fn, name, "function", module);
    if (lowered.problems.length) problems.push(...lowered.problems);
    else defs.push(...lowered.defs);
  }
  return { defs, problems };
}

/**
 * Lower host laws to Bend laws, over the functions with `sigs`. `defs` are those the laws call, to
 * write in the translated module after its functions. A law with a problem is left out, with its
 * defs, and its problems are returned.
 */
export function lowerLaws(laws: readonly HostLaw[], sigs: ReadonlyMap<string, Signature>, decls: ReadonlyMap<string, Decl>, defName: DefName): LoweredDefs & { readonly laws: readonly BendLaw[] } {
  const inModule = (name: string): string => `${TRANSLATION_ALIASES.module}.${name}`;
  const module = moduleOf(sigs, decls, defName);
  const out: BendLaw[] = [];
  const defs: BendDef[] = [];
  const problems: Problem[] = [];
  for (const law of laws) {
    const own: Problem[] = [];
    const cx: ValueCx = { ...module, defName: (id) => { const n = defName(id); return n && inModule(n); }, taken: new Set([law.name, ...hypothesesOf(law.given)]), problems: own, lifted: undefined };
    const { scope, params } = bindParams(cx, law.params);
    const sides: BendDef[] = [];
    /** `v`, a side or condition of the law: a call of its own def `law.<law>.<place>` when it needs one. */
    const side = (v: Value, k: K, place: string, what: string): Expr => {
      if (!needsDef(v)) return value(cx, v, k, scope);
      const name = `law.${law.name}.${place}`;
      const lowered = lowerFunction({ id: name, name, doc: [`${what} of the law ${law.name}.`], params: law.params, ret: k, body: [{ s: "return", value: v, at: law.at }], at: law.at }, name, "side", module);
      sides.push(...lowered.defs);
      own.push(...lowered.problems);
      return { t: "call", fn: inModule(name), args: params.map((p) => ({ t: "var", name: p.name })) };
    };
    const given = law.given.map((when, i) => side(when, BOOL, `given${i + 1}`, `Condition ${i + 1}`));
    const lhs = side(law.lhs, law.k, "left", "The left side");
    const rhs = side(law.rhs, law.k, "right", "The right side");
    if (!isBendName(law.name)) own.push({ where: law.at, problem: `law name ${law.name} isn't a plain Bend name`, fix: "name the law with lowercase letters, digits and _" });
    if (own.length) {
      problems.push(...own);
      continue;
    }
    defs.push(...sides);
    out.push({ doc: law.doc, name: law.name, params: params.map((p) => ({ name: p.name, type: typeOf(cx, p.k) })), given, lhs, rhs, type: typeOf(cx, law.k) });
  }
  return { laws: out, defs, problems };
}
