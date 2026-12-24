/**
 * How far each value reaches on a path, and what the path's conditions say of it.
 *
 * @module
 */
import { tagsOf } from "../cases.ts";
import { bodyVariables, type Cases, type Fold, innerOf, type LoopStmt, partName, roundVariables, type Series, type Stmt, tagsByArm, type Value, type Where, type WithBody } from "../host-ir.ts";
import { declOf, type K, NAT } from "../ir.ts";
import type { OpName } from "../ops.ts";
import { ARITHMETIC, EXACT, hull, isArithmetic, meet, most, type Range, widest } from "./intervals.ts";
import { atItem, fact, fieldRange, heldIn, holding, isAtLeast, isNotZero, keyOf, namesInside, naming, type Path, sameNumber, typeOf, type WalkCx, type When } from "./path.ts";
import { bothOver, COUNT, either, itemReach, listReach, NOTHING_OVER, pastType, POSITION, rangeOf, type Reach, UNKNOWN } from "./reach.ts";

export type Pick = Extract<Value, { v: "pick" }>;

export type Bind = Extract<Value, { v: "bind" }>;

export type Branch = Extract<Stmt, { s: "branch" }>;

type Relation = "eq" | "ne" | "lt" | "le" | "gt" | "ge";

const RELATIONS: Readonly<Partial<Record<OpName, Relation>>> = {
  "nat.eq": "eq", "nat.ne": "ne", "nat.lt": "lt", "nat.le": "le", "nat.gt": "gt", "nat.ge": "ge",
  "u32.eq": "eq", "u32.ne": "ne", "u32.lt": "lt", "u32.le": "le", "u32.gt": "gt", "u32.ge": "ge",
  "int.eq": "eq", "int.ne": "ne", "int.lt": "lt", "int.le": "le", "int.gt": "gt", "int.ge": "ge",
};

const OPPOSITE: Readonly<Record<Relation, Relation>> = { eq: "ne", ne: "eq", lt: "ge", ge: "lt", gt: "le", le: "gt" };

/** `path` inside the body of `v`, where its name is the value it holds, by the same key. */
export const inBind = (cx: WalkCx, path: Path, v: Bind): Path => {
  const { range, over } = reachOf(cx, path, v.value);
  const names = new Map(naming(cx, path, v.name, v.value, v.k, over));
  const held = names.get(v.name);
  if (held) names.set(v.name, { ...held, from: { value: v.value, names: path.names } });
  return { ...path, names, ranges: range ? new Map(path.ranges).set(keyOf(cx, path, v.value), range) : path.ranges };
};

/** How far a value of declared type `k` reaches that is built from `parts`, each by the name its type has for it. */
const builtReach = (cx: WalkCx, path: Path, k: K, parts: Iterable<readonly [string, Value]>): Reach => {
  const decl = declOf(k, cx.decls);
  let over = NOTHING_OVER;
  for (const [name, x] of parts) {
    const held = reachOf(cx, path, x);
    over = bothOver(over, held.over);
    if (decl) over = bothOver(over, pastType(`${decl.name}.${name}`, fieldRange(cx, decl, name), held.range));
  }
  return { range: undefined, over };
};

