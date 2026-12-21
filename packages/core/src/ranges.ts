/**
 * Where a host function's arithmetic is exact. Bend's `Nat` has no top, stops at 0 on a
 * subtraction and gives a whole number on a division; JavaScript is exact only up to
 * {@link SAFE_MAX}, goes negative, and gives `NaN` or `Infinity` on a zero divisor. A law proved in
 * Bend holds of the host function only where the two agree, so {@link checkRanges} finds every
 * operation in a function where they might not, and {@link checkLawRanges} every one in a law.
 *
 * Each function is walked with its parameters over their types' whole ranges, following what the
 * conditions on each path say. What is known is about values, not names: two expressions that
 * compute the same thing from the same values are one value, and a name given a new value leaves
 * what was known of the old one behind. A loop is walked until what its locals can hold stops
 * growing. A call that passes more than a parameter's type holds, as `f(a + b)` can, walks the
 * callee again with that wider range.
 *
 * @module
 */
import { kindOf, partsOf, setIn, type HostFn, type HostLaw, type Stmt, type Value, type Where } from "./host-ir.ts";
import type { Decl, K } from "./ir.ts";
import { casesOf } from "./lower-host.ts";
import type { OpName } from "./ops.ts";

/** A range of whole numbers, both ends included. */
export type Range = { readonly lo: bigint; readonly hi: bigint };

/** The largest whole number JavaScript holds exactly. */
export const SAFE_MAX: bigint = 2n ** 53n - 1n;

/** What the check found about one operation. `fn` is the id of the function it is in, or the name of the law that needs it exact. */
export type RangeFinding =
  /** For some input that fits its types, the result leaves the exact range. `range` is what it can reach. */
  | { readonly kind: "may-exceed"; readonly fn: string; readonly at: Where; readonly op: string; readonly range: Range }
  /**
   * A subtraction not shown to stay at zero or above, or a division or remainder whose divisor is not shown non-zero.
   * `guard` is the condition to write, in the host's variable names, e.g. `a >= b` or `b !== 0`; `left` and `right`
   * are the operation's operands spelled the same way, e.g. `a` and `b` for `a - b`.
   */
  | { readonly kind: "needs-guard"; readonly fn: string; readonly at: Where; readonly op: string; readonly guard: string; readonly left: string; readonly right: string };

type OpValue = Extract<Value, { v: "op" }>;
type Pick = Extract<Value, { v: "pick" }>;
type Branch = Extract<Stmt, { s: "branch" }>;
type Arithmetic = "nat.add" | "nat.sub" | "nat.mul" | "nat.div" | "nat.mod";
type Relation = "eq" | "ne" | "lt" | "le" | "gt" | "ge";

/** Any whole number both sides hold: what a number is when nothing narrower is known. One past it was reported where it was computed. */
const EXACT: Range = { lo: 0n, hi: SAFE_MAX };

const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const most = (a: bigint, b: bigint): bigint => (a > b ? a : b);
const hull = (a: Range, b: Range): Range => ({ lo: least(a.lo, b.lo), hi: most(a.hi, b.hi) });
/** The numbers in both ranges; undefined when there are none. */
const meet = (a: Range, b: Range): Range | undefined => {
  const both = { lo: most(a.lo, b.lo), hi: least(a.hi, b.hi) };
  return both.lo > both.hi ? undefined : both;
};

/** The results each operation can give on operands in `a` and `b`, where it is guarded. */
const ARITHMETIC: Readonly<Record<Arithmetic, (a: Range, b: Range) => Range>> = {
  "nat.add": (a, b) => ({ lo: a.lo + b.lo, hi: a.hi + b.hi }),
  "nat.sub": (a, b) => ({ lo: most(0n, a.lo - b.hi), hi: most(0n, a.hi - b.lo) }),
  "nat.mul": (a, b) => ({ lo: a.lo * b.lo, hi: a.hi * b.hi }),
  "nat.div": (a, b) => ({ lo: a.lo / most(1n, b.hi), hi: a.hi / most(1n, b.lo) }),
  "nat.mod": (_, b) => ({ lo: 0n, hi: most(1n, b.hi) - 1n }),
};
const isArithmetic = (op: OpName): op is Arithmetic => op in ARITHMETIC;

