/**
 * Branches on a variable's case, and the ways a path leaves a round of a loop.
 *
 * @module
 */
import type { Arm, Expr, Tail } from "../bend-term.ts";
import type { Case } from "../cases.ts";
import { armOf, looksInside, setIn, sourceName, type Stmt } from "../host-ir.ts";
import { call, type DefCx, joined, lift, sharedRest } from "./defs.ts";
import { after, type Bound, onlyEnds, type Scope, type Then, withLocal } from "./scope.ts";
import { ctor, open, problem, tagged } from "./values.ts";

export type Branch = Extract<Stmt, { s: "branch" }>;

type Jump = Extract<Stmt, { s: "continue" | "break" }>;

/** Whether some path through `stmts` runs past their end. */
const falls = (cx: DefCx, stmts: readonly Stmt[], scope: Scope): boolean => {
  const [s, ...rest] = stmts;
  if (!s) return true;
  switch (s.s) {
    case "return":
    case "continue":
    case "break": return false;
    case "let": return falls(cx, rest, withLocal(scope, s.name, s.name, s.k));
    case "set": return falls(cx, rest, joined(cx, scope, [s.name]));
    case "each":
    case "count": return falls(cx, rest, joined(cx, scope, setIn(s.body)));
    case "if": return (falls(cx, s.yes, scope) || falls(cx, s.no, scope)) && falls(cx, rest, scope);
    case "branch": {
      const b = scope.vars.get(s.on);
      const cases = b?.kind === "case" ? [b.c] : ((b && tagged(cx, b.k)?.cases) ?? []);
      return cases.some((c) => falls(cx, armOf(s, c.tag), b?.kind === "plain" ? open(cx, scope, b, c).scope : scope)) && falls(cx, rest, scope);
    }
  }
};

/** What a branch matches on: its variable and that variable's cases, or the hole left by a problem. */
const scrutinee = (cx: DefCx, s: Branch, scope: Scope): { readonly ok: true; readonly b: Bound; readonly cases: readonly Case[] } | { readonly ok: false; readonly hole: Expr } => {
  const b = scope.vars.get(s.on);
  if (!b) return { ok: false, hole: problem(cx, s.at, `\`${sourceName(s.on)}\` isn't a parameter or local of this function`, "branch on a parameter's or local's tag") };
  const type = tagged(cx, b.k);
  if (!type) return { ok: false, hole: problem(cx, s.at, `\`${sourceName(s.on)}\` isn't a union, a set of string literals or a boolean, so it has no tag to branch on`, "branch on a tagged union's tag") };
  const { cases } = type;
  for (const tag of s.arms.flatMap((a) => a.tags)) if (!cases.some((c) => c.tag === tag)) problem(cx, s.at, `${type.name} has no case ${JSON.stringify(tag)}`, `use one of ${cases.map((c) => JSON.stringify(c.tag)).join(", ")}`);
  return { ok: true, b, cases };
};

/** How many paths of one def the same statements are written out for. Each branch whose cases the statements after it depend on would multiply that. */
export const COPIES = 64;

export const branch = (cx: DefCx, stmts: readonly Stmt[], first: Branch, rest: readonly Stmt[], scope: Scope, then: Then): Tail => {
  const on = scrutinee(cx, first, scope);
  if (!on.ok) return on.hole;
  const { b, cases } = on;
  // A case already known on this path takes its arm with no match.
  if (b.kind === "case") return cx.block(cx, [...armOf(first, b.c.tag), ...rest], scope, then);
  if (!scope.matchable.includes(b.bend)) return call(cx, lift(cx, "on", b.bend, stmts, scope, then, b.bend), scope);

  const arm = (c: Case, body: readonly Stmt[], next: Then, copies = scope.copies): Arm => {
    const opened = open(cx, scope, b, c);
    return { ctor: ctor(cx, c), binds: opened.binds, body: cx.block(cx, body, { ...opened.scope, copies }, next) };
  };
  const falling = cases.filter((c) => falls(cx, armOf(first, c.tag), open(cx, scope, b, c).scope));
  const sets = setIn(falling.flatMap((c) => armOf(first, c.tag)));
  if (falling.length < 2 || onlyEnds(rest)) return { t: "match", on: b.bend, arms: cases.map((c) => arm(c, [...armOf(first, c.tag), ...rest], then)) };
  if (looksInside(first.on, rest) && !sets.includes(first.on)) {
    const copies = scope.copies * falling.length;
    return {
      t: "match", on: b.bend, arms: cases.map((c) => {
        const once = copies > COPIES && falling.includes(c) ? sharedRest(cx, b.bend, rest, joined(cx, open(cx, scope, b, c).scope, sets), then) : undefined;
        return once ? arm(c, armOf(first, c.tag), { go: "helper", helper: once }) : arm(c, [...armOf(first, c.tag), ...rest], then, copies);
      }),
    };
  }

  const body = armOf(first, falling[0]!.tag);
  if (looksInside(first.on, body) || falling.some((c) => armOf(first, c.tag) !== body)) {
    const next: Then = { go: "helper", helper: lift(cx, "after", b.bend, rest, joined(cx, scope, sets), then) };
    return { t: "match", on: b.bend, arms: cases.map((c) => arm(c, armOf(first, c.tag), next)) };
  }
  const arms = cases.filter((c) => !falling.includes(c)).map((c) => arm(c, armOf(first, c.tag), then));
  const common = cx.block(cx, [...body, ...rest], { ...scope, matchable: after(scope, b.bend) }, then);
  return arms.length ? { t: "match", on: b.bend, arms, rest: common } : common;
};

/** Leave a round of the nearest loop: by the function that goes on with it, or with what follows it. */
export const jump = (cx: DefCx, s: Jump, scope: Scope): Tail => {
  const { loop: around } = scope;
  if (!around) return problem(cx, s.at, `a \`${s.s}\` is outside a loop`, "write it inside the loop it is for");
  return s.s === "continue" ? call(cx, around.next, scope) : cx.block(cx, around.after.stmts, { ...scope, loop: around.outer }, around.after.onward);
};