/** How far `v` reaches by how it is computed, before what the path's conditions say of it. */
export const computed = (cx: WalkCx, path: Path, v: Value): Reach => {
  switch (v.v) {
    case "is":
    case "none": return UNKNOWN;
    case "wrap":
    case "some": return reachOf(cx, path, v.value);
    case "when": return either(reachOf(cx, whenPresent(cx, path, v), v.some), reachOf(cx, path, v.none));
    case "bind": return reachOf(cx, inBind(cx, path, v), v.body);
    case "var": return { range: undefined, over: path.names.get(v.name)?.over ?? NOTHING_OVER };
    case "lit": return typeof v.value === "number" && Number.isInteger(v.value) ? { range: { lo: BigInt(v.value), hi: BigInt(v.value) }, over: NOTHING_OVER } : UNKNOWN;
    case "op": {
      const same = sameNumber(v);
      if (same) return reachOf(cx, path, same);
      if (v.op === "string.length") return { range: COUNT, over: NOTHING_OVER };
      const [a, b = a] = v.args;
      return a && b && isArithmetic(v.op) ? { range: ARITHMETIC[v.op](numberOf(cx, path, a), numberOf(cx, path, b)), over: NOTHING_OVER } : UNKNOWN;
    }
    case "call":
      if (v.fn === cx.fn.id && cx.counter !== undefined) cx.countsFrom = most(cx.countsFrom, numberOf(cx, path, { v: "var", name: cx.counter, at: v.at }).hi);
      return cx.call(v.fn, v.args.map((x) => reachOf(cx, path, x)));
    case "field":
    case "item": {
      const decl = declOf(typeOf(cx, path, v.of), cx.decls);
      const own = decl && fieldRange(cx, decl, partName(v));
      const { over } = reachOf(cx, path, v.of);
      return { range: own && (over.get(`${decl.name}.${partName(v)}`) ?? own), over };
    }
    case "pick":
    case "cases": {
      const [first = UNKNOWN, ...others] = sidesOf(cx, path, v).map((side) => reachOf(cx, side.path, side.value));
      return others.reduce(either, first);
    }
    case "make": return builtReach(cx, path, v.type, v.fields);
    case "tuple": return builtReach(cx, path, v.k, v.items.map((x, i) => [String(i), x]));
    case "list": return listReach(v.k, v.items.map((x) => reachOf(cx, path, x)).reduce(either, UNKNOWN), cx.decls);
    case "join": return v.parts.map((x) => reachOf(cx, path, x)).reduce(either, UNKNOWN);
    case "over":
      switch (v.how) {
        case "some":
        case "every": return UNKNOWN;
        case "filter": return reachOf(cx, path, v.list);
        case "find": return itemReach(reachOf(cx, path, v.list), v.k, cx.decls);
        case "findIndex": return { range: POSITION, over: NOTHING_OVER };
        case "map": return listReach(v.to, reachOf(cx, withItem(cx, path, v), v.body), cx.decls);
        case "fold": {
          const end = cx.folded(cx, path, v);
          return end ? heldBy(cx, end, v.acc) : UNKNOWN;
        }
        case "count": return { range: COUNT, over: NOTHING_OVER };
      }
    case "series": {
      const inside = inSeries(cx, path, v);
      return inside ? listReach(v.to, reachOf(cx, inside, v.body), cx.decls) : UNKNOWN;
    }
    case "at": {
      const k = typeOf(cx, path, v);
      return k ? itemReach(reachOf(cx, path, v.list), innerOf(k), cx.decls) : UNKNOWN;
    }
    case "sort":
    case "reverse":
    case "flat":
    case "slice": return reachOf(cx, path, v.list);
    case "lookup": {
      const k = typeOf(cx, path, v);
      return k ? itemReach(reachOf(cx, path, v.map), innerOf(k), cx.decls) : UNKNOWN;
    }
    case "listing": return v.of === "values" ? reachOf(cx, path, v.map) : UNKNOWN;
    case "entries": {
      const set = v.k.k === "map" ? listReach(v.k.value, v.entries.map((x) => reachOf(cx, path, x.value)).reduce(either, UNKNOWN), cx.decls) : UNKNOWN;
      return v.base ? either(reachOf(cx, path, v.base), set) : set;
    }
  }
};

/** `path` inside the body of `v`, where its item, or each of the two a `sort` compares, is any the list can hold, at any position. */
export const withItem = (cx: WalkCx, path: Path, v: Exclude<WithBody, Fold | Series>): Path => {
  const item = itemReach(reachOf(cx, path, v.list), v.k, cx.decls);
  return v.v === "sort" ? bodyVariables(v).reduce((inside, { name, k }) => holding(cx, inside, name, k, item), path) : atItem(cx, path, v, item);
};

/** `path` inside the body of `v`, for any number below its count, as in the body of a loop that counts to that; undefined where it makes no item. */
export const inSeries = (cx: WalkCx, path: Path, { count, index = "number in a series", at }: Series): Path | undefined =>
  entering(cx, path, { s: "count", index, from: { v: "lit", k: NAT, value: 0, at }, to: count, body: [], at })?.(path);

/** `path` inside the `some` side of `v`, where its inner value is any the optional can hold. */
export const whenPresent = (cx: WalkCx, path: Path, v: When): Path => {
  const { range, over } = reachOf(cx, path, v.of);
  return { ...path, names: namesInside(cx, path, v, over), ranges: range ? new Map(path.ranges).set(keyOf(cx, path, v.of), range) : path.ranges };
};

