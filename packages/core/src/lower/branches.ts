/**
 * Branches on a variable's case, and the ways a path leaves a round of a loop.
 *
 * @module
 */
import type { Arm, Expr, Tail } from "../bend-term.ts";
import type { Case } from "../cases.ts";
import { runsPast } from "../cases-left.ts";
import { armOf, callsOf, isSetBy, looksInside, setIn, sourceName, type Stmt, within } from "../host-ir.ts";
import { call, type DefCx, joined, lift, sharedRest } from "./defs.ts";
import { casesHere } from "./reads.ts";
import { after, type Bound, onlyEnds, type Scope, type Then } from "./scope.ts";
import { ctor, open, problem, standIn, tagged, value } from "./values.ts";

export type Branch = Extract<Stmt, { s: "branch" }>;

type Jump = Extract<Stmt, { s: "continue" | "break" }>;

/** Whether some path through `stmts` runs past their end, from what `scope` knows of its variables. */
const falls = (cx: DefCx, stmts: readonly Stmt[], { vars }: Scope): boolean => {
  const kinds = new Map([...vars].map(([host, b]) => [host, b.k]));
  const left = new Map([...vars].flatMap(([host, b]) => (b.kind === "case" && b.c.tag !== undefined ? [[host, [b.c.tag]] as const] : [])));
  return runsPast(stmts, { kinds, left }, cx.decls);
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

/** How many times in all a function's statements are written out again: a loop starts new defs, and each may have {@link COPIES}. */
const ALL_COPIES = 4 * COPIES;

/** How many where they call the function itself, which only the def that matches its parameters can do. A function that takes more is refused. */
const SELF_CALL_COPIES = 16 * COPIES;

/** Whether writing `stmts` out again costs no more than a call of them: they end their path, and return no value that chooses between others. */
const isShort = (stmts: readonly Stmt[]): boolean => {
  const [first, ...rest] = stmts;
  if (first?.s === "let" && first.value.v === "var") return isShort(rest);
  return onlyEnds(stmts) && (first?.s !== "return" || !within(first.value).some((v) => v.v === "cases" || v.v === "pick" || v.v === "when" || v.v === "bind"));
};

/** Whether `stmts`, which a branch would write out `times` times, go to a def that its paths share: past the limits they would be too many. */
const isShared = (cx: DefCx, stmts: readonly Stmt[], scope: Scope, times: number): boolean => {
  if (times < 2) return false;
  const isOwn = !scope.own && callsOf(stmts).includes(cx.fn.id);
  const [inDef, inAll] = isOwn ? [SELF_CALL_COPIES, SELF_CALL_COPIES] : [COPIES, ALL_COPIES];
  const isPast = scope.copies * times > inDef || cx.copies.made + times - 1 > inAll;
  if (!isPast) cx.copies.made += times - 1;
  return isPast;
};

export const branch = (cx: DefCx, stmts: readonly Stmt[], first: Branch, rest: readonly Stmt[], scope: Scope, then: Then): Tail => {
  const on = scrutinee(cx, first, scope);
  if (!on.ok) return on.hole;
  const { b, cases } = on;
  // A case already known on this path takes its arm with no match.
  if (b.kind === "case") return cx.block(cx, [...armOf(first, b.c.tag), ...rest], scope, then);
  if (!scope.matchable.includes(b.bend)) return call(cx, lift(cx, "on", b.bend, stmts, scope, then, b.bend), scope);

  const here = casesHere(cases, undefined, first.left);
  const bodyOf = (c: Case): readonly Stmt[] => armOf(first, c.tag);
  const falling = here.filter((c) => falls(cx, bodyOf(c), open(cx, scope, b, c).scope));
  const [body = []] = falling.map(bodyOf);
  const sets = new Set(setIn(falling.flatMap(bodyOf)));
  const goesOn = falling.length > 1 && !onlyEnds(rest);
  // A `return` goes in each arm, and a long one is a copy like any other.
  const isCopied = goesOn ? looksInside(first.on, rest) && !isSetBy(sets, first.on) : falling.length > 1 && !isShort(rest);
  /** Whether what follows the branch is written after it, once, since every case that goes on does the same first. */
  const isCommon = goesOn && !isCopied && !looksInside(first.on, body) && falling.every((c) => bodyOf(c) === body);
  const own = isCommon ? here.filter((c) => !falling.includes(c)) : here;
  const timesWritten = (c: Case): number => (isShort(bodyOf(c)) ? 1 : own.filter((x) => bodyOf(x) === bodyOf(c)).length);
  const times = Math.max(isCopied ? falling.length : 1, ...own.map(timesWritten));
  const isPast = isShared(cx, stmts, scope, times);
  const onward: Then | undefined = goesOn && !isCopied && !isCommon ? { go: "helper", helper: lift(cx, "after", b.bend, rest, joined(cx, scope, [...sets]), then) } : undefined;

  const arm = (c: Case): Arm => {
    const opened = open(cx, scope, b, c);
    const inArm: Scope = { ...opened.scope, copies: isPast ? scope.copies : scope.copies * times };
    const next: Then | undefined = onward ?? (isPast && isCopied && falling.includes(c) ? { go: "helper", helper: sharedRest(cx, "after", b.bend, rest, joined(cx, inArm, [...sets]), then) } : undefined);
    const does = next || isCommon ? bodyOf(c) : [...bodyOf(c), ...rest];
    const path = isPast && timesWritten(c) > 1 ? call(cx, sharedRest(cx, "on", b.bend, does, inArm, next ?? then), inArm) : cx.block(cx, does, inArm, next ?? then);
    return { ctor: ctor(cx, c), binds: opened.binds, body: path };
  };
  /** The arm of a case that no path brings here. */
  const unmet = (c: Case): Arm => {
    const stands = standIn(cx, cx.returns, first.at);
    return stands ? { ctor: ctor(cx, c), binds: open(cx, scope, b, c).binds, body: value(cx, stands, cx.returns, scope) } : arm(c);
  };

  if (!isCommon) return { t: "match", on: b.bend, arms: cases.map((c) => (here.includes(c) ? arm(c) : unmet(c))) };
  const arms = own.map(arm);
  const common = cx.block(cx, [...body, ...rest], { ...scope, matchable: after(scope, b.bend) }, then);
  return arms.length ? { t: "match", on: b.bend, arms, rest: common } : common;
};

/** Leave a round of the nearest loop: by the function that goes on with it, or with what follows it. */
export const jump = (cx: DefCx, s: Jump, scope: Scope): Tail => {
  const { loop: around } = scope;
  if (!around) return problem(cx, s.at, `a \`${s.s}\` is outside a loop`, "write it inside the loop it is for");
  return s.s === "continue" ? call(cx, around.next, scope) : cx.block(cx, around.after.stmts, { ...scope, loop: around.outer }, around.after.onward);
};