const RELATIONS: Readonly<Partial<Record<OpName, Relation>>> = {
  "nat.eq": "eq", "nat.ne": "ne", "nat.lt": "lt", "nat.le": "le", "nat.gt": "gt", "nat.ge": "ge",
  "u32.eq": "eq", "u32.ne": "ne", "u32.lt": "lt", "u32.le": "le", "u32.gt": "gt", "u32.ge": "ge",
};
const OPPOSITE: Readonly<Record<Relation, Relation>> = { eq: "ne", ne: "eq", lt: "ge", ge: "lt", gt: "le", le: "gt" };

/** How a guard spells each operation between its two operands. */
const SYMBOLS: Readonly<Record<Exclude<OpName, "bool.not" | "nat.div">, string>> = {
  "bool.and": "&&", "bool.or": "||", "string.eq": "===",
  "nat.add": "+", "nat.sub": "-", "nat.mul": "*", "nat.mod": "%",
  "nat.eq": "===", "nat.ne": "!==", "nat.lt": "<", "nat.le": "<=", "nat.gt": ">", "nat.ge": ">=",
  "u32.eq": "===", "u32.ne": "!==", "u32.lt": "<", "u32.le": "<=", "u32.gt": ">", "u32.ge": ">=",
};

/** Fields and list items that can hold more than their type does, as `Type.field` and `Nat[]`, with the top each can reach. */
type Over = ReadonlyMap<string, bigint>;

/** How far a value reaches: its range when it is a number, and the fields and items anywhere inside it that go past their type. */
type Reach = { readonly range: Range | undefined; readonly over: Over };

const NOTHING_OVER: Over = new Map();
const UNKNOWN: Reach = { range: undefined, over: NOTHING_OVER };

const highest = (a: Over, b: Over): Over => {
  const all = new Map(a);
  for (const [field, top] of b) all.set(field, most(top, all.get(field) ?? 0n));
  return all;
};
const either = (a: Reach, b: Reach): Reach => ({ range: a.range && b.range ? hull(a.range, b.range) : (a.range ?? b.range), over: highest(a.over, b.over) });

/** The most a number of type `k` holds; undefined for a type that isn't a whole number from 0. */
const topOf = (k: K): bigint | undefined => (k.k !== "num" ? undefined : k.bend === "Nat" ? 2n ** 48n - 1n : k.bend === "U32" ? 2n ** 32n - 1n : undefined);

/** Any value of type `k`. */
const ofType = (k: K): Reach => {
  const top = topOf(k);
  return top === undefined ? UNKNOWN : { range: { lo: 0n, hi: top }, over: NOTHING_OVER };
};

/** The place in {@link Over} of a list's items of type `k`; undefined when they aren't whole numbers. */
const itemsOf = (k: K): string | undefined => (k.k === "num" && topOf(k) !== undefined ? `${k.bend}[]` : undefined);

const exactly = (n: bigint): bigint => most(0n, least(n, SAFE_MAX));

/** `was`, raised to all of {@link EXACT} wherever `now` goes past it; `was` itself when `now` stays inside. So raising ends. */
const raised = (was: Reach, now: Reach): Reach => {
  const past = [...now.over].filter(([field, top]) => top > (was.over.get(field) ?? 0n));
  const outside = was.range !== undefined && now.range !== undefined && (exactly(now.range.hi) > was.range.hi || exactly(now.range.lo) < was.range.lo);
  if (!past.length && !outside) return was;
  return { range: outside ? EXACT : was.range, over: highest(was.over, new Map(past.map(([field]) => [field, SAFE_MAX]))) };
};

type Names = ReadonlyMap<string, Named>;

/** A variable: `key` stands for the value it holds (see `keyOf`), and `from` is the expression that gave it, with the names as they were then. */
type Named = { readonly key: string; readonly k: K; readonly from: { readonly value: Value; readonly names: Names } | undefined; readonly over: Over };

/** What is known at one point of a path, about values by their keys. */
type Path = {
  readonly names: Names;
  readonly ranges: ReadonlyMap<string, Range>;
  /** `a >= b`, for the keys of two values one of the path's conditions compared. */
  readonly atLeast: ReadonlySet<string>;
};