export const reachOf = (cx: WalkCx, path: Path, v: Value): Reach => {
  const { range, over } = computed(cx, path, v);
  const known = path.ranges.get(keyOf(cx, path, v));
  return { range: range && known ? (meet(range, known) ?? known) : (range ?? known), over };
};

/** The range of `v`, which is a number. */
export const numberOf = (cx: WalkCx, path: Path, v: Value): Range => {
  const { range } = reachOf(cx, path, v);
  if (range) return range;
  const k = typeOf(cx, path, v);
  return widest((k && rangeOf(k, cx.decls)) ?? EXACT);
};

/** `path` where `v` is also in `to`; undefined when it can't be, so no path gets there. */
const narrowed = (cx: WalkCx, path: Path, v: Value, to: Range): Path | undefined => {
  const range = meet(numberOf(cx, path, v), to);
  return range && { ...path, ranges: new Map(path.ranges).set(keyOf(cx, path, v), range) };
};

/** `path` where `big` is at least `gap` more than `small`. */
export const ordered = (cx: WalkCx, path: Path, small: Value, big: Value, gap: bigint): Path | undefined => {
  const { lo } = numberOf(cx, path, small);
  const { hi } = numberOf(cx, path, big);
  const below = narrowed(cx, path, small, { lo, hi: hi - gap });
  const both = below && narrowed(cx, below, big, { lo: lo + gap, hi });
  return both && { ...both, atLeast: new Set(both.atLeast).add(fact(keyOf(cx, path, big), keyOf(cx, path, small))) };
};

/** `path` where `v` isn't `other`: that takes an end off `v`'s range when `other` is one number. */
const without = (cx: WalkCx, path: Path, v: Value, other: Value): Path | undefined => {
  const { lo, hi } = numberOf(cx, path, v);
  const not = numberOf(cx, path, other);
  if (not.lo !== not.hi) return path;
  if (not.lo === 0n && lo < 0n && hi > 0n) return { ...path, notZero: new Set(path.notZero).add(keyOf(cx, path, v)) };
  return narrowed(cx, path, v, { lo: lo === not.lo ? lo + 1n : lo, hi: hi === not.lo ? hi - 1n : hi });
};

export const related = (cx: WalkCx, path: Path, relation: Relation, a: Value, b: Value): Path | undefined => {
  switch (relation) {
    case "lt": return ordered(cx, path, a, b, 1n);
    case "le": return ordered(cx, path, a, b, 0n);
    case "gt": return ordered(cx, path, b, a, 1n);
    case "ge": return ordered(cx, path, b, a, 0n);
    case "eq": {
      const below = ordered(cx, path, a, b, 0n);
      return below && ordered(cx, below, b, a, 0n);
    }
    case "ne": {
      const left = without(cx, path, a, b);
      return left && without(cx, left, b, a);
    }
  }
};

/** `path` where condition `cond` is `holds`; undefined when it can't be. */
export const assume = (cx: WalkCx, path: Path, cond: Value, holds: boolean): Path | undefined => {
  if (cond.v === "lit") return cond.value === holds ? path : undefined;
  if (cond.v === "var") {
    const from = path.names.get(cond.name)?.from;
    const known = from && assume(cx, { ...path, names: from.names }, from.value, holds);
    return from ? known && { ...known, names: path.names } : path;
  }
  if (cond.v === "bind") {
    const known = assume(cx, inBind(cx, path, cond), cond.body, holds);
    return known && { ...known, names: path.names };
  }
  if (cond.v !== "op") return path;
  const [a, b] = cond.args;
  if (a && cond.op === "bool.not") return assume(cx, path, a, !holds);
  if (!a || !b) return path;
  // Both parts are settled only when an `and` holds or an `or` doesn't.
  if (cond.op === (holds ? "bool.and" : "bool.or")) {
    const left = assume(cx, path, a, holds);
    return left && assume(cx, left, b, holds);
  }
  const relation = RELATIONS[cond.op];
  return relation ? related(cx, path, holds ? relation : OPPOSITE[relation], a, b) : path;
};

/** `path` where variable `on` has one of `tags`; undefined when there are none. */
export const tagged = (cx: WalkCx, path: Path, on: string, tags: readonly string[], at: Where): Path | undefined => {
  if (!tags.length) return undefined;
  const held = path.names.get(on);
  const settled = tags.length === 1 && held?.k.k === "bool";
  return settled ? assume(cx, path, { v: "var", name: on, at }, tags[0] === "true") : { ...path, names: heldIn(cx, path.names, on, tags) };
};

