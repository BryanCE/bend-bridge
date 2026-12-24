/**
 * Statement lists: what a def returns.
 *
 * @module
 */
import type { Tail } from "../bend-term.ts";
import { mapOwnValues, mapParts, ownValues, partName, type PartRead, readsOf, type Stmt, type Value } from "../host-ir.ts";
import { declOf } from "../ir.ts";
import { branch, jump } from "./branches.ts";
import { chosen } from "./choices.ts";
import { call, computed, type DefCx, lift, rebind } from "./defs.ts";
import { loop } from "./loops.ts";
import { opensFor, unnamed } from "./reads.ts";
import { copied, type Scope, straightTo, type Then, withLocal } from "./scope.ts";
import { fresh, noElement, problem, typed } from "./values.ts";

/** Give a local its value and run `rest`: in a helper that takes it first, unless the value is a variable or nothing here reads it. */
const assigned = (cx: DefCx, s: Extract<Stmt, { s: "let" | "set" }>, rest: readonly Stmt[], scope: Scope, then: Then): Tail => {
  const k = s.s === "let" ? s.k : scope.vars.get(s.name)?.k;
  if (!k) return problem(cx, s.at, `\`${s.name}\` is given a new value where it isn't a local of this function`, "declare it as a local first");
  const copy = s.value.v === "var" ? copied(scope, s.name, s.value.name) : undefined;
  if (copy) return cx.block(cx, rest, copy, then);
  return computed(cx, s.value, k, [s, ...rest], scope, then, (x, at) => {
    const next = straightTo({ stmts: rest, onward: then }, at.loop);
    if (next) return call(cx, next, at, { host: s.name, value: x() });
    const inner = rebind(cx, at, s.name, k);
    return call(cx, lift(cx, "let", inner.bend, rest, inner.scope, then, inner.bend), at, { host: s.name, value: x() });
  });
};

/** Bind the value `read` reads its part from to a local, and run `stmts`, whose first statement needs `read`, with the part read from that local. */
const named = (cx: DefCx, read: PartRead, stmts: readonly [Stmt, ...Stmt[]], scope: Scope, then: Then): Tail => {
  const { of } = read;
  const k = typed(cx, of, scope);
  // A value with no type has a problem, which lowering it reports.
  if (!k) return computed(cx, of, cx.returns, stmts, scope, then, (x) => x());
  if (!opensFor(read, declOf(k, cx.decls))) return read.v === "item" ? noElement(cx, read) : problem(cx, read.at, `\`${read.field}\` is read from a value whose case isn't known`, "give the value a name, branch on its tag, and read the field inside the branch");
  return computed(cx, of, k, stmts, scope, then, (x, at) => {
    // No host variable has a space in its name, so this local's can't clash with one.
    const host = `of ${at.made.size}`;
    const bend = fresh(cx, of.v === "field" ? of.field : of.v === "item" ? `item${of.index}` : `of_${partName(read)}`, at);
    const inLocal = (v: Value): Value => (v === read ? { ...read, of: { v: "var", name: host, at: of.at } } : mapParts(v, inLocal));
    const [first, ...rest] = stmts;
    const inner: Scope = { ...withLocal(at, host, bend, k), made: new Map(at.made).set(host, readsOf(of).flatMap((n) => at.made.get(n) ?? [n])) };
    return call(cx, lift(cx, "let", bend, [mapOwnValues(first, inLocal), ...rest], inner, then, bend), at, { host, value: x() });
  });
};

/** What a path returns that runs `stmts` and then goes on to `then`. */
export const block = (cx: DefCx, stmts: readonly Stmt[], scope: Scope, then: Then): Tail => {
  const [first, ...rest] = stmts;
  if (!first) return then.go === "helper" ? call(cx, then.helper, scope) : problem(cx, then.at, "a path through this function reaches its end without returning", "return a value on every path");
  const [read] = ownValues(first).flatMap((v) => unnamed(v) ?? []);
  if (read) return named(cx, read, [first, ...rest], scope, then);
  switch (first.s) {
    case "return": return computed(cx, first.value, cx.returns, [first], scope, then, (x) => x());
    case "let":
    case "set": return assigned(cx, first, rest, scope, then);
    case "each":
    case "count": return loop(cx, first, rest, scope, then);
    case "continue":
    case "break": return jump(cx, first, scope);
    case "if": return chosen(cx, first, rest, scope, then);
    case "branch": return branch(cx, stmts, first, rest, scope, then);
  }
};
