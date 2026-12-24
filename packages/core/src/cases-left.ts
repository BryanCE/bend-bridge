/**
 * Which cases a variable can still be at each place that picks by them: what every path that gets there leaves of them. A branch can have
 * no arm for a case that no path brings, since the host's own compiler knows it is gone, and Bend has to be given one.
 *
 * It reads functions in the form `direct` gives, where one variable never goes by two names.
 *
 * @module
 */
import { casesOfType, tagsOf } from "./cases.ts";
import { type Cases, type HostFn, isInside, type LoopStmt, mapOwnValues, mapParts, movedTo, partsOf, presentOf, roundVariables, sidesOf, type Stmt, tagsByArm, type Value, withSides } from "./host-ir.ts";
import type { Decl, K } from "./ir.ts";

/** What is known at one point: the type of each variable, and the tags it can still have. One with no tags here can have any of its type's. */
export type Known = { readonly kinds: ReadonlyMap<string, K>; readonly left: ReadonlyMap<string, readonly string[]> };

/** Statements with the tags each `branch` and `cases` in them can meet, and what is known after them: undefined when no path gets past them. */
type Walked<T> = { readonly to: T; readonly after: Known | undefined };

/** The paths that left a round of a loop, by how. */
type Ends = { readonly continue: Known[]; readonly break: Known[] };

/** `known` without `name` and what it holds inside it. */
const without = ({ kinds, left }: Known, name: string): { kinds: Map<string, K>; left: Map<string, readonly string[]> } => {
  const isGone = (host: string): boolean => host === name || isInside(name, host);
  return { kinds: new Map([...kinds].filter(([host]) => !isGone(host))), left: new Map([...left].filter(([host]) => !isGone(host))) };
};

/** What is known where the paths `first` and `others` meet. */
const met = (first: Known, ...others: readonly Known[]): Known => {
  const ends = [first, ...others];
  const kinds = new Map([...first.kinds].filter(([name]) => others.every((x) => x.kinds.has(name))));
  const left = new Map([...kinds.keys()].flatMap((name) => {
    const tags = ends.map((x) => x.left.get(name));
    return tags.includes(undefined) ? [] : [[name, [...new Set(tags.flatMap((x) => x ?? []))]] as const];
  }));
  return { kinds, left };
};

/** {@link met}, for the paths that get there; undefined when none does. */
const joined = (ends: readonly (Known | undefined)[]): Known | undefined => {
  const [first, ...others] = ends.filter((x) => x !== undefined);
  return first && met(first, ...others);
};

const isSame = (a: Known, b: Known): boolean => a.kinds.size === b.kinds.size && a.left.size === b.left.size && [...a.left].every(([name, tags]) => tags.length === b.left.get(name)?.length);