/** What is known in each of `arms`, by the case variable `on` is there, and last where no arm lists its case; undefined where no path gets. */
export const inArms = (cx: WalkCx, path: Path, on: string, arms: Branch["arms"] | Cases["arms"], at: Where): readonly (Path | undefined)[] => {
  const tags = tagsOf(path.names.get(on)?.k, cx.decls);
  // A type with no known tags can take any side.
  return tags.length ? tagsByArm(arms, tags).map((taken) => tagged(cx, path, on, taken, at)) : [...arms, undefined].map(() => path);
};

/** What is known in each arm of `v`, and last in its `otherwise`. */
const inCases = (cx: WalkCx, path: Path, v: Cases): readonly (Path | undefined)[] => inArms(cx, { ...path, names: naming(cx, path, v.name, v.on, v.type, reachOf(cx, path, v.on).over) }, v.name, v.arms, v.at);

/** The sides of `v` a path can choose, each with what is known where it does. */
export const sidesOf = (cx: WalkCx, path: Path, v: Pick | Cases): readonly { readonly path: Path; readonly value: Value }[] => {
  const [paths, values] = v.v === "pick" ? [[assume(cx, path, v.cond, true), assume(cx, path, v.cond, false)], [v.yes, v.no]] : [inCases(cx, path, v), [...v.arms.map((arm) => arm.value), v.otherwise]];
  return values.flatMap((value, i) => {
    const at = paths[i];
    return at ? [{ path: at, value }] : [];
  });
};

/** How far variable `name`, which `path` has, reaches. */
export const heldBy = (cx: WalkCx, path: Path, name: string): Reach => reachOf(cx, path, { v: "var", name, at: cx.fn.at });

/** `path` with `name` bound or set to `value`; undefined when no path gets there. A `pick` leaves what an `if` that sets `name` on each side does, and a `cases` what such a branch does. */
export const bound = (cx: WalkCx, path: Path, name: string, k: K, value: Value): Path | undefined => {
  if (value.v === "pick" || value.v === "cases") return joined(cx, holding(cx, path, name, k, UNKNOWN), sidesOf(cx, path, value).map((side) => bound(cx, side.path, name, k, side.value)));
  const { range, over } = reachOf(cx, path, value);
  const key = keyOf(cx, path, value);
  return { ...path, names: new Map(path.names).set(name, { key, k, from: { value, names: path.names }, over }), ranges: range ? new Map(path.ranges).set(key, range) : path.ranges };
};

/** What is known where paths that parted at `before` come back together: what all of them know. A name they left with different values holds either. */
export const joined = (cx: WalkCx, before: Path, ends: readonly (Path | undefined)[]): Path | undefined => {
  const live = ends.filter((p) => p !== undefined);
  const [first, ...rest] = live;
  if (!first) return undefined;
  const ranges = new Map<string, Range>();
  for (const [key, range] of first.ranges) {
    const others = rest.map((p) => p.ranges.get(key)).filter((r) => r !== undefined);
    if (others.length === rest.length) ranges.set(key, others.reduce(hull, range));
  }
  const keyAt = (p: Path, name: string): string | undefined => p.names.get(name)?.key;
  const kept = new Map([...before.names].map(([name, was]) => [name, first.names.get(name) ?? was]));
  let after: Path = { names: kept, ranges, atLeast: new Set([...first.atLeast].filter((x) => rest.every((p) => p.atLeast.has(x)))), notZero: new Set(live.flatMap((p) => [...p.notZero]).filter((x) => live.every((p) => isNotZero(p, x)))) };
  const parted = [...kept].filter(([name, { key }]) => rest.some((p) => keyAt(p, name) !== key));
  for (const [name, { k }] of parted) after = holding(cx, after, name, k, live.map((p) => heldBy(cx, p, name)).reduce(either));
  const facts = new Set(after.atLeast);
  const compare = (big: string, small: string): void => {
    if (live.every((p) => isAtLeast(cx, p, keyAt(p, big) ?? "", keyAt(p, small) ?? ""))) facts.add(fact(keyAt(after, big) ?? "", keyAt(after, small) ?? ""));
  };
  for (const [name] of parted) for (const other of kept.keys()) if (other !== name) {
    compare(name, other);
    compare(other, name);
  }
  const apart = parted.filter(([name]) => live.every((p) => isNotZero(p, keyAt(p, name) ?? ""))).map(([name]) => keyAt(after, name) ?? "");
  return { ...after, atLeast: facts, notZero: new Set([...after.notZero, ...apart]) };
};

