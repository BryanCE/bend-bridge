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
import { countedCalls } from "./child-calls.ts";
import { beforeItems, bodyVariables, callsOf, direct, fallsBack, foldLoop, hasBody, innerOf, kindOf, lawAsFn, opened, overKind, ownValues, partName, partsOf, presentOf, readsOf, roundVariables, setIn, sourceName, tagsByArm, type Cases, type Fold, type HostFn, type HostLaw, type ItemNames, type Kinds, type LoopStmt, type Series, type Stmt, type Value, type Where, type WithBody } from "./host-ir.ts";
import { tagLiteral, type Decl, type K, type NumKind } from "./ir.ts";
import { casesOf, casesOfType, tagsOf } from "./lower-host.ts";
import { isShow, NAT, type OpName, type ShowOp } from "./ops.ts";
import { isOutcome, OUTCOME } from "./outcomes.ts";

/** A range of whole numbers, both ends included. */
export type Range = { readonly lo: bigint; readonly hi: bigint };

/** The largest whole number JavaScript holds exactly. */
export const SAFE_MAX: bigint = 2n ** 53n - 1n;

/** The most UTF-16 units a string holds in every engine: V8 holds the fewest, and throws a `RangeError` past it. */
const TEXT_MAX = 2n ** 29n - 24n;

/** What the check found about one operation. `fn` is the id of the function it is in, or the name of the law that needs it exact. */
export type RangeFinding =
  /** For some input that fits its types, the result leaves the exact range. `range` is what it can reach, and `what` the operation as the host writes it, e.g. `a * b`. */
  | { readonly kind: "may-exceed"; readonly fn: string; readonly at: Where; readonly op: string; readonly range: Range; readonly what: string }
  /** A string written so many times over that it is not shown to stay within {@link TEXT_MAX}: only a literal has a known length, and its count needs a top. */
  | { readonly kind: "too-long"; readonly fn: string; readonly at: Where; readonly op: string }
  /** A list made from a count that is not shown to stay within the items a list can have, 2^32 - 1. */
  | { readonly kind: "too-many"; readonly fn: string; readonly at: Where }
  /**
   * A subtraction not shown to stay at zero or above, or a division or remainder whose divisor is not shown non-zero.
   * `guard` is the condition to write, in the host's variable names, e.g. `a >= b` or `b !== 0`; `left` and `right`
   * are the operation's operands spelled the same way, e.g. `a` and `b` for `a - b`.
   */
  | { readonly kind: "needs-guard"; readonly fn: string; readonly at: Where; readonly op: string; readonly guard: string; readonly left: string; readonly right: string };

/** An operation that JavaScript computes exactly only where its result stays within {@link SAFE_MAX}, on either side of 0. */
export type Limit = Extract<RangeFinding, { kind: "may-exceed" }>;

type OpValue = Extract<Value, { v: "op" }>;
/** A value that a finding can be about. */
type Checked = OpValue | Series;
type Pick = Extract<Value, { v: "pick" }>;
type When = Extract<Value, { v: "when" }>;
type Bind = Extract<Value, { v: "bind" }>;
type Branch = Extract<Stmt, { s: "branch" }>;
type Division = "nat.div" | "nat.div_ceil" | "int.div_trunc" | "int.div_floor";
type Arithmetic = "nat.add" | "nat.sub" | "nat.mul" | Division | "nat.mod" | "nat.min" | "nat.max" | "int.add" | "int.sub" | "int.mul" | "int.rem" | "int.neg" | "int.abs";
type Relation = "eq" | "ne" | "lt" | "le" | "gt" | "ge";

const STILL: Range = { lo: 0n, hi: 0n };
/** Any whole number from 0 both sides hold: what a number is when nothing narrower is known. One past it was reported where it was computed. */
const EXACT: Range = { lo: 0n, hi: SAFE_MAX };
/** {@link EXACT} for a number that can be negative. */
const SIGNED: Range = { lo: -SAFE_MAX, hi: SAFE_MAX };

const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const most = (a: bigint, b: bigint): bigint => (a > b ? a : b);
/** `a / b`, rounded up. */
const dividedUp = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;
/** `a / b`, rounded down. */
const dividedDown = (a: bigint, b: bigint): bigint => (a % b !== 0n && a < 0n !== b < 0n ? a / b - 1n : a / b);
const hull = (a: Range, b: Range): Range => ({ lo: least(a.lo, b.lo), hi: most(a.hi, b.hi) });
/** The numbers in both ranges; undefined when there are none. */
const meet = (a: Range, b: Range): Range | undefined => {
  const both = { lo: most(a.lo, b.lo), hi: least(a.hi, b.hi) };
  return both.lo > both.hi ? undefined : both;
};

/** All the numbers from the least of `ends` to the greatest. */
const spanning = ([first, ...ends]: readonly [bigint, ...bigint[]]): Range => ({ lo: ends.reduce(least, first), hi: ends.reduce(most, first) });

/** The results of dividing a number in `a` by one in `b` that isn't 0, each rounded by `divide`: on either side of 0, the ends of both give the least and the greatest. */
const quotients = (a: Range, b: Range, divide: (a: bigint, b: bigint) => bigint): Range => {
  const divisors = [meet(b, { lo: b.lo, hi: -1n }), meet(b, { lo: 1n, hi: b.hi })].flatMap((side) => (side ? [side.lo, side.hi] : []));
  const [first, ...rest] = divisors.flatMap((by) => [divide(a.lo, by), divide(a.hi, by)]);
  return first === undefined ? STILL : spanning([first, ...rest]);
};

/** Whether `inner` stays inside `outer`. */
const isInside = (inner: Range, outer: Range): boolean => inner.lo >= outer.lo && inner.hi <= outer.hi;
/** All that a number reaching `r` could be: {@link SIGNED} when `r` goes below 0, else {@link EXACT}. */
const widest = (r: Range): Range => (r.lo < 0n ? SIGNED : EXACT);

/** The results each operation can give on operands in `a` and `b` (for a negation or an absolute value, `a` alone), where it is guarded. */
const ARITHMETIC: Readonly<Record<Arithmetic, (a: Range, b: Range) => Range>> = {
  "nat.add": (a, b) => ({ lo: a.lo + b.lo, hi: a.hi + b.hi }),
  "nat.sub": (a, b) => ({ lo: most(0n, a.lo - b.hi), hi: most(0n, a.hi - b.lo) }),
  "nat.mul": (a, b) => ({ lo: a.lo * b.lo, hi: a.hi * b.hi }),
  "nat.div": (a, b) => ({ lo: a.lo / most(1n, b.hi), hi: a.hi / most(1n, b.lo) }),
  "nat.div_ceil": (a, b) => ({ lo: dividedUp(a.lo, most(1n, b.hi)), hi: dividedUp(a.hi, most(1n, b.lo)) }),
  "nat.mod": (_, b) => ({ lo: 0n, hi: most(1n, b.hi) - 1n }),
  "nat.min": (a, b) => ({ lo: least(a.lo, b.lo), hi: least(a.hi, b.hi) }),
  "nat.max": (a, b) => ({ lo: most(a.lo, b.lo), hi: most(a.hi, b.hi) }),
  "int.add": (a, b) => ({ lo: a.lo + b.lo, hi: a.hi + b.hi }),
  "int.sub": (a, b) => ({ lo: a.lo - b.hi, hi: a.hi - b.lo }),
  "int.mul": (a, b) => spanning([a.lo * b.lo, a.lo * b.hi, a.hi * b.lo, a.hi * b.hi]),
  "int.div_trunc": (a, b) => quotients(a, b, (x, by) => x / by),
  "int.div_floor": (a, b) => quotients(a, b, dividedDown),
  "int.rem": (a, b) => {
    const left = most(most(-b.lo, b.hi), 1n) - 1n;
    return { lo: most(least(a.lo, 0n), -left), hi: least(most(a.hi, 0n), left) };
  },
  "int.neg": (a) => ({ lo: -a.hi, hi: -a.lo }),
  "int.abs": (a) => ({ lo: 0n, hi: most(-a.lo, a.hi) }),
};
const isArithmetic = (op: OpName): op is Arithmetic => op in ARITHMETIC;