/** How many times a loop's locals may grow by what the loop adds before they are raised to all of {@link EXACT}. */
const LOOP_ROUNDS = 3;

const fact = (big: string, small: string): string => `${big} >= ${small}`;

/** Whether the value of key `big` is shown to be at least that of `small` on `path`. */
const isAtLeast = (path: Path, big: string, small: string): boolean => {
  if (big === small || path.atLeast.has(fact(big, small))) return true;
  const a = path.ranges.get(big);
  const b = path.ranges.get(small);
  return a !== undefined && b !== undefined && a.lo >= b.hi;
};

/** The operations in `v`, in the order they run. */
const opsIn = (v: Value): readonly OpValue[] => [...partsOf(v).flatMap(opsIn), ...(v.v === "op" ? [v] : [])];

/** The operations in `stmts`, in source order. */
const opsOf = (stmts: readonly Stmt[]): readonly OpValue[] =>
  stmts.flatMap((s) => {
    switch (s.s) {
      case "return":
      case "let":
      case "set": return opsIn(s.value);
      case "each": return [...opsIn(s.list), ...opsOf(s.body)];
      case "if": return [...opsIn(s.cond), ...opsOf(s.yes), ...opsOf(s.no)];
      case "branch": return [...s.arms.flatMap((a) => opsOf(a.body)), ...opsOf(s.otherwise)];
    }
  });

/** What a walk asks of the functions and types around it. */
type Around = {
  readonly decls: ReadonlyMap<string, Decl>;
  /** A function's host name, by its id. */
  readonly nameOf: (id: string) => string;
  /** The type a function returns, by its id. */
  readonly resultOf: (id: string) => K | undefined;
  readonly call: (id: string, args: readonly Reach[]) => Reach;
  readonly report: (op: OpValue, finding: RangeFinding) => void;
};