/** `a + b`, as a value to compare with. */
export const plus = (a: Value, b: Value): Value => ({ v: "op", op: "nat.add", args: [a, b], at: a.at });

/** The differences the bound `v` is taken by, as what each takes `from` and what it takes away: `a - b` and `a`, for `a - b - c`. */
export const differencesIn = (v: Value): readonly { readonly from: Value; readonly taken: Value }[] => {
  const [from, taken] = v.v === "op" && v.op === "nat.sub" ? v.args : [];
  return from && taken ? [{ from, taken }, ...differencesIn(from)] : [];
};

/** What `v` divides and by what, where it is a division rounded up by a number that is not 0 on `path`; undefined for any other value. */
export const roundedUp = (cx: WalkCx, path: Path, v: Value): { readonly divided: Value; readonly by: Value } | undefined => {
  const [divided, by] = v.v === "op" && v.op === "nat.div_ceil" ? v.args : [];
  return divided && by && numberOf(cx, path, by).lo >= 1n ? { divided, by } : undefined;
};

/** `path` where `small` is below `big`, which is no 0 then: one more than `small` is at most `big`. A difference is at most what it takes from, so there `small` is below that too, also with what is taken away added to it. */
const strictly = (cx: WalkCx, path: Path, small: Value, big: Value): Path => {
  const { at } = small;
  const one: Value = { v: "lit", k: NAT, value: 1, at };
  const differences = differencesIn(big);
  const pairs = [{ less: small, more: big }, ...differences.flatMap(({ from, taken }) => [{ less: small, more: from }, { less: plus(taken, small), more: from }])];
  const ranges = new Map(path.ranges);
  for (const { less, more } of pairs) {
    const key = keyOf(cx, path, less);
    const range = meet(ranges.get(key) ?? numberOf(cx, path, less), { lo: 0n, hi: numberOf(cx, path, more).hi - 1n });
    if (range) ranges.set(key, range);
  }
  const facts = [...pairs.flatMap(({ less, more }) => [less, plus(less, one)].map((x) => fact(keyOf(cx, path, more), keyOf(cx, path, x)))), ...differences.map(({ from, taken }) => fact(keyOf(cx, path, from), keyOf(cx, path, taken)))];
  return { ...path, ranges, atLeast: new Set([...path.atLeast, ...facts]) };
};

/**
 * What is known in a round of loop `s`, reached from `path`, by what is known before the round: its variables hold an item of the
 * list and a position in it, or its variable a number from `from` up to `to`, as those were before the loop. A round runs only where that
 * number is below `to` ({@link strictly}); and where `to` is a division rounded up, the number times what it divides by is below what it
 * divides. Undefined for a loop that has no round.
 */
export const entering = (cx: WalkCx, path: Path, s: LoopStmt): ((start: Path) => Path) | undefined => {
  if (s.s === "each") {
    const item = itemReach(reachOf(cx, path, s.list), s.k, cx.decls);
    return (start) => atItem(cx, start, s, item);
  }
  const [{ name, k }] = roundVariables(s);
  const { lo } = numberOf(cx, path, s.from);
  const { hi } = numberOf(cx, path, s.to);
  if (hi <= lo) return undefined;
  const index: Value = { v: "var", name, at: s.at };
  const division = roundedUp(cx, path, s.to);
  return (start) => {
    const inside = holding(cx, start, name, k, { range: { lo, hi: hi - 1n }, over: NOTHING_OVER });
    // The ends are what they were before the loop, whatever its rounds set.
    const own = inside.names.get(name);
    const counted = strictly(cx, { ...inside, names: own ? new Map(path.names).set(name, own) : path.names }, index, s.to);
    const { ranges, atLeast } = division ? strictly(cx, counted, { v: "op", op: "nat.mul", args: [index, division.by], at: s.at }, division.divided) : counted;
    return { ...inside, ranges, atLeast: new Set([...atLeast, fact(keyOf(cx, counted, index), keyOf(cx, path, s.from))]) };
  };
};
