/**
 * What is known at one point of a path, and the keys that say which values are the same.
 *
 * @module
 */
import { casesOf, casesOfType, tagsOf } from "../cases.ts";
import { beforeItems, bodyVariables, type Fold, hasBody, type HostFn, innerOf, type ItemNames, kindOf, type Kinds, overKind, partName, partsOf, presentOf, type Series, sourceName, tagsByArm, type Value, type Where } from "../host-ir.ts";
import { type Decl, declOf, type K, NAT } from "../ir.ts";
import { hull, type Range } from "./intervals.ts";
import { type Decls, NOTHING_OVER, numberIn, type PastType, PLACE, rangeOf, type Reach } from "./reach.ts";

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
export type Checked = OpValue | Series;

export type When = Extract<Value, { v: "when" }>;

type Names = ReadonlyMap<string, Named>;

/** A variable: `key` stands for the value it holds (see `keyOf`), and `from` is the expression that gave it, with the names as they were then. */
export type Named = { readonly key: string; readonly k: K; readonly from: { readonly value: Value; readonly names: Names } | undefined; readonly over: PastType };

/** What is known at one point of a path, about values by their keys. */
export type Path = {
  readonly names: Names;
  readonly ranges: ReadonlyMap<string, Range>;
  /** `a >= b`, for the keys of two values one of the path's conditions compared. */
  readonly atLeast: ReadonlySet<string>;
  /** The keys of the values that one of the path's conditions says are not 0, where that leaves numbers on both sides of 0: a range has no gap to show it. */
  readonly notZero: ReadonlySet<string>;
};

/** One walk of a loop's body: the paths that left the round, by how, and what it does to each local it sets. */
export type Round = {
  readonly continue: Path[];
  readonly break: Path[];
  /** The most a round takes from a local and adds to it, as a range around 0, where all it does to the local is add to it. Undefined for one it sets in any other way, or in a loop inside it. */
  readonly steps: Map<string, Range | undefined>;
};