/** Walk `fn` with parameters reaching `params`, reporting each operation that might differ; gives how far what it returns reaches. */
function walkFunction(fn: HostFn, params: readonly Reach[], { decls, nameOf, resultOf, call, report }: Around): Reach {
  const keys = new Map<string, string>();
  /** A short key for `text`, so a key stays short however deep the value it names. */
  const keyFor = (text: string): string => {
    const key = keys.get(text) ?? `#${keys.size}`;
    keys.set(text, key);
    return key;
  };

  /** A key for a value nothing else is known to equal. */
  const newKey = (): string => keyFor(`new ${keys.size}`);

  const declOf = (k: K | undefined): Decl | undefined => (k?.k === "ref" ? decls.get(k.name) : undefined);

  /** The types field `field` of `decl` has, one for each case that has it. */
  const fieldTypes = (decl: Decl, field: string): readonly K[] => casesOf(decl).flatMap((c) => c.fields).filter((f) => f.ts === field).map((f) => f.type);

  /** The most field `field` of `decl` holds by its type, in any case that has it; undefined when it isn't a whole number. */
  const fieldTop = (decl: Decl, field: string): bigint | undefined => {
    const tops = fieldTypes(decl, field).map(topOf).filter((top) => top !== undefined);
    return tops.length ? tops.reduce(most) : undefined;
  };

  /** The declared type of `v` on `path`; undefined when it has none. */
  const declaredAs = (path: Path, v: Value): Decl | undefined =>
    declOf(kindOf(v, {
      variable: (name) => path.names.get(name)?.k,
      result: resultOf,
      field: (of, field) => {
        const decl = declaredAs(path, of);
        return decl && fieldTypes(decl, field)[0];
      },
    }));

  /** The key of the value `v` has: equal for two expressions that compute the same thing from the same values. */
  const keyOf = (path: Path, v: Value): string => {
    const inner = (): string => partsOf(v).map((x) => keyOf(path, x)).join(",");
    switch (v.v) {
      case "var": return path.names.get(v.name)?.key ?? keyFor(`var ${v.name}`);
      case "field": return keyFor(`field ${inner()} ${v.field}`);
      case "pick": return keyFor(`pick ${inner()}`);
      case "is": return keyFor(`is ${JSON.stringify([v.type, v.tags])} ${inner()}`);
      case "lit": return keyFor(`lit ${JSON.stringify(v.value)}`);
      case "op": return keyFor(`op ${v.op} ${inner()}`);
      case "call": return keyFor(`call ${v.fn} ${inner()}`);
      case "list": return keyFor(`list ${JSON.stringify(v.k)} ${inner()}`);
      case "make": return keyFor(`make ${JSON.stringify([v.type, v.tag, ...v.fields.keys()])} ${inner()}`);
    }
  };

  /** How far `v` reaches by how it is computed, before what the path's conditions say of it. */
  const computed = (path: Path, v: Value): Reach => {
    switch (v.v) {
      case "is": return UNKNOWN;
      case "var": return { range: undefined, over: path.names.get(v.name)?.over ?? NOTHING_OVER };
      case "lit": return typeof v.value === "number" && Number.isInteger(v.value) ? { range: { lo: BigInt(v.value), hi: BigInt(v.value) }, over: NOTHING_OVER } : UNKNOWN;
      case "op": {
        const [a, b] = v.args;
        return a && b && isArithmetic(v.op) ? { range: ARITHMETIC[v.op](numberOf(path, a), numberOf(path, b)), over: NOTHING_OVER } : UNKNOWN;
      }
      case "call": return call(v.fn, v.args.map((x) => reachOf(path, x)));
      case "field": {
        const decl = declaredAs(path, v.of);
        const top = decl && fieldTop(decl, v.field);
        const { over } = reachOf(path, v.of);
        return { range: decl && top !== undefined ? { lo: 0n, hi: over.get(`${decl.name}.${v.field}`) ?? top } : undefined, over };
      }
      case "pick": {
        const [first = UNKNOWN, ...others] = sidesOf(path, v).map((side) => reachOf(side.path, side.value));
        return others.reduce(either, first);
      }
      case "make": {
        const decl = declOf(v.type);
        let over = NOTHING_OVER;
        for (const [name, x] of v.fields) {
          const held = reachOf(path, x);
          const top = decl && fieldTop(decl, name);
          over = highest(over, held.over);
          if (decl && top !== undefined && held.range && held.range.hi > top) over = highest(over, new Map([[`${decl.name}.${name}`, exactly(held.range.hi)]]));
        }
        return { range: undefined, over };
      }
      case "list": {
        const items = v.items.map((x) => reachOf(path, x)).reduce(either, UNKNOWN);
        const place = itemsOf(v.k);
        const past = place !== undefined && items.range && items.range.hi > (topOf(v.k) ?? 0n);
        return { range: undefined, over: past ? highest(items.over, new Map([[place, exactly(items.range.hi)]])) : items.over };
      }
    }
  };

  const reachOf = (path: Path, v: Value): Reach => {
    const { range, over } = computed(path, v);
    const known = path.ranges.get(keyOf(path, v));
    return { range: range && known ? (meet(range, known) ?? known) : (range ?? known), over };
  };

  /** The range of `v`, which is a number. */
  const numberOf = (path: Path, v: Value): Range => reachOf(path, v).range ?? EXACT;

  /** `path` where `v` is also in `to`; undefined when it can't be, so no path gets there. */
  const narrowed = (path: Path, v: Value, to: Range): Path | undefined => {
    const range = meet(numberOf(path, v), to);
    return range && { ...path, ranges: new Map(path.ranges).set(keyOf(path, v), range) };
  };

  /** `path` where `big` is at least `gap` more than `small`. */
  const ordered = (path: Path, small: Value, big: Value, gap: bigint): Path | undefined => {
    const { lo } = numberOf(path, small);
    const { hi } = numberOf(path, big);
    const below = narrowed(path, small, { lo, hi: hi - gap });
    const both = below && narrowed(below, big, { lo: lo + gap, hi });
    return both && { ...both, atLeast: new Set(both.atLeast).add(fact(keyOf(path, big), keyOf(path, small))) };
  };

  /** `path` where `v` isn't `other`: that takes an end off `v`'s range when `other` is one number. */
  const without = (path: Path, v: Value, other: Value): Path | undefined => {
    const { lo, hi } = numberOf(path, v);
    const not = numberOf(path, other);
    if (not.lo !== not.hi) return path;
    return narrowed(path, v, { lo: lo === not.lo ? lo + 1n : lo, hi: hi === not.lo ? hi - 1n : hi });
  };

  const related = (path: Path, relation: Relation, a: Value, b: Value): Path | undefined => {
    switch (relation) {
      case "lt": return ordered(path, a, b, 1n);
      case "le": return ordered(path, a, b, 0n);
      case "gt": return ordered(path, b, a, 1n);
      case "ge": return ordered(path, b, a, 0n);
      case "eq": {
        const below = ordered(path, a, b, 0n);
        return below && ordered(below, b, a, 0n);
      }
      case "ne": {
        const left = without(path, a, b);
        return left && without(left, b, a);
      }
    }
  };

  /** `path` where condition `cond` is `holds`; undefined when it can't be. */
  const assume = (path: Path, cond: Value, holds: boolean): Path | undefined => {
    if (cond.v === "lit") return cond.value === holds ? path : undefined;
    if (cond.v === "var") {
      const from = path.names.get(cond.name)?.from;
      const known = from && assume({ ...path, names: from.names }, from.value, holds);
      return from ? known && { ...known, names: path.names } : path;
    }
    if (cond.v !== "op") return path;
    const [a, b] = cond.args;
    if (a && cond.op === "bool.not") return assume(path, a, !holds);
    if (!a || !b) return path;
    // Both parts are settled only when an `and` holds or an `or` doesn't.
    if (cond.op === (holds ? "bool.and" : "bool.or")) {
      const left = assume(path, a, holds);
      return left && assume(left, b, holds);
    }
    const relation = RELATIONS[cond.op];
    return relation ? related(path, holds ? relation : OPPOSITE[relation], a, b) : path;
  };

  /** The sides of `v` a path can choose, each with what is known where it does. */
  const sidesOf = (path: Path, v: Pick): readonly { readonly path: Path; readonly value: Value }[] =>
    [{ at: assume(path, v.cond, true), value: v.yes }, { at: assume(path, v.cond, false), value: v.no }].flatMap(({ at, value }) => (at ? [{ path: at, value }] : []));

  /** `v`, an `is` on `of`, as the host spells it: one comparison for each tag. */
  const spelledTest = (v: Extract<Value, { v: "is" }>, of: string): string => {
    const decl = declOf(v.type);
    const tag = decl?.kind === "union" ? `${of}.${decl.tagKey}` : of;
    return v.tags.map((t) => `${tag} === ${v.type.k === "bool" ? t : JSON.stringify(t)}`).join(" || ");
  };

  /** `v` as the host spells it. */
  const spelled = (v: Value): string => {
    const operand = (x: Value): string => (x.v === "pick" || x.v === "is" || (x.v === "op" && x.op !== "nat.div" && x.op !== "bool.not") ? `(${spelled(x)})` : spelled(x));
    switch (v.v) {
      case "var": return v.name;
      case "field": return `${operand(v.of)}.${v.field}`;
      case "pick": return `${operand(v.cond)} ? ${operand(v.yes)} : ${operand(v.no)}`;
      case "is": return spelledTest(v, operand(v.of));
      case "lit": return JSON.stringify(v.value);
      case "call": return `${nameOf(v.fn)}(${v.args.map(spelled).join(", ")})`;
      case "make": return declOf(v.type)?.kind === "enum" ? JSON.stringify(v.tag) : "{ ... }";
      case "list": return `[${v.items.map(spelled).join(", ")}]`;
      case "op":
        if (v.op === "bool.not") return `!${v.args.map(operand).join("")}`;
        if (v.op === "nat.div") return `Math.floor(${v.args.map(operand).join(" / ")})`;
        return v.args.map(operand).join(` ${SYMBOLS[v.op]} `);
    }
  };

  /** The condition arithmetic on `a` and `b` still needs here; undefined when it needs none. */
  const guardFor = (path: Path, op: Arithmetic, a: Value, b: Value): string | undefined => {
    switch (op) {
      case "nat.add":
      case "nat.mul": return undefined;
      case "nat.sub": {
        const shown = isAtLeast(path, keyOf(path, a), keyOf(path, b)) || numberOf(path, a).lo >= numberOf(path, b).hi;
        return shown ? undefined : `${spelled(a)} >= ${spelled(b)}`;
      }
      case "nat.div":
      case "nat.mod": return numberOf(path, b).lo >= 1n ? undefined : `${spelled(b)} !== 0`;
    }
  };

  /** Report each operation in `v` that might differ here. */
  const check = (path: Path, v: Value): void => {
    if (v.v === "pick") {
      check(path, v.cond);
      for (const side of sidesOf(path, v)) check(side.path, side.value);
      return;
    }
    const [a, b] = partsOf(v);
    if (v.v === "op" && a && b && (v.op === "bool.and" || v.op === "bool.or")) {
      // The second part matters only when the first doesn't settle it.
      check(path, a);
      const second = assume(path, a, v.op === "bool.and");
      if (second) check(second, b);
      return;
    }
    for (const x of partsOf(v)) check(path, x);
    // The callee's own operations are checked with these arguments.
    if (v.v === "call") reachOf(path, v);
    if (v.v !== "op" || !a || !b || !isArithmetic(v.op)) return;
    const about = { fn: fn.id, at: v.at, op: v.op };
    const guard = guardFor(path, v.op, a, b);
    const range = numberOf(path, v);
    if (guard !== undefined) report(v, { kind: "needs-guard", ...about, guard, left: spelled(a), right: spelled(b) });
    else if (range.hi > SAFE_MAX) report(v, { kind: "may-exceed", ...about, range });
  };

  /** `path` with variable `name` holding a value of its own that reaches `reach`. */
  const holding = (path: Path, name: string, k: K, { range, over }: Reach): Path => {
    const key = newKey();
    return { ...path, names: new Map(path.names).set(name, { key, k, from: undefined, over }), ranges: range ? new Map(path.ranges).set(key, range) : path.ranges };
  };

  /** How far variable `name`, which `path` has, reaches. */
  const heldBy = (path: Path, name: string): Reach => reachOf(path, { v: "var", name, at: fn.at });

  /** `path` with `name` bound or set to `value`; undefined when no path gets there. A `pick` leaves what an `if` that sets `name` on each side does. */
  const bound = (path: Path, name: string, k: K, value: Value): Path | undefined => {
    if (value.v === "pick") return joined(holding(path, name, k, UNKNOWN), sidesOf(path, value).map((side) => bound(side.path, name, k, side.value)));
    const { range, over } = reachOf(path, value);
    const key = keyOf(path, value);
    return { ...path, names: new Map(path.names).set(name, { key, k, from: { value, names: path.names }, over }), ranges: range ? new Map(path.ranges).set(key, range) : path.ranges };
  };

  /** What is known where paths that parted at `before` come back together: what all of them know. A name they left with different values holds either. */
  const joined = (before: Path, ends: readonly (Path | undefined)[]): Path | undefined => {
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
    let after: Path = { names: kept, ranges, atLeast: new Set([...first.atLeast].filter((x) => rest.every((p) => p.atLeast.has(x)))) };
    const parted = [...kept].filter(([name, { key }]) => rest.some((p) => keyAt(p, name) !== key));
    for (const [name, { k }] of parted) after = holding(after, name, k, live.map((p) => heldBy(p, name)).reduce(either));
    const facts = new Set(after.atLeast);
    const compare = (big: string, small: string): void => {
      if (live.every((p) => isAtLeast(p, keyAt(p, big) ?? "", keyAt(p, small) ?? ""))) facts.add(fact(keyAt(after, big) ?? "", keyAt(after, small) ?? ""));
    };
    for (const [name] of parted) for (const other of kept.keys()) if (other !== name) {
      compare(name, other);
      compare(other, name);
    }
    return { ...after, atLeast: facts };
  };

  /** What is known after a loop, however many items it ran for: what each round starts from, once no round adds to it. */
  const looped = (path: Path, s: Extract<Stmt, { s: "each" }>): Path => {
    const list = reachOf(path, s.list);
    const top = topOf(s.k);
    const item: Reach = { range: top === undefined ? undefined : { lo: 0n, hi: list.over.get(itemsOf(s.k) ?? "") ?? top }, over: list.over };
    let locals = [...new Set(setIn(s.body))].flatMap((name) => {
      const named = path.names.get(name);
      return named ? [{ name, k: named.k, reach: heldBy(path, name) }] : [];
    });
    for (let round = 0; ; round++) {
      const start = locals.reduce((p, { name, k, reach }) => holding(p, name, k, reach), path);
      const end = walk(s.body, holding(start, s.item, s.k, item));
      const grown = locals.map((x) => {
        const now = end ? heldBy(end, x.name) : x.reach;
        const wider = raised(x.reach, now);
        return wider === x.reach ? x : { ...x, reach: round < LOOP_ROUNDS ? either(x.reach, now) : wider };
      });
      if (grown.every((x, i) => x === locals[i])) return start;
      locals = grown;
    }
  };

  /** `path` where the variable `s` branches on has one of `tags`; undefined when there are none. */
  const tagged = (path: Path, s: Branch, tags: readonly string[]): Path | undefined => {
    if (!tags.length) return undefined;
    const settled = tags.length === 1 && path.names.get(s.on)?.k.k === "bool";
    return settled ? assume(path, { v: "var", name: s.on, at: s.at }, tags[0] === "true") : path;
  };

  const branched = (path: Path, s: Branch): Path | undefined => {
    const k = path.names.get(s.on)?.k;
    const decl = declOf(k);
    const tags = k?.k === "bool" ? ["true", "false"] : decl ? casesOf(decl).map((c) => c.tag).filter((tag) => tag !== undefined) : [];
    // A type with no known tags can take any side.
    if (!tags.length) return joined(path, [...s.arms.map((a) => a.body), s.otherwise].map((side) => walk(side, path)));
    let left = tags;
    const ends = s.arms.map((arm) => {
      const taken = left.filter((tag) => arm.tags.includes(tag));
      left = left.filter((tag) => !taken.includes(tag));
      return walk(arm.body, tagged(path, s, taken));
    });
    return joined(path, [...ends, walk(s.otherwise, tagged(path, s, left))]);
  };

  let returned: Reach | undefined;

  /** What is known after `s`; undefined when no path gets past it. */
  const statement = (path: Path, s: Stmt): Path | undefined => {
    switch (s.s) {
      case "return": {
        check(path, s.value);
        const value = reachOf(path, s.value);
        returned = returned ? either(returned, value) : value;
        return undefined;
      }
      case "let":
        check(path, s.value);
        return bound(path, s.name, s.k, s.value);
      case "set":
        check(path, s.value);
        return bound(path, s.name, path.names.get(s.name)?.k ?? fn.ret, s.value);
      case "each":
        check(path, s.list);
        return looped(path, s);
      case "if":
        check(path, s.cond);
        return joined(path, [walk(s.yes, assume(path, s.cond, true)), walk(s.no, assume(path, s.cond, false))]);
      case "branch": return branched(path, s);
    }
  };

  /** What is known after `stmts`; statements no path reaches are left out. */
  const walk = (stmts: readonly Stmt[], path: Path | undefined): Path | undefined => {
    let here = path;
    for (const s of stmts) {
      if (!here) break;
      here = statement(here, s);
    }
    return here;
  };

  const names = new Map<string, Named>();
  const ranges = new Map<string, Range>();
  for (const [i, p] of fn.params.entries()) {
    const { range, over } = params[i] ?? ofType(p.k);
    const key = keyFor(`var ${p.name}`);
    names.set(p.name, { key, k: p.k, from: undefined, over });
    if (range) ranges.set(key, range);
  }
  walk(fn.body, { names, ranges, atLeast: new Set() });
  return returned ?? UNKNOWN;
}