const walkerOf = (decls: ReadonlyMap<string, Decl>) => {
  /** `known` where variable `name` is one of `tags`; undefined when there are none, so no path gets there. */
  const narrowed = (known: Known, name: string, tags: readonly string[]): Known | undefined => {
    if (!tags.length) return undefined;
    const [only, ...others] = tags;
    const holds = others.length ? undefined : casesOfType(known.kinds.get(name), decls).find((c) => c.tag === only)?.holds;
    return { kinds: holds ? new Map(known.kinds).set(presentOf(name), holds) : known.kinds, left: new Map(known.left).set(name, tags) };
  };

  /** The tags that `v`, a value of type `k`, can have, and those of its type. `left` is what an earlier walk of the same place found. */
  const tagsAt = (known: Known, k: K | undefined, v: Value, left: readonly string[] | undefined): { readonly all: readonly string[]; readonly here: readonly string[] } => {
    const all = tagsOf(k, decls);
    return { all, here: (given(v, known) ?? all).filter((tag) => !left || left.includes(tag)) };
  };

  /** What is known in each arm of `v`, and last in its `otherwise`; undefined where no path gets. */
  const inSides = (v: Cases, known: Known): readonly (Known | undefined)[] => {
    const { all, here } = tagsAt(known, v.type, v.on, v.left);
    const inside = bound(known, v.name, v.type, undefined);
    // Lowering refuses a type with no tags.
    if (!all.length) return [...v.arms, undefined].map(() => inside);
    return tagsByArm(v.arms, here).map((tags) => {
      const at = narrowed(inside, v.name, tags);
      return at && v.on.v === "var" ? narrowed(at, v.on.name, tags) : at;
    });
  };

  /** The tags `v` can have, as far as they can be told; undefined when it can have any of its type's. */
  const given = (v: Value, known: Known): readonly string[] | undefined => {
    const either = (sides: readonly (readonly string[] | undefined)[]) => (sides.includes(undefined) ? undefined : [...new Set(sides.flatMap((x) => x ?? []))]);
    if (v.v === "var") return known.left.get(v.name);
    if (v.v === "make") return v.tag === undefined ? undefined : [v.tag];
    if (v.v === "wrap") return [v.is];
    if (v.v === "none" || v.v === "some") return [v.v];
    if (v.v === "lit") return typeof v.value === "boolean" ? [String(v.value)] : undefined;
    if (v.v === "pick") return either([given(v.yes, known), given(v.no, known)]);
    if (v.v !== "cases") return undefined;
    const inside = inSides(v, known);
    return either(partsOf(v).slice(1).flatMap((side, i) => { const at = inside[i]; return at ? [given(side, at)] : []; }));
  };

  /** `known` where `name`, of type `k`, holds `v`; `v` is undefined for a name whose value isn't known. */
  const bound = (known: Known, name: string, k: K, v: Value | undefined): Known => {
    if (v?.v === "var" && v.name === name) return known;
    const { kinds, left } = without(known, name);
    kinds.set(name, k);
    const tags = v && tagsOf(k, decls).length > 0 ? given(v, known) : undefined;
    if (tags) left.set(name, tags);
    if (v?.v !== "var") return { kinds, left };
    // What the variable holds inside it goes with its value.
    for (const [host, inner] of known.kinds) {
      const to = isInside(v.name, host) ? movedTo(host, v.name, name) : undefined;
      const tagsInside = known.left.get(host);
      if (to !== undefined) kinds.set(to, inner);
      if (to !== undefined && tagsInside) left.set(to, tagsInside);
    }
    return { kinds, left };
  };

  const value = (v: Value, known: Known): Value => {
    if (v.v === "bind") return { ...v, value: value(v.value, known), body: value(v.body, bound(known, v.name, v.k, v.value)) };
    if (v.v !== "cases") return mapParts(v, (part) => value(part, known));
    const { all, here } = tagsAt(known, v.type, v.on, v.left);
    const inside = inSides(v, known);
    return mapParts(here.length < all.length ? { ...v, left: here } : v, (part, place) => {
      const at = place === 0 ? known : inside[place - 1];
      return at ? value(part, at) : part;
    });
  };

  const list = (stmts: readonly Stmt[], start: Known | undefined, ends: Ends | undefined): Walked<readonly Stmt[]> => {
    let here = start;
    const to = stmts.map((s) => {
      if (!here) return s;
      const one = statement(mapOwnValues(s, (v) => (here ? value(v, here) : v)), here, ends);
      here = one.after;
      return one.to;
    });
    return { to, after: here };
  };

  /** `s` with each of its sides walked from what is known there, and what is known where those meet. */
  const parted = (s: Stmt, starts: readonly (Known | undefined)[], ends: Ends | undefined): Walked<Stmt> => {
    const sides = sidesOf(s).map((side, i) => list(side, starts[i], ends));
    let i = 0;
    return { to: withSides(s, (side) => sides[i++]?.to ?? side), after: joined(sides.map((x) => x.after)) };
  };

  /** A loop, walked with what holds at the start of every round: what no number of rounds before it has changed. */
  const looped = (s: LoopStmt, known: Known): Walked<Stmt> => {
    const own: Ends = { continue: [], break: [] };
    const body = list(s.body, roundVariables(s).reduce((at, x) => bound(at, x.name, x.k, undefined), known), own);
    const next = met(known, ...(body.after ? [body.after] : []), ...own.continue);
    return isSame(next, known) ? { to: { ...s, body: body.to }, after: met(known, ...own.break) } : looped(s, next);
  };

  /** `s`, whose own values are walked, and what is inside it. */
  const statement = (s: Stmt, known: Known, ends: Ends | undefined): Walked<Stmt> => {
    switch (s.s) {
      case "return": return { to: s, after: undefined };
      case "continue":
      case "break": {
        ends?.[s.s].push(known);
        return { to: s, after: undefined };
      }
      case "let": return { to: s, after: bound(known, s.name, s.k, s.value) };
      case "set": {
        const k = known.kinds.get(s.name);
        return { to: s, after: k ? bound(known, s.name, k, s.value) : known };
      }
      case "each":
      case "count": return looped(s, known);
      case "if": return parted(s, [known, known], ends);
      case "branch": {
        const { all, here } = tagsAt(known, known.kinds.get(s.on), { v: "var", name: s.on, at: s.at }, s.left);
        // Lowering refuses a branch on a type with no tags.
        if (!all.length) return parted(s, [...s.arms, undefined].map(() => known), ends);
        return parted(here.length < all.length ? { ...s, left: here } : s, tagsByArm(s.arms, here).map((tags) => narrowed(known, s.on, tags)), ends);
      }
    }
  };

  return list;
};

/** `fn` with the tags that can get to each `branch` and `cases` in it, where that is fewer than its type has. */
export const withCasesLeft = (fn: HostFn, decls: ReadonlyMap<string, Decl>): HostFn => ({
  ...fn, body: walkerOf(decls)(fn.body, { kinds: new Map(fn.params.map((p) => [p.name, p.k])), left: new Map() }, undefined).to,
});

/** Whether some path through `stmts` from `known` runs past their end. */
export const runsPast = (stmts: readonly Stmt[], known: Known, decls: ReadonlyMap<string, Decl>): boolean => walkerOf(decls)(stmts, known, undefined).after !== undefined;