const RELATIONS: Readonly<Partial<Record<OpName, Relation>>> = {
  "nat.eq": "eq", "nat.ne": "ne", "nat.lt": "lt", "nat.le": "le", "nat.gt": "gt", "nat.ge": "ge",
  "u32.eq": "eq", "u32.ne": "ne", "u32.lt": "lt", "u32.le": "le", "u32.gt": "gt", "u32.ge": "ge",
  "int.eq": "eq", "int.ne": "ne", "int.lt": "lt", "int.le": "le", "int.gt": "gt", "int.ge": "ge",
};
const OPPOSITE: Readonly<Record<Relation, Relation>> = { eq: "ne", ne: "eq", lt: "ge", ge: "lt", gt: "le", le: "gt" };

type MethodOp = "string.starts_with" | "string.ends_with" | "string.includes" | "string.join" | "string.repeat" | "string.trim" | "string.trim_start" | "string.trim_end" | "string.split" | "string.replace_all" | "string.replace_first";
/** The method a guard spells each of these by, called on its first operand with any other. */
const METHODS: Readonly<Record<MethodOp, string>> = { "string.starts_with": "startsWith", "string.ends_with": "endsWith", "string.includes": "includes", "string.join": "join", "string.repeat": "repeat", "string.trim": "trim", "string.trim_start": "trimStart", "string.trim_end": "trimEnd", "string.split": "split", "string.replace_all": "replaceAll", "string.replace_first": "replace" };
const isMethodOp = (op: OpName): op is MethodOp => op in METHODS;

/** The operations that cut one string off an end of another. */
type CutOp = "string.drop_start" | "string.drop_end";
/** The arguments of the `slice` that a guard spells each of these by, where the string `of` has `units` to cut at that end. */
const CUTS: Readonly<Record<CutOp, (of: string, units: string) => string>> = { "string.drop_start": (_, units) => units, "string.drop_end": (of, units) => `0, ${of}.length - ${units}` };
const isCutOp = (op: OpName): op is CutOp => op in CUTS;

/** The method a guard rounds each division with. */
const ROUNDINGS: Readonly<Record<Division, string>> = { "nat.div": "Math.floor", "nat.div_ceil": "Math.ceil", "int.div_trunc": "Math.trunc", "int.div_floor": "Math.floor" };
const isDivision = (op: OpName): op is Division => op in ROUNDINGS;

/** How a guard spells each operation between its two operands. */
const SYMBOLS: Readonly<Record<Exclude<OpName, "bool.not" | Division | "int.neg" | "int.abs" | "int.from_nat" | "string.length" | "string.chars" | ShowOp | MethodOp | CutOp>, string>> = {
  "bool.and": "&&", "bool.or": "||", "string.eq": "===", "string.lt": "<",
  "nat.add": "+", "nat.sub": "-", "nat.mul": "*", "nat.mod": "%", "nat.min": "Math.min", "nat.max": "Math.max", "string.concat": "+",
  "nat.eq": "===", "nat.ne": "!==", "nat.lt": "<", "nat.le": "<=", "nat.gt": ">", "nat.ge": ">=",
  "u32.eq": "===", "u32.ne": "!==", "u32.lt": "<", "u32.le": "<=", "u32.gt": ">", "u32.ge": ">=",
  "int.add": "+", "int.sub": "-", "int.mul": "*", "int.rem": "%",
  "int.eq": "===", "int.ne": "!==", "int.lt": "<", "int.le": "<=", "int.gt": ">", "int.ge": ">=",
};

/** Fields, tuple elements, and the items of lists and values of maps, that can hold more than their type does, as `Type.field`, `Type.0` and `Nat[]`, with all each can reach (its type's own range included). */
type PastType = ReadonlyMap<string, Range>;

/** How far a value reaches: its range when it is a number, and the fields and items anywhere inside it that go past their type. */
type Reach = { readonly range: Range | undefined; readonly over: PastType };

const NOTHING_OVER: PastType = new Map();
const UNKNOWN: Reach = { range: undefined, over: NOTHING_OVER };

const bothOver = (a: PastType, b: PastType): PastType => {
  const all = new Map(a);
  for (const [field, range] of b) all.set(field, hull(range, all.get(field) ?? range));
  return all;
};
const either = (a: Reach, b: Reach): Reach => ({ range: a.range && b.range ? hull(a.range, b.range) : (a.range ?? b.range), over: bothOver(a.over, b.over) });

/** The largest `Nat`; an `Int` goes as far from 0 on either side. */
const NAT_MAX = 2n ** 48n - 1n;

/** What a number of each type holds, for the types that are whole numbers. */
const HELD: Readonly<Partial<Record<NumKind, Range>>> = {
  Nat: { lo: 0n, hi: NAT_MAX },
  U32: { lo: 0n, hi: 2n ** 32n - 1n },
  Int: { lo: -NAT_MAX, hi: NAT_MAX },
};

/** How many items a list, or UTF-16 units a string, can have: a JavaScript array holds no more, and a string fewer. */
const COUNT: Range = { lo: 0n, hi: 2n ** 32n - 1n };
/** Where in a list an item is. */
const PLACE: Range = { lo: 0n, hi: COUNT.hi - 1n };
/** Where in a list something is found: -1 is nowhere. */
const POSITION: Range = { lo: -1n, hi: COUNT.hi };

type Decls = ReadonlyMap<string, Decl>;

/** The number type a value of type `k` has where it is a number: its own, or that of a value a case of `k` holds with nothing around it, as an optional's inner value or an `either`'s number. Undefined for a type that has none. */
const numberIn = (k: K, decls: Decls): NumKind | undefined => {
  if (k.k === "num") return k.bend;
  const [number] = casesOfType(k, decls).flatMap((c) => (c.holds ? (numberIn(c.holds, decls) ?? []) : []));
  return number;
};

/** What a value of type `k` holds, where it is a number; undefined for a type that has no whole number. */
const rangeOf = (k: K, decls: Decls): Range | undefined => {
  const number = numberIn(k, decls);
  return number && HELD[number];
};

/** Any value of type `k`. */
const ofType = (k: K, decls: Decls): Reach => ({ range: rangeOf(k, decls), over: NOTHING_OVER });

/** The place in {@link PastType} of a list's items, or a map's values, of type `k`; undefined when they aren't whole numbers. */
const itemsOf = (k: K, decls: Decls): string | undefined => (rangeOf(k, decls) ? `${numberIn(k, decls)}[]` : undefined);

/** How far an item of type `k` of a list, or a value of a map, reaching `list` reaches. */
const itemReach = (list: Reach, k: K, decls: Decls): Reach => {
  const own = rangeOf(k, decls);
  return { range: own && (list.over.get(itemsOf(k, decls) ?? "") ?? own), over: list.over };
};

/** The part of `r` that is exact; an end past it was reported where it was computed. */
const exactly = ({ lo, hi }: Range): Range => ({ lo: most(-SAFE_MAX, least(lo, SAFE_MAX)), hi: most(-SAFE_MAX, least(hi, SAFE_MAX)) });

/** Where `held` can go past a type holding `own`: all it reaches with the type's own range, at `place`; else nothing. */
const pastType = (place: string, own: Range | undefined, held: Range | undefined): PastType => (own && held && !isInside(held, own) ? new Map([[place, hull(own, exactly(held))]]) : NOTHING_OVER);