/** A function being walked. A call back to it takes `result`, and sets `asked`: its walk then has to stay inside `result`. */
type Running = { readonly params: readonly Reach[]; readonly result: Reach; asked: boolean };

/** One text per function and how far its arguments reach. */
const callKey = (fn: HostFn, params: readonly Reach[]): string =>
  [fn.id, ...params.map(({ range, over }) => [range?.hi, ...[...over].map(([field, top]) => `${field}:${top}`).sort()].join(" "))].join("\n");

/** One check over `fns`: what its walks have found so far, by operation, and how to walk more. */
type Check = {
  readonly found: ReadonlyMap<OpValue, RangeFinding>;
  /** Walk a function of `fns` for every input that fits its types. */
  readonly walkFn: (fn: HostFn) => void;
  /** Walk a law for every input that fits its types and meets its conditions, and what it calls with the arguments it gives. */
  readonly walkLaw: (law: HostLaw) => void;
};

/** `law` as statements: its two sides, reached only where its conditions hold. */
const lawBody = ({ given, lhs, rhs, k, at }: HostLaw): readonly Stmt[] =>
  given.reduceRight<readonly Stmt[]>((yes, cond) => [{ s: "if", cond, yes, no: [], at }], [{ s: "return", value: { v: "list", k, items: [lhs, rhs], at }, at }]);

