/**
 * Values and `if`s that choose a side, each by a def that matches what it is chosen by.
 *
 * @module
 */
import type { Expr, Tail } from "../bend-term.ts";
import { type Cases, innerOf, optionalOf, presentOf, type Stmt, type Value, valueFor } from "../host-ir.ts";
import { BOOL, type K } from "../ir.ts";
import type { Branch } from "./branches.ts";
import { call, computed, type DefCx, define, docOf, lift, once, rebind } from "./defs.ts";
import { type Bind, type Is, type Pick, readNames, unnamed, unopened, type When } from "./reads.ts";
import { copied, type Scope, type Then, withLocal } from "./scope.ts";
import { bindParams, fresh, problem, tagged, typed, typeOf, value } from "./values.ts";

/** Compute an `if`'s condition and branch on it in a helper that takes it first. */
export const chosen = (cx: DefCx, s: Extract<Stmt, { s: "if" }>, rest: readonly Stmt[], scope: Scope, then: Then): Tail =>
  computed(cx, s.cond, BOOL, [s, ...rest], scope, then, (x, at) => {
    const reads = readNames(s.cond, at);
    const bend = fresh(cx, `if_${reads}`, at);
    // No host variable has a space in its name, so the condition's can't clash with one.
    const cond = `if ${bend}`;
    const on: Branch = { s: "branch", on: cond, arms: [{ tags: ["true"], body: s.yes }], otherwise: s.no, at: s.at };
    return call(cx, lift(cx, "if", reads, [on, ...rest], withLocal(at, cond, bend, BOOL), then, bend), at, { host: cond, value: x() });
  });

/** Return what `v` gives by the branch `sidesOn` makes on `of`, a value of type `k`, from a helper that takes that value first; and the call of it. `sidesOn` gets the variable that holds the value there. */
const choice = (cx: DefCx, role: "pick" | "when" | "cases", v: Pick | When | Cases, of: Value, k: K, scope: Scope, sidesOn: (tested: string) => Omit<Branch, "s" | "on" | "at">): Expr => {
  const { at } = v;
  const reads = readNames(of, scope);
  const bend = fresh(cx, `${role}_${reads}`, scope);
  // No host variable has a space in its name, so this value's can't clash with one.
  const tested = `${role} ${cx.choices.size}`;
  const on: Branch = cx.choices.get(v) ?? { s: "branch", on: tested, ...sidesOn(tested), at };
  cx.choices.set(v, on);
  const chooses = lift(cx, role, reads, [on], withLocal(scope, on.on, bend, k), { go: "nowhere", at }, bend);
  return call(cx, chooses, scope, { host: on.on, value: value(cx, of, k, scope) });
};

/** Return the side of `v` its condition chooses. */
export const pick = (cx: DefCx, v: Pick, scope: Scope): Expr => {
  const side = (value: Value): readonly Stmt[] => [{ s: "return", value, at: v.at }];
  return choice(cx, "pick", v, v.cond, BOOL, scope, () => ({ arms: [{ tags: ["true"], body: side(v.yes) }], otherwise: side(v.no) }));
};

/** Return the side of `v` for whether its optional value is present. */
export const when = (cx: DefCx, v: When, scope: Scope): Expr => {
  const k = typed(cx, v.of, scope);
  // A value with no type has a problem, which lowering it reports.
  if (!k) return value(cx, v.of, optionalOf(cx.returns), scope);
  const side = (value: Value): Stmt => ({ s: "return", value, at: v.at });
  return choice(cx, "when", v, v.of, k, scope, (tested) => ({
    arms: [{ tags: ["some"], body: [{ s: "let", name: v.name, k: innerOf(k), value: { v: "var", name: presentOf(tested), at: v.at }, at: v.at }, side(v.some)] }],
    otherwise: [side(v.none)],
  }));
};

/** Return the body of `v` from a helper that takes the value it names first; and the call of it. */
export const bind = (cx: DefCx, v: Bind, scope: Scope): Expr => {
  const inner = rebind(cx, scope, v.name, v.k);
  const gives = lift(cx, "let", inner.bend, [{ s: "return", value: v.body, at: v.at }], inner.scope, { go: "nowhere", at: v.at }, inner.bend);
  return call(cx, gives, scope, { host: v.name, value: value(cx, v.value, v.k, scope) });
};

/** Return the value `v` has for the case its union value is. */
export const cases = (cx: DefCx, v: Cases, scope: Scope): Expr => {
  const held = v.on.v === "var" ? scope.vars.get(v.on.name) : undefined;
  const at = held?.kind === "case" && v.on.v === "var" ? copied(scope, v.name, v.on.name) : undefined;
  if (at && held?.kind === "case") {
    // A case already known on this path has its value with no match.
    const side = valueFor(v, held.c.tag);
    return unnamed(side) || unopened(side, at, cx.decls) !== undefined ? once(cx, "cases", readNames(v.on, scope), side, at) : value(cx, side, cx.returns, at);
  }
  const known = [v.name, ...(v.on.v === "var" ? [v.on.name] : [])];
  return choice(cx, "cases", v, v.on, v.type, scope, (tested) => {
    const side = (value: Value): readonly Stmt[] => [...known.map((name): Stmt => ({ s: "let", name, k: v.type, value: { v: "var", name: tested, at: v.at }, at: v.at })), { s: "return", value, at: v.at }];
    return { arms: v.arms.map((arm) => ({ tags: arm.tags, body: side(arm.value) })), otherwise: side(v.otherwise), ...(v.left && { left: v.left }) };
  });
};

/** Match the value `v` tests over every case of its type, in a helper that returns whether it is one of the tags; and the call of it. */
export const is = (cx: DefCx, v: Is, scope: Scope): Expr => {
  if (!tagged(cx, v.type)) return problem(cx, v.at, "the value tested here isn't a union, a set of string literals or a boolean, so it has no tag to test", "test a tagged union's tag");
  const reads = readNames(v.of, scope);
  const tested = `is_${reads}`;
  const answer = (value: boolean): readonly Stmt[] => [{ s: "return", value: { v: "lit", k: BOOL, value, at: v.at }, at: v.at }];
  const on: Branch = { s: "branch", on: tested, arms: [{ tags: v.tags, body: answer(true) }], otherwise: answer(false), at: v.at };
  const { scope: own, params } = bindParams(cx, [{ name: tested, k: v.type }]);
  const body = cx.block(cx, [on], own, { go: "nowhere", at: v.at });
  const type = typeOf(cx, v.type);
  const written = [...cx.helpers.values()].find((h) => h.doc[0] === docOf(cx, "is", reads) && h.params[0]?.type === type && JSON.stringify(h.body) === JSON.stringify(body));
  const test = written?.name ?? define(cx, "is", reads, params.map((p) => ({ name: p.name, type })), () => body);
  return { t: "call", fn: test, args: [value(cx, v.of, v.type, scope)] };
};