/** How far a list of `k`, or a map with values of `k`, reaches whose items reach `items`. */
const listReach = (k: K, items: Reach, decls: Decls): Reach => {
  const place = itemsOf(k, decls);
  return { range: undefined, over: place === undefined ? items.over : bothOver(items.over, pastType(place, rangeOf(k, decls), items.range)) };
};

/** `was`, raised to the {@link widest} it could be wherever `now` goes past it; `was` itself when `now` stays inside. So raising ends. */
const raised = (was: Reach, now: Reach): Reach => {
  const past = [...now.over].filter(([field, range]) => {
    const before = was.over.get(field);
    return !before || !isInside(range, before);
  });
  const outside = was.range && now.range && !isInside(exactly(now.range), was.range) ? hull(was.range, now.range) : undefined;
  if (!past.length && !outside) return was;
  return { range: outside ? widest(outside) : was.range, over: bothOver(was.over, new Map(past.map(([field, range]) => [field, widest(range)]))) };
};

type Names = ReadonlyMap<string, Named>;

/** A variable: `key` stands for the value it holds (see `keyOf`), and `from` is the expression that gave it, with the names as they were then. */
type Named = { readonly key: string; readonly k: K; readonly from: { readonly value: Value; readonly names: Names } | undefined; readonly over: PastType };

/** What is known at one point of a path, about values by their keys. */
type Path = {
  readonly names: Names;
  readonly ranges: ReadonlyMap<string, Range>;
  /** `a >= b`, for the keys of two values one of the path's conditions compared. */
  readonly atLeast: ReadonlySet<string>;
  /** The keys of the values that one of the path's conditions says are not 0, where that leaves numbers on both sides of 0: a range has no gap to show it. */
  readonly notZero: ReadonlySet<string>;
};

/** One walk of a loop's body: the paths that left the round, by how, and what it does to each local it sets. */
type Round = {
  readonly continue: Path[];
  readonly break: Path[];
  /** The most a round takes from a local and adds to it, as a range around 0, where all it does to the local is add to it. Undefined for one it sets in any other way, or in a loop inside it. */
  readonly steps: Map<string, Range | undefined>;
};

/** How many times a loop's locals may grow by what the loop adds before they are raised to the {@link widest} they could be. */
const LOOP_ROUNDS = 3;

/** `r` reached from 0 `times` times over, for a range around 0. */
const repeated = (r: Range, times: bigint): Range => ({ lo: r.lo * times, hi: r.hi * times });

/** What setting `name` to `v` adds to it; undefined when `v` isn't `name` and a value that doesn't read it, added. */
const addedTo = (name: string, v: Value): Value | undefined => {
  if (v.v !== "op" || (v.op !== "nat.add" && v.op !== "int.add")) return undefined;
  const others = v.args.filter((x) => x.v !== "var" || x.name !== name);
  const [added] = others;
  return added && others.length === v.args.length - 1 && !readsOf(added).includes(name) ? added : undefined;
};

/** `reach`, a number's kept inside `cap` where there is one. */
const capped = (reach: Reach, cap: Range | undefined): Reach => (reach.range && cap ? { ...reach, range: meet(reach.range, cap) ?? reach.range } : reach);

const fact = (big: string, small: string): string => `${big} >= ${small}`;

/** The value inside `v` that is the same one in another type: a present optional's, the plain value of an `either`, or the `Nat` an `Int` is made from. Undefined for any other value. */
const sameNumber = (v: Value): Value | undefined => (v.v === "some" || v.v === "wrap" ? v.value : v.v === "op" && v.op === "int.from_nat" ? v.args[0] : undefined);

/** Whether `v` is spelled with a `?:` or a `??`, which bind looser than any operator around them. */
const isChoice = (v: Value): boolean => v.v === "pick" || v.v === "when" || v.v === "cases";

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

/** What a walk asks of the functions and types around it. */
type Around = {
  readonly decls: Decls;
  /** A function's host name, by its id. */
  readonly nameOf: (id: string) => string;
  /** The type a function returns, by its id. */
  readonly resultOf: (id: string) => K | undefined;
  /** The number a function counts down when it calls itself ({@link countedCalls}), by the function's id; undefined for one that does not. */
  readonly countedBy: (id: string) => string | undefined;
  readonly call: (id: string, args: readonly Reach[]) => Reach;
  readonly report: (op: Checked, finding: RangeFinding) => void;
};

/** How far what a function returns reaches, and the ranges it stays in where it adds a step to its own result for each number it counts down: `whole` for every call, and `inside` for the calls it makes itself. */
type Returned = { readonly reach: Reach; readonly counted: { readonly whole: Range; readonly inside: Range } | undefined };