/** What a walk asks of the functions and types around it. */
export type Around = {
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

export const fact = (big: string, small: string): string => `${big} >= ${small}`;

/** The value inside `v` that is the same one in another type: a present optional's, the plain value of an `either`, or the `Nat` an `Int` is made from. Undefined for any other value. */
export const sameNumber = (v: Value): Value | undefined => (v.v === "some" || v.v === "wrap" ? v.value : v.v === "op" && v.op === "int.from_nat" ? v.args[0] : undefined);

/** One walk of function `fn`: what it asks of what is around it, and what it has met so far. */
export type WalkCx = Around & {
  readonly fn: HostFn;
  /** The number `fn` counts down, and the most it is where `fn` calls itself. */
  readonly counter: string | undefined;
  countsFrom: bigint;
  readonly keys: Map<string, string>;
  /** `a >= b`, for the keys of two values where one is computed as the lower or the higher of itself and others: true on every path. */
  readonly byDefinition: Set<string>;
  /** The value each `when`, `bind` and `cases` met so far names, and each call that can throw, by that name: the app has no such name, so a guard spells the value. */
  readonly named: Map<string, Value>;
  /** The round being walked of the nearest loop; undefined outside a loop. */
  inRound: Round | undefined;
  returned: Reach | undefined;
  /** What `fn` returns with no step added to its own result, and the most and least a step adds. */
  base: Range | undefined;
  step: Range;
  /** What is known after the loop of `v`, where its `acc` holds what `v` gives; its body is checked on the way. Undefined when no path gets there. */
  readonly folded: (cx: WalkCx, path: Path, v: Fold) => Path | undefined;
};

/** A short key for `text`, so a key stays short however deep the value it names. */
export const keyFor = (cx: WalkCx, text: string): string => {
  const key = cx.keys.get(text) ?? `#${cx.keys.size}`;
  cx.keys.set(text, key);
  return key;
};

/** Whether the value of key `big` is shown to be at least that of `small` on `path`. */
export const isAtLeast = (cx: WalkCx, path: Path, big: string, small: string): boolean => {
  if (big === small || path.atLeast.has(fact(big, small)) || cx.byDefinition.has(fact(big, small))) return true;
  const a = path.ranges.get(big);
  const b = path.ranges.get(small);
  return a !== undefined && b !== undefined && a.lo >= b.hi;
};

/** Whether the value of key `of` is shown to be other than 0 on `path`. */
export const isNotZero = (path: Path, of: string): boolean => {
  const range = path.ranges.get(of);
  return path.notZero.has(of) || (range !== undefined && (range.lo > 0n || range.hi < 0n));
};

/** The key of `v`, a minimum or a maximum, once what it says of its operands is known: a minimum is at most each, a maximum at least each. */
const extremeKey = (cx: WalkCx, path: Path, v: OpValue): string => {
  const operands = v.args.map((x) => keyOf(cx, path, x));
  const key = keyFor(cx, `op ${v.op} ${operands.join(",")}`);
  for (const operand of operands) cx.byDefinition.add(v.op === "nat.min" ? fact(operand, key) : fact(key, operand));
  return key;
};

/** A key for a value nothing else is known to equal. */
const newKey = (cx: WalkCx): string => keyFor(cx, `new ${cx.keys.size}`);

/** The types field `field` of `decl` has, one for each case that has it. */
const fieldTypes = (decl: Decl, field: string): readonly K[] => casesOf(decl).flatMap((c) => c.fields).filter((f) => f.ts === field).map((f) => f.type);

/** What field `field` of `decl` holds by its type, in any case that has it; undefined when it isn't a whole number. */
export const fieldRange = (cx: WalkCx, decl: Decl, field: string): Range | undefined => {
  const [first, ...others] = fieldTypes(decl, field).map((k) => rangeOf(k, cx.decls)).filter((range) => range !== undefined);
  return first && others.reduce(hull, first);
};

/** What `path` says of the types in a value. */
const kindsOn = (cx: WalkCx, path: Path): Kinds => ({
  variable: (name) => path.names.get(name)?.k,
  result: cx.resultOf,
  field: (of, field) => {
    const decl = declOf(typeOf(cx, path, of), cx.decls);
    return decl && fieldTypes(decl, field)[0];
  },
  inCase: (v, tag) => {
    const tags = tag === undefined ? tagsByArm(v.arms, tagsOf(v.type, cx.decls)).at(-1) : [tag];
    return kindsOn(cx, { ...path, names: heldIn(cx, naming(cx, path, v.name, v.on, v.type, NOTHING_OVER), v.name, tags ?? []) });
  },
  naming: (name, k) => kindsOn(cx, { ...path, names: new Map(path.names).set(name, { key: keyFor(cx, `var ${name}`), k, from: undefined, over: NOTHING_OVER }) }),
});

/** The type of `v` on `path`; undefined when it reads something `path` doesn't have. */
export const typeOf = (cx: WalkCx, path: Path, v: Value): K | undefined => kindOf(v, kindsOn(cx, path));

/** The value variable `name` was named for; undefined for a variable the app has. */
export const namedFor = (cx: WalkCx, name: string): Value | undefined => cx.named.get(sourceName(name));

/** The names on `path`, and `name` for the value of `of`, of type `k` where it is named. An optional and its inner value are one number, and a union or an `either` is one value in every case, so both names have one key. */
export const naming = (cx: WalkCx, path: Path, name: string, of: Value, k: K, over: PastType): Names => {
  cx.named.set(name, of);
  return new Map(path.names).set(name, { key: keyOf(cx, path, of), k, from: undefined, over });
};

/**
 * `names` where variable `on` is one of `tags`: the value it then holds with nothing around it has a name of its own, and the same key.
 * A tag can be one an earlier branch has ruled out, so of several the one that holds a number is taken, all this check follows.
 */
export const heldIn = (cx: WalkCx, names: Names, on: string, tags: readonly string[]): Names => {
  const was = names.get(on);
  const held = casesOfType(was?.k, cx.decls).flatMap((c) => (c.holds && c.tag !== undefined && tags.includes(c.tag) ? [c.holds] : []));
  const k = held.find((x) => numberIn(x, cx.decls)) ?? held[0];
  return was && k ? new Map(names).set(presentOf(on), { ...was, k, from: undefined }) : names;
};

/** The names `v`'s `some` side sees. */
export const namesInside = (cx: WalkCx, path: Path, v: When, over: PastType): Names => naming(cx, path, v.name, v.of, innerOf(typeOf(cx, path, v.of) ?? cx.fn.ret), over);

/** The key of the value `v` has: equal for two expressions that compute the same thing from the same values. */
export const keyOf = (cx: WalkCx, path: Path, v: Value): string => {
  const inner = (): string => partsOf(v).map((x) => keyOf(cx, path, x)).join(",");
  switch (v.v) {
    case "var": return path.names.get(v.name)?.key ?? keyFor(cx, `var ${v.name}`);
    case "field":
    case "item": return keyFor(cx, `field ${inner()} ${partName(v)}`);
    case "pick": return keyFor(cx, `pick ${inner()}`);
    case "is": return keyFor(cx, `is ${JSON.stringify([v.type, v.tags])} ${inner()}`);
    case "lit": return keyFor(cx, `lit ${JSON.stringify(v.value)}`);
    case "op": {
      const same = sameNumber(v);
      if (same) return keyOf(cx, path, same);
      return v.op === "nat.min" || v.op === "nat.max" ? extremeKey(cx, path, v) : keyFor(cx, `op ${v.op} ${inner()}`);
    }
    case "none": return keyFor(cx, "none");
    // A present value and the optional that holds it are one number, as a plain value and its `either` are.
    case "wrap":
    case "some": return keyOf(cx, path, v.value);
    case "when": return keyFor(cx, `when ${keyOf(cx, path, v.of)},${keyOf(cx, { ...path, names: namesInside(cx, path, v, NOTHING_OVER) }, v.some)},${keyOf(cx, path, v.none)}`);
    case "bind": return keyOf(cx, { ...path, names: naming(cx, path, v.name, v.value, v.k, NOTHING_OVER) }, v.body);
    case "cases": {
      const inside: Path = { ...path, names: heldIn(cx, naming(cx, path, v.name, v.on, v.type, NOTHING_OVER), v.name, tagsOf(v.type, cx.decls)) };
      return keyFor(cx, `cases ${JSON.stringify([v.type, v.arms.map((arm) => arm.tags)])} ${keyOf(cx, path, v.on)},${[...v.arms.map((arm) => arm.value), v.otherwise].map((x) => keyOf(cx, inside, x)).join(",")}`);
    }
    case "call": return keyFor(cx, `call ${v.fn} ${inner()}`);
    case "list":
    case "tuple":
    case "join": return keyFor(cx, `${v.v} ${JSON.stringify(v.k)} ${inner()}`);
    case "sort":
    case "series":
    case "over": {
      if (!hasBody(v)) return keyFor(cx, `count ${inner()}`);
      // What only its body sees has a key of its own, so that it is no variable of that name.
      const own = bodyVariables(v);
      const names = new Map(path.names);
      for (const { name, k } of own) names.set(name, { key: keyFor(cx, `item ${name}`), k, from: undefined, over: NOTHING_OVER });
      return keyFor(cx, `${v.v === "over" ? v.how : v.v} ${own.map((x) => x.name).join(" ")} ${JSON.stringify(v.v === "sort" ? v.k : v.v === "series" ? v.to : overKind(v))} ${beforeItems(v).map((x) => keyOf(cx, path, x)).join(",")},${keyOf(cx, { ...path, names }, v.body)}`);
    }
    case "reverse":
    case "flat":
    case "at":
    case "slice":
    case "lookup": return keyFor(cx, `${v.v} ${inner()}`);
    case "listing": return keyFor(cx, `${v.of} of ${inner()}`);
    case "entries": return keyFor(cx, `${v.base ? "entries onto" : "entries"} ${inner()}`);
    case "make": return keyFor(cx, `make ${JSON.stringify([v.type, v.tag, ...v.fields.keys()])} ${inner()}`);
  }
};

/** `path` with variable `name` holding a value of its own that reaches `reach`. */
export const holding = (cx: WalkCx, path: Path, name: string, k: K, { range, over }: Reach): Path => {
  const key = newKey(cx);
  return { ...path, names: new Map(path.names).set(name, { key, k, from: undefined, over }), ranges: range ? new Map(path.ranges).set(key, range) : path.ranges };
};

/** `path` with the variables an item of a list has in a body: the item, which reaches `reach`, and its position where that has a name. */
export const atItem = (cx: WalkCx, path: Path, { item, k, index }: ItemNames, reach: Reach): Path => {
  const inside = holding(cx, path, item, k, reach);
  return index === undefined ? inside : holding(cx, inside, index, NAT, { range: PLACE, over: NOTHING_OVER });
};