function startCheck(fns: readonly HostFn[], decls: ReadonlyMap<string, Decl>): Check {
  const byId = new Map(fns.map((f) => [f.id, f]));
  const found = new Map<OpValue, RangeFinding>();
  const walked = new Map<string, Reach>();
  const running = new Map<string, Running>();

  /** An operation is walked again for a wider call: a missing guard outranks a range, and a wider range a narrower one. */
  const report = (op: OpValue, finding: RangeFinding): void => {
    const was = found.get(op);
    if (was?.kind === "needs-guard") return;
    found.set(op, was && finding.kind === "may-exceed" ? { ...finding, range: hull(was.range, finding.range) } : finding);
  };

  /** How far `fn` returns when its parameters reach `params`. */
  const walk = (fn: HostFn, params: readonly Reach[]): Reach => {
    const key = callKey(fn, params);
    const before = walked.get(key);
    if (before) return before;
    const outer = running.get(fn.id);
    let result = ofType(fn.ret);
    for (;;) {
      const here: Running = { params, result, asked: false };
      running.set(fn.id, here);
      const reach = walkFunction(fn, params, around);
      const wider = here.asked ? raised(result, reach) : result;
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
      const { range } = ofType(p.k);
      const given = args[i] ?? UNKNOWN;
      return { range: range && given.range ? { lo: 0n, hi: most(range.hi, exactly(given.range.hi)) } : range, over: given.over };
    }));
  };

  const around: Around = { decls, nameOf: (id) => byId.get(id)?.name ?? id, resultOf: (id) => byId.get(id)?.ret, call, report };
  const typed = (params: HostFn["params"]): readonly Reach[] => params.map((p) => ofType(p.k));
  return {
    found,
    walkFn: (fn) => void walk(fn, typed(fn.params)),
    // Nothing calls a law, so it stays out of `running`, where its name could be a function's id.
    walkLaw: (law) => void walkFunction({ ...law, id: law.name, ret: { k: "array", item: law.k }, body: lawBody(law) }, typed(law.params), around),
  };
}