/** Walk `fn` with parameters reaching `params`, reporting each operation that might differ; gives what it returns. */
function walkFunction(fn: HostFn, params: readonly Reach[], { decls, nameOf, resultOf, countedBy, call, report }: Around): Returned {
  const keys = new Map<string, string>();
  /** A short key for `text`, so a key stays short however deep the value it names. */
  const keyFor = (text: string): string => {
    const key = keys.get(text) ?? `#${keys.size}`;
    keys.set(text, key);
    return key;
  };

  /** `a >= b`, for the keys of two values where one is computed as the lower or the higher of itself and others: true on every path. */
  const byDefinition = new Set<string>();

  /** The number `fn` counts down, and the most it is where `fn` calls itself. */
  const counter = countedBy(fn.id);
  let countsFrom = 0n;

  /** Whether the value of key `big` is shown to be at least that of `small` on `path`. */
  const isAtLeast = (path: Path, big: string, small: string): boolean => {
    if (big === small || path.atLeast.has(fact(big, small)) || byDefinition.has(fact(big, small))) return true;
    const a = path.ranges.get(big);
    const b = path.ranges.get(small);
    return a !== undefined && b !== undefined && a.lo >= b.hi;
  };

  /** Whether the value of key `of` is shown to be other than 0 on `path`. */
  const isNotZero = (path: Path, of: string): boolean => {
    const range = path.ranges.get(of);
    return path.notZero.has(of) || (range !== undefined && (range.lo > 0n || range.hi < 0n));
  };

  /** The key of `v`, a minimum or a maximum, once what it says of its operands is known: a minimum is at most each, a maximum at least each. */
  const extremeKey = (path: Path, v: OpValue): string => {
    const operands = v.args.map((x) => keyOf(path, x));
    const key = keyFor(`op ${v.op} ${operands.join(",")}`);
    for (const operand of operands) byDefinition.add(v.op === "nat.min" ? fact(operand, key) : fact(key, operand));
    return key;
  };

  /** A key for a value nothing else is known to equal. */
  const newKey = (): string => keyFor(`new ${keys.size}`);

  const declOf = (k: K | undefined): Decl | undefined => (k?.k === "ref" ? decls.get(k.name) : undefined);

  /** The types field `field` of `decl` has, one for each case that has it. */
  const fieldTypes = (decl: Decl, field: string): readonly K[] => casesOf(decl).flatMap((c) => c.fields).filter((f) => f.ts === field).map((f) => f.type);

  /** What field `field` of `decl` holds by its type, in any case that has it; undefined when it isn't a whole number. */
  const fieldRange = (decl: Decl, field: string): Range | undefined => {
    const [first, ...others] = fieldTypes(decl, field).map((k) => rangeOf(k, decls)).filter((range) => range !== undefined);
    return first && others.reduce(hull, first);
  };

  /** What `path` says of the types in a value. */
  const kindsOn = (path: Path): Kinds => ({
    variable: (name) => path.names.get(name)?.k,
    result: resultOf,
    field: (of, field) => {
      const decl = declOf(typeOf(path, of));
      return decl && fieldTypes(decl, field)[0];
    },
    inCase: (v, tag) => {
      const tags = tag === undefined ? tagsByArm(v.arms, tagsOf(v.type, decls)).at(-1) : [tag];
      return kindsOn({ ...path, names: heldIn(naming(path, v.name, v.on, v.type, NOTHING_OVER), v.name, tags ?? []) });
    },
    naming: (name, k) => kindsOn({ ...path, names: new Map(path.names).set(name, { key: keyFor(`var ${name}`), k, from: undefined, over: NOTHING_OVER }) }),
  });

  /** The type of `v` on `path`; undefined when it reads something `path` doesn't have. */
  const typeOf = (path: Path, v: Value): K | undefined => kindOf(v, kindsOn(path));

  /** The value each `when`, `bind` and `cases` met so far names, and each call that can throw, by that name: the app has no such name, so a guard spells the value. */
  const named = new Map<string, Value>();
  /** The value variable `name` was named for; undefined for a variable the app has. */
  const namedFor = (name: string): Value | undefined => named.get(sourceName(name));

  /** The names on `path`, and `name` for the value of `of`, of type `k` where it is named. An optional and its inner value are one number, and a union or an `either` is one value in every case, so both names have one key. */
  const naming = (path: Path, name: string, of: Value, k: K, over: PastType): Names => {
    named.set(name, of);
    return new Map(path.names).set(name, { key: keyOf(path, of), k, from: undefined, over });
  };

  /**
   * `names` where variable `on` is one of `tags`: the value it then holds with nothing around it has a name of its own, and the same key.
   * A tag can be one an earlier branch has ruled out, so of several the one that holds a number is taken, all this check follows.
   */
  const heldIn = (names: Names, on: string, tags: readonly string[]): Names => {
    const was = names.get(on);
    const held = casesOfType(was?.k, decls).flatMap((c) => (c.holds && c.tag !== undefined && tags.includes(c.tag) ? [c.holds] : []));
    const k = held.find((x) => numberIn(x, decls)) ?? held[0];
    return was && k ? new Map(names).set(presentOf(on), { ...was, k, from: undefined }) : names;
  };

  /** The names `v`'s `some` side sees. */
  const namesInside = (path: Path, v: When, over: PastType): Names => naming(path, v.name, v.of, innerOf(typeOf(path, v.of) ?? fn.ret), over);

  /** `path` inside the body of `v`, where its name is the value it holds, by the same key. */
  const inBind = (path: Path, v: Bind): Path => {
    const { range, over } = reachOf(path, v.value);
    const names = new Map(naming(path, v.name, v.value, v.k, over));
    const held = names.get(v.name);
    if (held) names.set(v.name, { ...held, from: { value: v.value, names: path.names } });
    return { ...path, names, ranges: range ? new Map(path.ranges).set(keyOf(path, v.value), range) : path.ranges };
  };

  /** The key of the value `v` has: equal for two expressions that compute the same thing from the same values. */
  const keyOf = (path: Path, v: Value): string => {
    const inner = (): string => partsOf(v).map((x) => keyOf(path, x)).join(",");
    switch (v.v) {
      case "var": return path.names.get(v.name)?.key ?? keyFor(`var ${v.name}`);
      case "field":
      case "item": return keyFor(`field ${inner()} ${partName(v)}`);
      case "pick": return keyFor(`pick ${inner()}`);
      case "is": return keyFor(`is ${JSON.stringify([v.type, v.tags])} ${inner()}`);
      case "lit": return keyFor(`lit ${JSON.stringify(v.value)}`);
      case "op": {
        const same = sameNumber(v);
        if (same) return keyOf(path, same);
        return v.op === "nat.min" || v.op === "nat.max" ? extremeKey(path, v) : keyFor(`op ${v.op} ${inner()}`);
      }
      case "none": return keyFor("none");
      // A present value and the optional that holds it are one number, as a plain value and its `either` are.
      case "wrap":
      case "some": return keyOf(path, v.value);
      case "when": return keyFor(`when ${keyOf(path, v.of)},${keyOf({ ...path, names: namesInside(path, v, NOTHING_OVER) }, v.some)},${keyOf(path, v.none)}`);
      case "bind": return keyOf({ ...path, names: naming(path, v.name, v.value, v.k, NOTHING_OVER) }, v.body);
      case "cases": {
        const inside: Path = { ...path, names: heldIn(naming(path, v.name, v.on, v.type, NOTHING_OVER), v.name, tagsOf(v.type, decls)) };
        return keyFor(`cases ${JSON.stringify([v.type, v.arms.map((arm) => arm.tags)])} ${keyOf(path, v.on)},${[...v.arms.map((arm) => arm.value), v.otherwise].map((x) => keyOf(inside, x)).join(",")}`);
      }
      case "call": return keyFor(`call ${v.fn} ${inner()}`);
      case "list":
      case "tuple":
      case "join": return keyFor(`${v.v} ${JSON.stringify(v.k)} ${inner()}`);
      case "sort":
      case "series":
      case "over": {
        if (!hasBody(v)) return keyFor(`count ${inner()}`);
        // What only its body sees has a key of its own, so that it is no variable of that name.
        const own = bodyVariables(v);
        const names = new Map(path.names);
        for (const { name, k } of own) names.set(name, { key: keyFor(`item ${name}`), k, from: undefined, over: NOTHING_OVER });
        return keyFor(`${v.v === "over" ? v.how : v.v} ${own.map((x) => x.name).join(" ")} ${JSON.stringify(v.v === "sort" ? v.k : v.v === "series" ? v.to : overKind(v))} ${beforeItems(v).map((x) => keyOf(path, x)).join(",")},${keyOf({ ...path, names }, v.body)}`);
      }
      case "reverse":
      case "flat":
      case "at":
      case "slice":
      case "lookup": return keyFor(`${v.v} ${inner()}`);
      case "listing": return keyFor(`${v.of} of ${inner()}`);
      case "entries": return keyFor(`${v.base ? "entries onto" : "entries"} ${inner()}`);
      case "make": return keyFor(`make ${JSON.stringify([v.type, v.tag, ...v.fields.keys()])} ${inner()}`);
    }
  };

  /** How far a value of declared type `k` reaches that is built from `parts`, each by the name its type has for it. */
  const builtReach = (path: Path, k: K, parts: Iterable<readonly [string, Value]>): Reach => {
    const decl = declOf(k);
    let over = NOTHING_OVER;
    for (const [name, x] of parts) {
      const held = reachOf(path, x);
      over = bothOver(over, held.over);
      if (decl) over = bothOver(over, pastType(`${decl.name}.${name}`, fieldRange(decl, name), held.range));
    }
    return { range: undefined, over };
  };

  /** How far `v` reaches by how it is computed, before what the path's conditions say of it. */
  const computed = (path: Path, v: Value): Reach => {
    switch (v.v) {
      case "is":
      case "none": return UNKNOWN;
      case "wrap":
      case "some": return reachOf(path, v.value);
      case "when": return either(reachOf(whenPresent(path, v), v.some), reachOf(path, v.none));
      case "bind": return reachOf(inBind(path, v), v.body);
      case "var": return { range: undefined, over: path.names.get(v.name)?.over ?? NOTHING_OVER };
      case "lit": return typeof v.value === "number" && Number.isInteger(v.value) ? { range: { lo: BigInt(v.value), hi: BigInt(v.value) }, over: NOTHING_OVER } : UNKNOWN;
      case "op": {
        const same = sameNumber(v);
        if (same) return reachOf(path, same);
        if (v.op === "string.length") return { range: COUNT, over: NOTHING_OVER };
        const [a, b = a] = v.args;
        return a && b && isArithmetic(v.op) ? { range: ARITHMETIC[v.op](numberOf(path, a), numberOf(path, b)), over: NOTHING_OVER } : UNKNOWN;
      }
      case "call":
        if (v.fn === fn.id && counter !== undefined) countsFrom = most(countsFrom, numberOf(path, { v: "var", name: counter, at: v.at }).hi);
        return call(v.fn, v.args.map((x) => reachOf(path, x)));
      case "field":
      case "item": {
        const decl = declOf(typeOf(path, v.of));
        const own = decl && fieldRange(decl, partName(v));
        const { over } = reachOf(path, v.of);
        return { range: own && (over.get(`${decl.name}.${partName(v)}`) ?? own), over };
      }
      case "pick":
      case "cases": {
        const [first = UNKNOWN, ...others] = sidesOf(path, v).map((side) => reachOf(side.path, side.value));
        return others.reduce(either, first);
      }
      case "make": return builtReach(path, v.type, v.fields);
      case "tuple": return builtReach(path, v.k, v.items.map((x, i) => [String(i), x]));
      case "list": return listReach(v.k, v.items.map((x) => reachOf(path, x)).reduce(either, UNKNOWN), decls);
      case "join": return v.parts.map((x) => reachOf(path, x)).reduce(either, UNKNOWN);
      case "over":
        switch (v.how) {
          case "some":
          case "every": return UNKNOWN;
          case "filter": return reachOf(path, v.list);
          case "find": return itemReach(reachOf(path, v.list), v.k, decls);
          case "findIndex": return { range: POSITION, over: NOTHING_OVER };
          case "map": return listReach(v.to, reachOf(withItem(path, v), v.body), decls);
          case "fold": {
            const end = folded(path, v);
            return end ? heldBy(end, v.acc) : UNKNOWN;
          }
          case "count": return { range: COUNT, over: NOTHING_OVER };
        }
      case "series": {
        const inside = inSeries(path, v);
        return inside ? listReach(v.to, reachOf(inside, v.body), decls) : UNKNOWN;
      }
      case "at": {
        const k = typeOf(path, v);
        return k ? itemReach(reachOf(path, v.list), innerOf(k), decls) : UNKNOWN;
      }
      case "sort":
      case "reverse":
      case "flat":
      case "slice": return reachOf(path, v.list);
      case "lookup": {
        const k = typeOf(path, v);
        return k ? itemReach(reachOf(path, v.map), innerOf(k), decls) : UNKNOWN;
      }
      case "listing": return v.of === "values" ? reachOf(path, v.map) : UNKNOWN;
      case "entries": {
        const set = v.k.k === "map" ? listReach(v.k.value, v.entries.map((x) => reachOf(path, x.value)).reduce(either, UNKNOWN), decls) : UNKNOWN;
        return v.base ? either(reachOf(path, v.base), set) : set;
      }
    }
  };

  /** `path` inside the body of `v`, where its item, or each of the two a `sort` compares, is any the list can hold, at any position. */
  const withItem = (path: Path, v: Exclude<WithBody, Fold | Series>): Path => {
    const item = itemReach(reachOf(path, v.list), v.k, decls);
    return v.v === "sort" ? bodyVariables(v).reduce((inside, { name, k }) => holding(inside, name, k, item), path) : atItem(path, v, item);
  };

  /** `path` inside the body of `v`, for any number below its count, as in the body of a loop that counts to that; undefined where it makes no item. */
  const inSeries = (path: Path, { count, index = "number in a series", at }: Series): Path | undefined =>
    entering(path, { s: "count", index, from: { v: "lit", k: NAT, value: 0, at }, to: count, body: [], at })?.(path);

  /** `path` inside the `some` side of `v`, where its inner value is any the optional can hold. */
  const whenPresent = (path: Path, v: When): Path => {
    const { range, over } = reachOf(path, v.of);
    return { ...path, names: namesInside(path, v, over), ranges: range ? new Map(path.ranges).set(keyOf(path, v.of), range) : path.ranges };
  };

  const reachOf = (path: Path, v: Value): Reach => {
    const { range, over } = computed(path, v);
    const known = path.ranges.get(keyOf(path, v));
    return { range: range && known ? (meet(range, known) ?? known) : (range ?? known), over };
  };

  /** The range of `v`, which is a number. */
  const numberOf = (path: Path, v: Value): Range => {
    const { range } = reachOf(path, v);
    if (range) return range;
    const k = typeOf(path, v);
    return widest((k && rangeOf(k, decls)) ?? EXACT);
  };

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
    if (not.lo === 0n && lo < 0n && hi > 0n) return { ...path, notZero: new Set(path.notZero).add(keyOf(path, v)) };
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
    if (cond.v === "bind") {
      const known = assume(inBind(path, cond), cond.body, holds);
      return known && { ...known, names: path.names };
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

  /** `path` where variable `on` has one of `tags`; undefined when there are none. */
  const tagged = (path: Path, on: string, tags: readonly string[], at: Where): Path | undefined => {
    if (!tags.length) return undefined;
    const held = path.names.get(on);
    const settled = tags.length === 1 && held?.k.k === "bool";
    return settled ? assume(path, { v: "var", name: on, at }, tags[0] === "true") : { ...path, names: heldIn(path.names, on, tags) };
  };

  /** What is known in each of `arms`, by the case variable `on` is there, and last where no arm lists its case; undefined where no path gets. */
  const inArms = (path: Path, on: string, arms: Branch["arms"] | Cases["arms"], at: Where): readonly (Path | undefined)[] => {
    const tags = tagsOf(path.names.get(on)?.k, decls);
    // A type with no known tags can take any side.
    return tags.length ? tagsByArm(arms, tags).map((taken) => tagged(path, on, taken, at)) : [...arms, undefined].map(() => path);
  };

  /** What is known in each arm of `v`, and last in its `otherwise`. */
  const inCases = (path: Path, v: Cases): readonly (Path | undefined)[] => inArms({ ...path, names: naming(path, v.name, v.on, v.type, reachOf(path, v.on).over) }, v.name, v.arms, v.at);

  /** The sides of `v` a path can choose, each with what is known where it does. */
  const sidesOf = (path: Path, v: Pick | Cases): readonly { readonly path: Path; readonly value: Value }[] => {
    const [paths, values] = v.v === "pick" ? [[assume(path, v.cond, true), assume(path, v.cond, false)], [v.yes, v.no]] : [inCases(path, v), [...v.arms.map((arm) => arm.value), v.otherwise]];
    return values.flatMap((value, i) => {
      const at = paths[i];
      return at ? [{ path: at, value }] : [];
    });
  };

  /** Whether `of`, of type `type`, is one of `tags`, as the host spells it: one comparison for each tag. */
  const spelledTest = (type: K, tags: readonly string[], of: string): string => {
    if (type.k === "maybe") {
      const { style } = type;
      // `== null` is true of both spellings of absent.
      const equals = style === "nullish" ? "=" : "==";
      const absent = style === "undefined" ? "undefined" : "null";
      return tags.map((t) => `${of} ${t === "none" ? "=" : "!"}${equals} ${absent}`).join(" || ");
    }
    const decl = declOf(type);
    if (decl?.kind === "either") return tags.map((t) => `typeof ${of} === ${JSON.stringify(t)}`).join(" || ");
    const tag = decl?.kind === "union" ? `${of}.${decl.tagKey}` : of;
    return tags.map((t) => `${tag} === ${type.k === "bool" ? t : JSON.stringify(decl?.kind === "union" ? tagLiteral(decl, t) : t)}`).join(" || ");
  };

  /** `v` as the host spells it. */
  const spelled = (path: Path, v: Value): string => {
    const each = (x: Value): string => spelled(path, x);
    const operand = (x: Value): string => {
      const same = sameNumber(x);
      if (same) return operand(same);
      const of = x.v === "var" ? namedFor(x.name) : undefined;
      if (of) return operand(of);
      return isChoice(x) || x.v === "bind" || x.v === "is" || (x.v === "op" && !isDivision(x.op) && x.op !== "bool.not" && x.op !== "int.neg" && x.op !== "int.abs" && x.op !== "string.length" && x.op !== "string.chars" && !isShow(x.op)) ? `(${spelled(path, x)})` : spelled(path, x);
    };
    switch (v.v) {
      case "var": {
        const of = namedFor(v.name);
        return of ? spelled(path, of) : sourceName(v.name);
      }
      case "none": return v.k.k === "maybe" && v.k.style === "null" ? "null" : "undefined";
      case "wrap":
      case "some": return spelled(path, v.value);
      // `== null` is true of both spellings of absent.
      case "when": return fallsBack(v) ? `${operand(v.of)} ?? ${operand(v.none)}` : `${operand(v.of)} == null ? ${operand(v.none)} : ${operand(v.some)}`;
      // What a call that can throw returned is written as the call.
      case "field": return v.field === OUTCOME.value && isOutcome(declOf(typeOf(path, v.of))) ? spelled(path, v.of) : `${operand(v.of)}.${v.field}`;
      case "item": return `${operand(v.of)}[${v.index}]`;
      case "bind": return spelled({ ...path, names: naming(path, v.name, v.value, v.k, NOTHING_OVER) }, v.body);
      case "pick": return `${operand(v.cond)} ? ${operand(v.yes)} : ${operand(v.no)}`;
      case "cases": return v.arms.reduceRight((rest, arm) => `${spelledTest(v.type, arm.tags, operand(v.on))} ? ${operand(arm.value)} : ${rest}`, operand(v.otherwise));
      case "is": return spelledTest(v.type, v.tags, operand(v.of));
      case "lit": return JSON.stringify(v.value);
      case "call": return `${nameOf(v.fn)}(${v.args.map(each).join(", ")})`;
      case "make": return declOf(v.type)?.kind === "enum" ? JSON.stringify(v.tag) : "{ ... }";
      case "list":
      case "tuple": return `[${v.items.map(each).join(", ")}]`;
      case "join": return `[${v.parts.flatMap((part) => (part.v === "list" ? part.items.map(each) : [`...${spelled(path, part)}`])).join(", ")}]`;
      case "over": {
        if (v.how === "count") return `${operand(v.list)}.length`;
        const given = bodyVariables(v).map((x) => x.name).join(", ");
        if (v.how === "fold") return `${operand(v.list)}.reduce((${given}) => ${spelled(path, v.body)}, ${spelled(path, v.init)})`;
        return `${operand(v.list)}.${v.how}((${given}) => ${spelled(path, v.body)})`;
      }
      // The host compares by a number, and `body` is what that says.
      case "sort": return `[...${spelled(path, v.list)}].sort(...)`;
      case "series": return `Array.from({ length: ${each(v.count)} }, (${v.index === undefined ? "" : `_, ${v.index}`}) => ${each(v.body)})`;
      case "reverse": return `[...${spelled(path, v.list)}].reverse()`;
      case "flat": return `${operand(v.list)}.flat()`;
      case "at": return `${operand(v.list)}[${spelled(path, v.index)}]`;
      case "slice": return `${operand(v.list)}.slice(${[v.from, ...(v.to ? [v.to] : [])].map(each).join(", ")})`;
      case "lookup": {
        const map = typeOf(path, v.map);
        return map?.k === "map" && map.style === "map" ? `${operand(v.map)}.get(${each(v.key)})` : `${operand(v.map)}[${each(v.key)}]`;
      }
      case "listing": return `Object.${v.of}(${each(v.map)})`;
      case "entries":
        if (v.k.k === "map" && v.k.style === "map") return "new Map(...)";
        return v.base || v.entries.length ? "{ ... }" : "{}";
      case "op":
        if (v.op === "int.from_nat") return v.args.map(each).join("");
        if (v.op === "bool.not") return `!${v.args.map(operand).join("")}`;
        if (v.op === "int.neg") return `-${v.args.map(operand).map((x) => (x.startsWith("-") ? `(${x})` : x)).join("")}`;
        if (v.op === "int.abs") return `Math.abs(${v.args.map(each).join("")})`;
        if (v.op === "string.length") return `${v.args.map(operand).join("")}.length`;
        if (v.op === "string.chars") return `[...${v.args.map(operand).join("")}]`;
        if (isShow(v.op)) return `String(${v.args.map(each).join("")})`;
        if (isDivision(v.op)) return `${ROUNDINGS[v.op]}(${v.args.map(operand).join(" / ")})`;
        if (v.op === "nat.min" || v.op === "nat.max") return `Math.${v.op === "nat.min" ? "min" : "max"}(${v.args.map(each).join(", ")})`;
        if (isMethodOp(v.op)) return `${v.args.slice(0, 1).map(operand).join("")}.${METHODS[v.op]}(${v.args.slice(1).map(each).join(", ")})`;
        if (isCutOp(v.op)) {
          const [of = "", affix = ""] = v.args.map(operand);
          const cut = v.args[1];
          const units = cut?.v === "lit" && typeof cut.value === "string" ? `${cut.value.length}` : `${affix}.length`;
          return `${of}.slice(${CUTS[v.op](of, units)})`;
        }
        return v.args.map(operand).join(` ${SYMBOLS[v.op]} `);
    }
  };

  /** `v` as the host spells it beside a comparison, which binds tighter than `?:` and `??`. */
  const compared = (path: Path, v: Value): string => {
    const same = sameNumber(v);
    if (same) return compared(path, same);
    const of = v.v === "var" ? namedFor(v.name) : undefined;
    if (of) return compared(path, of);
    if (v.v === "bind") return compared({ ...path, names: naming(path, v.name, v.value, v.k, NOTHING_OVER) }, v.body);
    return isChoice(v) ? `(${spelled(path, v)})` : spelled(path, v);
  };

  /** `a + b`, as a value to compare with. */
  const plus = (a: Value, b: Value): Value => ({ v: "op", op: "nat.add", args: [a, b], at: a.at });

  /** Whether `a` is shown to be at least `b` on `path`. A difference is, where what it takes from is at least `b` with what it takes away added. */
  const isShownAtLeast = (path: Path, a: Value, b: Value): boolean => {
    if (isAtLeast(path, keyOf(path, a), keyOf(path, b)) || numberOf(path, a).lo >= numberOf(path, b).hi) return true;
    const [difference] = differencesIn(a);
    return difference !== undefined && isShownAtLeast(path, difference.from, plus(b, difference.taken));
  };

  /** The condition that `a - b` stays at zero or above still needs here; undefined when it is shown. */
  const guardAtLeast = (path: Path, a: Value, b: Value): string | undefined => (isShownAtLeast(path, a, b) ? undefined : `${compared(path, a)} >= ${compared(path, b)}`);

  /** The condition arithmetic on `a` and `b` still needs here; undefined when it needs none. */
  const guardFor = (path: Path, op: Arithmetic, a: Value, b: Value): string | undefined => {
    switch (op) {
      case "nat.add":
      case "nat.mul":
      case "nat.min":
      case "nat.max":
      case "int.add":
      case "int.sub":
      case "int.mul":
      case "int.neg":
      case "int.abs": return undefined;
      case "nat.sub": return guardAtLeast(path, a, b);
      case "nat.div":
      case "nat.div_ceil":
      case "nat.mod":
      case "int.div_trunc":
      case "int.div_floor":
      case "int.rem": {
        const { lo, hi } = numberOf(path, b);
        return lo > 0n || hi < 0n || isNotZero(path, keyOf(path, b)) ? undefined : `${compared(path, b)} !== 0`;
      }
    }
  };

  /** Report each operation in `v` that might differ here. */
  const check = (path: Path, v: Value): void => {
    if (v.v === "pick" || v.v === "cases") {
      check(path, v.v === "pick" ? v.cond : v.on);
      for (const side of sidesOf(path, v)) check(side.path, side.value);
      return;
    }
    if (hasBody(v)) {
      for (const x of beforeItems(v)) check(path, x);
      if (v.v === "series") {
        if (numberOf(path, v.count).hi > COUNT.hi) report(v, { kind: "too-many", fn: fn.id, at: v.at });
        const inside = inSeries(path, v);
        if (inside) check(inside, v.body);
      } else if (v.v === "over" && v.how === "fold") folded(path, v);
      else check(withItem(path, v), v.body);
      return;
    }
    if (v.v === "bind") {
      check(path, v.value);
      check(inBind(path, v), v.body);
      return;
    }
    if (v.v === "when") {
      check(path, v.of);
      check(whenPresent(path, v), v.some);
      check(path, v.none);
      return;
    }
    const [a, b = a] = partsOf(v);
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
    if (v.v !== "op" || !a || !b) return;
    if (v.op === "string.repeat" && !(a.v === "lit" && typeof a.value === "string" && BigInt(a.value.length) * numberOf(path, b).hi <= TEXT_MAX)) report(v, { kind: "too-long", fn: fn.id, at: v.at, op: v.op });
    if (!isArithmetic(v.op)) return;
    const about = { fn: fn.id, at: v.at, op: v.op };
    const guard = guardFor(path, v.op, a, b);
    const range = numberOf(path, v);
    if (guard !== undefined) report(v, { kind: "needs-guard", ...about, guard, left: spelled(path, a), right: spelled(path, b) });
    else if (!isInside(range, SIGNED)) report(v, { kind: "may-exceed", ...about, range, what: spelled(path, v) });
  };

  /** Report each operation in `v`, the bound a counted loop stops before, that might differ here. A difference needs no guard there, nor does one a bound divides and rounds up: below 0 or stopped at it, no round runs. */
  const checkBound = (path: Path, v: Value): void => {
    const division = roundedUp(path, v);
    if (division) {
      checkBound(path, division.divided);
      check(path, division.by);
      return;
    }
    const differences = differencesIn(v);
    check(path, differences.at(-1)?.from ?? v);
    for (const { taken } of [...differences].reverse()) check(path, taken);
  };

  /** `path` with variable `name` holding a value of its own that reaches `reach`. */
  const holding = (path: Path, name: string, k: K, { range, over }: Reach): Path => {
    const key = newKey();
    return { ...path, names: new Map(path.names).set(name, { key, k, from: undefined, over }), ranges: range ? new Map(path.ranges).set(key, range) : path.ranges };
  };

  /** `path` with the variables an item of a list has in a body: the item, which reaches `reach`, and its position where that has a name. */
  const atItem = (path: Path, { item, k, index }: ItemNames, reach: Reach): Path => {
    const inside = holding(path, item, k, reach);
    return index === undefined ? inside : holding(inside, index, NAT, { range: PLACE, over: NOTHING_OVER });
  };

  /** How far variable `name`, which `path` has, reaches. */
  const heldBy = (path: Path, name: string): Reach => reachOf(path, { v: "var", name, at: fn.at });

  /** `path` with `name` bound or set to `value`; undefined when no path gets there. A `pick` leaves what an `if` that sets `name` on each side does, and a `cases` what such a branch does. */
  const bound = (path: Path, name: string, k: K, value: Value): Path | undefined => {
    if (value.v === "pick" || value.v === "cases") return joined(holding(path, name, k, UNKNOWN), sidesOf(path, value).map((side) => bound(side.path, name, k, side.value)));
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
    let after: Path = { names: kept, ranges, atLeast: new Set([...first.atLeast].filter((x) => rest.every((p) => p.atLeast.has(x)))), notZero: new Set(live.flatMap((p) => [...p.notZero]).filter((x) => live.every((p) => isNotZero(p, x)))) };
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
    const apart = parted.filter(([name]) => live.every((p) => isNotZero(p, keyAt(p, name) ?? ""))).map(([name]) => keyAt(after, name) ?? "");
    return { ...after, atLeast: facts, notZero: new Set([...after.notZero, ...apart]) };
  };

  /** The round being walked of the nearest loop; undefined outside a loop. */
  let inRound: Round | undefined;

  /** Note what `s` does to the local it sets, for the round it is in. */
  const noteSet = (path: Path, s: Extract<Stmt, { s: "set" }>): void => {
    if (!inRound) return;
    const { steps } = inRound;
    const added = addedTo(s.name, s.value);
    const before = steps.has(s.name) ? steps.get(s.name) : STILL;
    // A round runs each `set` at most once, or not at all.
    steps.set(s.name, added && before && ARITHMETIC["int.add"](before, hull(STILL, numberOf(path, added))));
  };

  /** The most rounds loop `s`, reached from `path`, can run for. */
  const mostRounds = (path: Path, s: LoopStmt): bigint =>
    s.s === "each" ? numberOf(path, { v: "over", how: "count", list: s.list, k: s.k, at: s.at }).hi : most(0n, numberOf(path, s.to).hi - numberOf(path, s.from).lo);

  /** The differences the bound `v` is taken by, as what each takes `from` and what it takes away: `a - b` and `a`, for `a - b - c`. */
  const differencesIn = (v: Value): readonly { readonly from: Value; readonly taken: Value }[] => {
    const [from, taken] = v.v === "op" && v.op === "nat.sub" ? v.args : [];
    return from && taken ? [{ from, taken }, ...differencesIn(from)] : [];
  };

  /** What `v` divides and by what, where it is a division rounded up by a number that is not 0 on `path`; undefined for any other value. */
  const roundedUp = (path: Path, v: Value): { readonly divided: Value; readonly by: Value } | undefined => {
    const [divided, by] = v.v === "op" && v.op === "nat.div_ceil" ? v.args : [];
    return divided && by && numberOf(path, by).lo >= 1n ? { divided, by } : undefined;
  };

  /** `path` where `small` is below `big`, which is no 0 then: one more than `small` is at most `big`. A difference is at most what it takes from, so there `small` is below that too, also with what is taken away added to it. */
  const strictly = (path: Path, small: Value, big: Value): Path => {
    const { at } = small;
    const one: Value = { v: "lit", k: NAT, value: 1, at };
    const differences = differencesIn(big);
    const pairs = [{ less: small, more: big }, ...differences.flatMap(({ from, taken }) => [{ less: small, more: from }, { less: plus(taken, small), more: from }])];
    const ranges = new Map(path.ranges);
    for (const { less, more } of pairs) {
      const key = keyOf(path, less);
      const range = meet(ranges.get(key) ?? numberOf(path, less), { lo: 0n, hi: numberOf(path, more).hi - 1n });
      if (range) ranges.set(key, range);
    }
    const facts = [...pairs.flatMap(({ less, more }) => [less, plus(less, one)].map((x) => fact(keyOf(path, more), keyOf(path, x)))), ...differences.map(({ from, taken }) => fact(keyOf(path, from), keyOf(path, taken)))];
    return { ...path, ranges, atLeast: new Set([...path.atLeast, ...facts]) };
  };

  /**
   * What is known in a round of loop `s`, reached from `path`, by what is known before the round: its variables hold an item of the
   * list and a position in it, or its variable a number from `from` up to `to`, as those were before the loop. A round runs only where that
   * number is below `to` ({@link strictly}); and where `to` is a division rounded up, the number times what it divides by is below what it
   * divides. Undefined for a loop that has no round.
   */
  const entering = (path: Path, s: LoopStmt): ((start: Path) => Path) | undefined => {
    if (s.s === "each") {
      const item = itemReach(reachOf(path, s.list), s.k, decls);
      return (start) => atItem(start, s, item);
    }
    const [{ name, k }] = roundVariables(s);
    const { lo } = numberOf(path, s.from);
    const { hi } = numberOf(path, s.to);
    if (hi <= lo) return undefined;
    const index: Value = { v: "var", name, at: s.at };
    const division = roundedUp(path, s.to);
    return (start) => {
      const inside = holding(start, name, k, { range: { lo, hi: hi - 1n }, over: NOTHING_OVER });
      // The ends are what they were before the loop, whatever its rounds set.
      const own = inside.names.get(name);
      const counted = strictly({ ...inside, names: own ? new Map(path.names).set(name, own) : path.names }, index, s.to);
      const { ranges, atLeast } = division ? strictly(counted, { v: "op", op: "nat.mul", args: [index, division.by], at: s.at }, division.divided) : counted;
      return { ...inside, ranges, atLeast: new Set([...atLeast, fact(keyOf(counted, index), keyOf(path, s.from))]) };
    };
  };

  /** Walk one round of loop `s` from `start`, which `enter` begins: what is known where it goes on with the next round, and at each `break`, and its {@link Round} steps. */
  const round = (s: LoopStmt, start: Path, enter: (start: Path) => Path): { readonly next: Path | undefined; readonly breaks: readonly Path[]; readonly steps: Round["steps"] } => {
    const outer = inRound;
    const early: Round = { continue: [], break: [], steps: new Map() };
    inRound = early;
    const end = walk(s.body, enter(start));
    inRound = outer;
    return { next: joined(start, [end, ...early.continue]), breaks: early.break, steps: early.steps };
  };

  /** What is known after a loop, however many rounds it ran for: what each round starts from, once no round adds to it, with what the last one adds, or what a `break` left. */
  const looped = (path: Path, s: LoopStmt): Path | undefined => {
    const enter = entering(path, s);
    if (!enter) return path;
    let locals = [...new Set(setIn(s.body))].flatMap((name) => {
      const named = path.names.get(name);
      return named ? [{ name, k: named.k, reach: heldBy(path, name) }] : [];
    });
    const before = most(0n, mostRounds(path, s) - 1n);
    /** All that local `name` can hold where a round starts, by what the rounds before it add; undefined where they do more to it than add. */
    const byRounds = (name: string, steps: Round["steps"]): Range | undefined => {
      const { range } = heldBy(path, name);
      const added = steps.get(name);
      return range && added && ARITHMETIC["int.add"](range, repeated(added, before));
    };
    // Locals that add one another settle in a round each. Any still growing after that could take a round for every number there is.
    const settled = LOOP_ROUNDS + locals.length;
    for (let rounds = 0; ; rounds++) {
      const start = locals.reduce((p, { name, k, reach }) => holding(p, name, k, reach), path);
      const { next, breaks, steps } = round(s, start, enter);
      const walked = locals.map((x) => {
        const ended = next ? either(x.reach, heldBy(next, x.name)) : x.reach;
        const cap = byRounds(x.name, steps);
        const again = capped(ended, cap);
        const wider = raised(x.reach, again);
        if (wider === x.reach) return { local: x, ended };
        return { local: { ...x, reach: rounds < LOOP_ROUNDS ? again : rounds < settled ? capped(wider, cap) : wider }, ended };
      });
      if (walked.every(({ local }, i) => local === locals[i])) {
        // The last round ends past what any round starts from only for a local kept to its cap.
        const last = walked.filter(({ local, ended }) => raised(local.reach, ended) !== local.reach);
        const after = last.reduce((p, { local: { name, k }, ended }) => holding(p, name, k, { ...ended, range: ended.range && exactly(ended.range) }), start);
        return joined(after, [after, ...breaks]);
      }
      locals = walked.map(({ local }) => local);
    }
  };

  /** What is known after the loop of `v`, where its `acc` holds what `v` gives; its body is checked on the way. Undefined when no path gets there. */
  const folded = (path: Path, v: Fold): Path | undefined => {
    const start = bound(path, v.acc, v.to, v.init);
    return start && looped(start, foldLoop(v));
  };

  const branched = (path: Path, s: Branch): Path | undefined => {
    const bodies = [...s.arms.map((arm) => arm.body), s.otherwise];
    return joined(path, inArms(path, s.on, s.arms, s.at).map((at, i) => walk(bodies[i] ?? [], at)));
  };

  let returned: Reach | undefined;
  /** What `fn` returns with no step added to its own result, and the most and least a step adds. */
  let base: Range | undefined;
  let step: Range = STILL;

  /** What `v` adds to what a call of `fn` itself returns; undefined where it is anything but that result with values added. */
  const addedToOwn = (path: Path, v: Value): Range | undefined => {
    if (v.v === "call") return v.fn === fn.id ? STILL : undefined;
    if (v.v === "var") {
      const from = path.names.get(v.name)?.from;
      return from && addedToOwn({ ...path, names: from.names }, from.value);
    }
    if (v.v === "bind") return addedToOwn(inBind(path, v), v.body);
    if (v.v !== "op" || (v.op !== "nat.add" && v.op !== "int.add")) return undefined;
    const [a, b] = v.args;
    if (!a || !b) return undefined;
    const [left, right] = [addedToOwn(path, a), addedToOwn(path, b)];
    const own = left ?? right;
    return own && ARITHMETIC["int.add"](own, hull(STILL, numberOf(path, left ? b : a)));
  };

  /** Note whether `v`, which `fn` returns, is its own result with a step added, on each side it can choose. */
  const noteStep = (path: Path, v: Value): void => {
    if (v.v === "pick" || v.v === "cases") {
      for (const side of sidesOf(path, v)) noteStep(side.path, side.value);
      return;
    }
    if (v.v === "bind") {
      noteStep(inBind(path, v), v.body);
      return;
    }
    const added = addedToOwn(path, v);
    if (added) step = hull(step, added);
    else {
      const { range } = reachOf(path, v);
      base = base && range ? hull(base, range) : (base ?? range);
    }
  };

  /** What is known after `s`; undefined when no path gets past it. */
  const statement = (path: Path, s: Stmt): Path | undefined => {
    switch (s.s) {
      case "return": {
        check(path, s.value);
        const value = reachOf(path, s.value);
        returned = returned ? either(returned, value) : value;
        if (counter !== undefined) noteStep(path, s.value);
        return undefined;
      }
      case "let":
        check(path, s.value);
        // The app has no name for the outcome of a call.
        if (isOutcome(declOf(s.k))) named.set(s.name, s.value);
        return bound(path, s.name, s.k, s.value);
      case "set":
        check(path, s.value);
        noteSet(path, s);
        return bound(path, s.name, path.names.get(s.name)?.k ?? fn.ret, s.value);
      case "each":
      case "count":
        if (s.s === "each") check(path, s.list);
        else {
          check(path, s.from);
          checkBound(path, s.to);
        }
        for (const name of setIn(s.body)) inRound?.steps.set(name, undefined);
        return looped(path, s);
      case "continue":
      case "break":
        inRound?.[s.s].push(path);
        return undefined;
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
    const { range, over } = params[i] ?? ofType(p.k, decls);
    const key = keyFor(`var ${p.name}`);
    names.set(p.name, { key, k: p.k, from: undefined, over });
    if (range) ranges.set(key, range);
  }
  walk(fn.body, { names, ranges, atLeast: new Set(), notZero: new Set() });
  const reach = returned ?? UNKNOWN;
  if (!base || countsFrom === 0n) return { reach, counted: undefined };
  // A call `fn` makes is given one less, so it has one step fewer left.
  const [whole, inside] = [countsFrom, countsFrom - 1n].map((times) => ARITHMETIC["int.add"](base!, repeated(step, times))) as [Range, Range];
  return { reach, counted: { whole, inside } };
}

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