const checkFns = (fns: readonly HostFn[], decls: ReadonlyMap<string, Decl>): Check => {
  const check = startCheck(fns, decls);
  fns.forEach(check.walkFn);
  return check;
};

/** Every operation in `fns` that JavaScript and Bend could compute differently. Empty when all arithmetic is exact for every input that fits the types. */
export function checkRanges(fns: readonly HostFn[], decls: ReadonlyMap<string, Decl>): readonly RangeFinding[] {
  const { found } = checkFns(fns, decls);
  return fns.flatMap((fn) => opsOf(fn.body)).flatMap((op) => found.get(op) ?? []);
}

/**
 * Every operation each of `laws` needs that JavaScript and Bend could compute differently, for inputs that fit its types and
 * meet its conditions. These are the operations the law writes, then those in `fns` that are exact until this law's arguments
 * go past a parameter's type. What {@link checkRanges} finds in `fns` on their own is left to it.
 */
export function checkLawRanges(laws: readonly HostLaw[], fns: readonly HostFn[], decls: ReadonlyMap<string, Decl>): readonly RangeFinding[] {
  const alone = checkFns(fns, decls).found;
  const inFns = fns.flatMap((fn) => opsOf(fn.body)).filter((op) => !alone.has(op));
  return laws.flatMap((law) => {
    const { found, walkLaw } = startCheck(fns, decls);
    walkLaw(law);
    return [...opsOf(lawBody(law)), ...inFns].flatMap((op) => {
      const finding = found.get(op);
      return finding ? [{ ...finding, fn: law.name }] : [];
    });
  });
}
