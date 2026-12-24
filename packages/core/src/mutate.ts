/**
 * Mutants: a host function broken on purpose, one change at a time. A change every law still holds
 * on is a change no law notices.
 *
 * A change that gives what the function already gave on that path is no mutant, since no law could
 * notice it. So the walk follows which cases each variable can still be. It walks functions in the form
 * `opened` gives, and a mutant is in that form too.
 *
 * @module
 */
import { casesOfType, tagsOf } from "./cases.ts";
import { bendTypeOf } from "./emit-bend.ts";
import { openedFn } from "./forms.ts";
import { fallsBack, fieldsRead, isInside, isPartRead, mapOwnValues, mapParts, movedTo, ownValues, partName, partsOf, presentOf, readsOf, roundVariables, sourceName, tagsByArm, type Cases, type HeldCase, type HostFn, type LoopStmt, type Stmt, type Value, type Where } from "./host-ir.ts";
import { declOf, NAT, tagLiteral, type Decl, type Field, type K } from "./ir.ts";
import { givenAs } from "./outcomes.ts";
import { isShow, OPS } from "./ops.ts";

/** One deliberate change to a function: the changed function, where the change is, and what it is in plain words. */
export type Mutant = { readonly fn: HostFn; readonly at: Where; readonly change: string };

/** A case a value can be: the tag that picks it (none for a record or tuple) and its fields. */
type Shape = HeldCase & { readonly fields: readonly Field[] };

type Branch = Extract<Stmt, { s: "branch" }>;

/** What is known at one point of a path. An alias goes by the name of the variable it was bound to. */
type Path = {
  readonly kinds: ReadonlyMap<string, K>;
  readonly aliases: ReadonlyMap<string, string>;
  /** The cases a variable can still be; absent when it can be any of its type's. */
  readonly left: ReadonlyMap<string, readonly Shape[]>;
  /** Variables a branch has matched, so their fields can be read. */
  readonly matched: ReadonlySet<string>;
};

/** `to` in place of what was there. */
type Change<T> = { readonly to: T; readonly at: Where; readonly change: string };

/** The changes to a statement or a list, and what is known after it: undefined when no path gets past it. */
type Walked<T> = { readonly changes: readonly Change<T>[]; readonly after: Path | undefined };

/** The paths that left a round of a loop, by how. */
type Left = { readonly continue: Path[]; readonly break: Path[] };

/** `changes` to a part, as changes to the whole that `put` builds around it. */
const around = <T, U>(changes: readonly Change<T>[], put: (to: T) => U): readonly Change<U>[] => changes.map((c) => ({ ...c, to: put(c.to) }));

/** Statements or a value without their places: two with the same code do the same. */
const codeOf = (code: readonly Stmt[] | Value): string => JSON.stringify(code, (key, x: unknown) => (key === "at" ? undefined : x instanceof Map ? [...x] : x));

/** The code of the changed function without its places: two mutants of one function with the same code are the same change. */
export const mutantCode = ({ fn }: Mutant): string => codeOf(fn.body);

/** `v` with its sides swapped, when they differ. */
const swapped = (v: Extract<Value, { v: "pick" }>): readonly Change<Value>[] =>
  codeOf(v.yes) === codeOf(v.no) ? [] : [{ to: { ...v, yes: v.no, no: v.yes }, at: v.at, change: "picks the other side of the condition" }];

/** `v` answering the other way. */
const negated = (v: Extract<Value, { v: "is" }>): Change<Value> => ({ to: { v: "op", op: "bool.not", args: [v], at: v.at }, at: v.at, change: "tests for the other tags" });

/** `v` asking the other question of its items, or keeping the others. What it makes of its items, how many there are, or the first one it finds and where, has no opposite. */
const opposed = (v: Extract<Value, { v: "over" }>): readonly Change<Value>[] => {
  switch (v.how) {
    case "some": return [{ to: { ...v, how: "every" }, at: v.at, change: "asks for every item where it asked for some" }];
    case "every": return [{ to: { ...v, how: "some" }, at: v.at, change: "asks for some item where it asked for every" }];
    case "filter": return [{ to: { ...v, body: { v: "op", op: "bool.not", args: [v.body], at: v.at } }, at: v.at, change: "keeps the other items" }];
    case "find":
    case "findIndex":
    case "map":
    case "fold":
    case "count": return [];
  }
};

/** `v` in the order its rule gives where it answers the other way. */
const otherWay = (v: Extract<Value, { v: "sort" }>): Change<Value> => ({ to: { ...v, body: { v: "op", op: "bool.not", args: [v.body], at: v.at } }, at: v.at, change: "sorts the other way" });

/** `v` always computed as where its optional value is absent, when that differs from what it is where it is present. */
const alwaysAbsent = (v: Extract<Value, { v: "when" }>): readonly Change<Value>[] =>
  codeOf(v.some) === codeOf(v.none) ? [] : [{ to: v.none, at: v.at, change: fallsBack(v) ? "always uses the fallback" : "always takes the value as absent" }];

const nameOf = (path: Path, name: string): string => path.aliases.get(name) ?? name;

/** What each form of `over` gives, as the developer would read it. */
const GIVEN: Readonly<Record<Extract<Value, { v: "over" }>["how"], string>> = {
  some: "a condition",
  every: "a condition",
  filter: "a computed list",
  find: "the first item that matches",
  findIndex: "the position of the first match",
  map: "a computed list",
  fold: "a value built up over a list",
  count: "a computed value",
};

/** `value` as the developer would read it. */
function shown(value: Value, decls: ReadonlyMap<string, Decl>): string {
  switch (value.v) {
    case "var": return sourceName(value.name);
    case "none": return value.k.k === "maybe" && value.k.style === "null" ? "null" : "undefined";
    case "wrap":
    case "some": return shown(value.value, decls);
    case "when": return "a value that may be absent";
    case "cases": return "a choice by case";
    case "bind": return shown(value.body, decls);
    case "field": return value.of.v === "var" || value.of.v === "field" ? `${shown(value.of, decls)}.${value.field}` : `${value.field} of ${shown(value.of, decls)}`;
    case "pick": return "a value picked by a condition";
    case "lit": return JSON.stringify(value.value);
    case "call": return `the result of ${value.fn}`;
    case "is": return "a condition";
    case "op":
      if (value.op === "int.abs") return "an absolute value";
      if (isShow(value.op)) return "a number as text";
      if (value.op === "string.length") return "a string's length";
      if (value.op === "string.drop_start" || value.op === "string.drop_end") return "part of a string";
      return OPS[value.op].ret.k === "bool" ? "a condition" : "a computed value";
    case "list": return value.items.length ? "[ ... ]" : "[]";
    case "join": return "[ ... ]";
    case "over": return GIVEN[value.how];
    case "sort": return "a list sorted";
    case "series": return "a list made from a count";
    case "reverse": return "a list reversed";
    case "flat": return "a list of lists flattened";
    case "at": return "an item read by position";
    case "slice": return "part of a list";
    case "lookup": return "a value read by key";
    case "listing": return `the ${value.of} of a map`;
    case "entries": return "a map";
    case "tuple": return "a tuple";
    case "item": return "a tuple's item";
    case "make": {
      const decl = declOf(value.type, decls);
      if (decl?.kind === "enum") return JSON.stringify(value.tag);
      if (decl?.kind === "union") return `{ ${decl.tagKey}: ${JSON.stringify(tagLiteral(decl, value.tag))}${value.fields.size ? ", ..." : ""} }`;
      return "{ ... }";
    }
  }
}

/** The changes to `fn`, found by walking its paths. */
function mutator(fn: HostFn, decls: ReadonlyMap<string, Decl>) {
  const sameType = (a: K, b: K): boolean => bendTypeOf(a, decls) === bendTypeOf(b, decls);

  const shapesOf = (k: K | undefined): readonly Shape[] => casesOfType(k, decls);

  /** Those of `shapes` each of `arms` is run for, in order, and last those no arm lists. */
  const shapesByArm = (shapes: readonly Shape[], arms: Cases["arms"] | Branch["arms"]): readonly (readonly Shape[])[] =>
    tagsByArm(arms, shapes.flatMap((c) => c.tag ?? [])).map((tags) => shapes.filter((c) => c.tag !== undefined && tags.includes(c.tag)));

  /** The type of the value one of `shapes` is, held with nothing around it, where that is all they are. */
  const heldAs = ([only, ...others]: readonly Shape[]): K | undefined => (others.length ? undefined : only?.holds);

  /** `v` with what it gives for any other case in arm `i` too, when that differs and the arm's own cases have each field it reads, of the same type. The plain value of an `either` has another type in each case, so what reads that stays where it is. */
  const asOtherwise = (v: Cases, i: number): readonly Change<Value>[] => {
    const arm = v.arms[i];
    const byArm = shapesByArm(shapesOf(v.type), v.arms);
    const [here = [], others = []] = [byArm[i], byArm.at(-1)];
    if (!arm || !here.length || codeOf(arm.value) === codeOf(v.otherwise) || readsOf(v.otherwise).includes(presentOf(v.name))) return [];
    const canRead = fieldsRead(v.name, v.otherwise).every((field) => {
      const [first, ...rest] = [...here, ...others].map((c) => c.fields.find((f) => f.ts === field)?.type);
      return first && rest.every((k) => k && sameType(first, k));
    });
    return canRead ? [{ to: { ...v, arms: v.arms.with(i, { ...arm, value: v.otherwise }) }, at: v.at, change: `takes ${arm.tags.map((tag) => JSON.stringify(tag)).join(" or ")} as any other case` }] : [];
  };

  /** The changes to `v` itself, leaving its parts as they are. */
  const ownChanges = (v: Value): readonly Change<Value>[] => {
    switch (v.v) {
      case "pick": return swapped(v);
      case "is": return [negated(v)];
      case "over": return opposed(v);
      case "sort": return [otherWay(v)];
      case "when": return alwaysAbsent(v);
      case "cases": return v.arms.flatMap((_, i) => asOtherwise(v, i));
      case "var":
      case "field":
      case "item":
      case "make":
      case "wrap":
      case "tuple":
      case "bind":
      case "series":
      case "call":
      case "op":
      case "list":
      case "join":
      case "reverse":
      case "flat":
      case "at":
      case "slice":
      case "lookup":
      case "listing":
      case "entries":
      case "none":
      case "some":
      case "lit": return [];
    }
  };

  /** The changes to the parts of `v`, as the whole of `v` with each. A `filter` that is one tag test keeps the other items when the test is negated, and a `sort` by one sorts the other way, so that isn't a second change. */
  const changesInside = (v: Value): readonly Change<Value>[] =>
    partsOf(v).flatMap((part, i) => {
      const sameAsOpposed = ((v.v === "over" && v.how === "filter") || v.v === "sort") && part === v.body && part.v === "is";
      return around(sameAsOpposed ? changesInside(part) : changesIn(part), (to) => mapParts(v, (x, place) => (place === i ? to : x)));
    });

  /** Each `pick` in `v` swapped, each `is` negated, each `over` opposed, each `sort` the other way, each `when` only its `none` side and each arm of a `cases` its `otherwise`, at any depth, as the whole of `v` with that change. */
  const changesIn = (v: Value): readonly Change<Value>[] => [...ownChanges(v), ...changesInside(v)];

  /** The cases variable `name` can still be at `path`. */
  const leftOf = (path: Path, name: string): readonly Shape[] => {
    const n = nameOf(path, name);
    return path.left.get(n) ?? shapesOf(path.kinds.get(n));
  };

  /** The case `name` is, when only one is left. */
  const onlyOf = (path: Path, name: string): Shape | undefined => {
    const [first, ...rest] = leftOf(path, name);
    return rest.length ? undefined : first;
  };

  /** The tag of the case `v` is, when that is known. */
  const tagOf = (v: Value, path: Path): string | undefined => {
    switch (v.v) {
      case "make": return v.tag;
      case "wrap": return v.is;
      case "lit": return String(v.value);
      case "none":
      case "some": return v.v;
      case "var": return onlyOf(path, v.name)?.tag;
      case "field":
      case "item":
      case "tuple":
      case "pick":
      case "is":
      case "call":
      case "op":
      case "list":
      case "join":
      case "over":
      case "sort":
      case "series":
      case "reverse":
      case "flat":
      case "at":
      case "slice":
      case "lookup":
      case "listing":
      case "entries":
      case "when":
      case "bind":
      case "cases": return undefined;
    }
  };

  /** `value`, which the host holds with nothing around it, as case `tag` of type `k`; undefined where `k` has no such case. */
  const heldIn = (k: K, tag: string | undefined, value: Value, at: Where): Value | undefined => {
    if (k.k === "maybe") return tag === "some" ? { v: "some", value, k, at } : undefined;
    const decl = declOf(k, decls);
    const c = decl?.kind === "either" ? decl.cases.find((x) => x.is === tag) : undefined;
    return decl && c && { v: "wrap", type: decl.name, is: c.is, value, at };
  };

  /**
   * What `name`, a parameter or local of type `k`, can be read as at `path`, each with its type. An optional that is present there
   * is read as its inner value, and that value again as an optional; so is an `either` whose case is known.
   */
  const readings = (path: Path, name: string, k: K, at: Where): readonly { readonly value: Value; readonly k: K }[] => {
    const held = path.kinds.get(presentOf(name));
    const inside = held ? readings(path, presentOf(name), held, at) : [];
    const whole = held && inside[0] && heldIn(k, shapesOf(k).find((c) => c.holds && sameType(c.holds, held))?.tag, inside[0].value, at);
    return whole ? [{ value: whole, k }, ...inside] : [{ value: { v: "var", name, at }, k }];
  };

  /** What each parameter can be read as at `path`. */
  const paramsAt = (path: Path, at: Where): ReturnType<typeof readings> => fn.params.flatMap((p) => readings(path, p.name, p.k, at));

  /** `path` where `name` is one of `shapes`; undefined when there are none, so no path gets there. */
  const narrowed = (path: Path, name: string, shapes: readonly Shape[]): Path | undefined => {
    if (!shapes.length) return undefined;
    const n = nameOf(path, name);
    return { ...path, left: new Map(path.left).set(n, shapes), matched: new Set(path.matched).add(n) };
  };

  /** What is known in each of `arms`, by the case variable `on` is there, and last where no arm lists its case; undefined where no path gets. */
  const inArms = (path: Path, on: string, arms: Cases["arms"] | Branch["arms"]): readonly (Path | undefined)[] => {
    return shapesByArm(leftOf(path, on), arms).map((taken) => {
      const at = narrowed(path, on, taken);
      const holds = heldAs(taken);
      return at && holds ? { ...at, kinds: new Map(at.kinds).set(presentOf(on), holds) } : at;
    });
  };

  /** What is known on every one of the paths `ends`, which parted at `before`. `matched` names the variables that can have been matched on the way. */
  const common = (before: Path, ends: readonly [Path, ...Path[]], matched: ReadonlySet<string>): Path => {
    const aliases = new Map([...ends[0].aliases].filter(([alias, root]) => before.kinds.has(alias) && before.kinds.has(root) && ends.every((p) => p.aliases.get(alias) === root)));
    const stillLeft = (name: string, k: K) => shapesOf(k).filter((s) => ends.some((p) => leftOf(p, name).some((x) => x.tag === s.tag)));
    return {
      // An optional set on one of the paths is no longer known to be present.
      kinds: new Map([...before.kinds].filter(([name]) => ends.every((p) => p.kinds.has(name)))),
      aliases,
      left: new Map([...before.kinds].map(([name, k]) => [name, stillLeft(name, k)])),
      matched: new Set([...matched].filter((name) => ends.every((p) => p.matched.has(name)))),
    };
  };

  /** What is known where the paths `ends` come back together; undefined when none gets there. */
  const joined = (before: Path, ends: readonly (Path | undefined)[], matched = before.matched): Path | undefined => {
    const [first, ...rest] = ends.filter((p) => p !== undefined);
    return first && common(before, [first, ...rest], matched);
  };

  /** `path` where no other local goes by `name`, or by a value it holds inside it: the first that did keeps what that was, and the others go by that one. */
  const parted = (path: Path, name: string): Path => {
    const heir = [...path.aliases].find(([, root]) => root === name)?.[0];
    if (heir === undefined) return [...path.aliases.values()].some((root) => isInside(name, root)) ? parted(path, presentOf(name)) : path;
    const kept = <T>(of: ReadonlyMap<string, T>): Map<string, T> => new Map([...of, ...[...of].flatMap(([host, x]) => (isInside(name, host) ? [[movedTo(host, name, heir) ?? host, x] as const] : []))]);
    const aliases = new Map([...path.aliases].flatMap(([alias, root]) => (alias === heir ? [] : [[alias, movedTo(root, name, heir) ?? root] as const])));
    return { ...path, aliases, kinds: kept(path.kinds), left: kept(path.left).set(heir, leftOf(path, name)) };
  };

  /** What is known after local `name` gets `value`. A local that went by `name` keeps what `name` was. */
  const assigned = (before: Path, name: string, value: Value): Path => {
    if (value.v === "var" && nameOf(before, value.name) === nameOf(before, name)) return before;
    const path = parted(before, name);
    const kinds = new Map([...path.kinds].filter(([host]) => !isInside(name, host)));
    const aliases = new Map(path.aliases);
    const left = new Map([...path.left].filter(([host]) => !isInside(name, host)));
    const matched = new Set(path.matched);
    aliases.delete(name);
    left.delete(name);
    matched.delete(name);
    if (value.v === "var") aliases.set(name, nameOf(path, value.name));
    if (value.v === "make" || value.v === "wrap" || value.v === "lit" || value.v === "none" || value.v === "some") left.set(name, shapesOf(path.kinds.get(name)).filter((c) => c.tag === tagOf(value, path)));
    return { ...path, kinds, aliases, left, matched };
  };

  /** What `was` holds in field `f`, of the same type. */
  const fieldIn = (was: Value, f: Field, path: Path): Value | undefined => {
    const has = (s: Shape): boolean => s.fields.some((g) => g.ts === f.ts && sameType(g.type, f.type));
    if (was.v === "make") return shapesOf(was.type).some((s) => s.tag === was.tag && has(s)) ? was.fields.get(f.ts) : undefined;
    if (was.v !== "var" || !path.matched.has(nameOf(path, was.name))) return undefined;
    return leftOf(path, was.name).every(has) ? { v: "field", of: was, field: f.ts, at: was.at } : undefined;
  };

  /** A value of case `c`, each field taken from `was` or else from a parameter; none when a field has neither. */
  const filled = (c: Shape, was: Value, path: Path): readonly Value[] => {
    const fields = c.fields.flatMap((f): readonly (readonly [string, Value])[] => {
      const given = fieldIn(was, f, path) ?? paramsAt(path, was.at).find((p) => sameType(p.k, f.type))?.value;
      return given ? [[f.ts, given]] : [];
    });
    if (fields.length !== c.fields.length) return [];
    const [inner] = fields;
    const held = c.holds && inner && heldIn(fn.ret, c.tag, inner[1], was.at);
    if (held) return [held];
    return [fn.ret.k === "maybe" ? { v: "none", k: fn.ret, at: was.at } : { v: "make", type: fn.ret, tag: c.tag, fields: new Map(fields), at: was.at }];
  };

  /** Each other case of the union, `either`, enum or optional type `fn` returns. */
  const otherCases = (was: Value, path: Path): readonly Value[] => {
    if (fn.ret.k === "bool" || !tagsOf(fn.ret, decls).length) return [];
    const tag = tagOf(was, path);
    return shapesOf(fn.ret).filter((c) => c.tag !== tag).flatMap((c) => filled(c, was, path));
  };

  /** Whether variable `name` at `path` holds what `was` gives. */
  const givesSame = (name: string, was: Value, path: Path): boolean => {
    if (was.v === "var" && nameOf(path, was.name) === name) return true;
    const only = onlyOf(path, name);
    if (!only) return false;
    if (was.v === "lit" || was.v === "none") return tagOf(was, path) === only.tag;
    if (was.v === "var") return !only.fields.length && onlyOf(path, was.name)?.tag === only.tag;
    const isOwnPart = (x: Value | undefined, part: string): boolean => x !== undefined && isPartRead(x) && x.of.v === "var" && nameOf(path, x.of.name) === name && partName(x) === part;
    if (was.v === "tuple") return was.items.every((x, i) => isOwnPart(x, String(i)));
    return was.v === "make" && was.tag === only.tag && only.fields.every((f) => isOwnPart(was.fields.get(f.ts), f.ts));
  };

  /** Whether `reading`, one of {@link readings}, gives what `was` does. A value that is held with nothing around it can be returned as that or by the variable it is in. */
  const isSame = (reading: Value, was: Value, path: Path): boolean => {
    if (reading.v !== "some" && reading.v !== "wrap") return reading.v === "var" && givesSame(reading.name, was, path);
    if (was.v === "var") return reading.value.v === "var" && reading.value.name === presentOf(nameOf(path, was.name));
    return was.v === reading.v && isSame(reading.value, was.value, path);
  };

  const otherParams = (was: Value, path: Path): readonly Value[] => paramsAt(path, was.at).filter((p) => sameType(p.k, fn.ret) && !isSame(p.value, was, path)).map((p) => p.value);

  const flipped = (was: Value): readonly Value[] => (was.v === "lit" && was.k.k === "bool" ? [{ ...was, value: was.value !== true }] : []);

  /** `path` where condition `cond` is `tag`; undefined when it can't be. */
  const sideOf = (path: Path, cond: Value, tag: "true" | "false"): Path | undefined => {
    if (cond.v === "var") return narrowed(path, cond.name, leftOf(path, cond.name).filter((c) => c.tag === tag));
    const [inner] = partsOf(cond);
    if (cond.v === "op" && cond.op === "bool.not" && inner) return sideOf(path, inner, tag === "true" ? "false" : "true");
    if (cond.v !== "is" || cond.of.v !== "var") return path;
    // Unlike a branch, a tag test leaves the variable closed, so its fields still can't be read.
    const left = leftOf(path, cond.of.name).filter((c) => c.tag !== undefined && cond.tags.includes(c.tag) === (tag === "true"));
    return left.length ? { ...path, left: new Map(path.left).set(nameOf(path, cond.of.name), left) } : undefined;
  };

  const inWords = (v: Value): string => shown(v, decls);

  /** The changes to `was`, a value returned at `at`. Each side of a `pick` is a value returned where its condition chooses it, and each arm of a `cases` where its value is that case. */
  const returnedValue = (was: Value, at: Where, path: Path | undefined): readonly Change<Value>[] => {
    if (!path) return [];
    if (was.v === "cases") return returnedCase(was, path);
    if (was.v !== "pick") {
      const others = [...otherCases(was, path), ...flipped(was), ...otherParams(was, path)];
      return [...changesIn(was), ...others.map((to) => ({ to, at, change: `${givenAs(to, "now", inWords)} where it ${givenAs(was, "before", inWords)}` }))];
    }
    const { cond, yes, no } = was;
    return [
      ...swapped(was),
      ...around(changesIn(cond), (to): Value => ({ ...was, cond: to })),
      ...around(returnedValue(yes, yes.at, sideOf(path, cond, "true")), (to): Value => ({ ...was, yes: to })),
      ...around(returnedValue(no, no.at, sideOf(path, cond, "false")), (to): Value => ({ ...was, no: to })),
    ];
  };

  const returnedCase = (was: Cases, path: Path): readonly Change<Value>[] => {
    const paths = inArms(assigned({ ...path, kinds: new Map(path.kinds).set(was.name, was.type) }, was.name, was.on), was.name, was.arms);
    const inSides = partsOf(was).slice(1).flatMap((side, i) => around(returnedValue(side, side.at, paths[i]), (to) => mapParts(was, (x, place) => (place === i + 1 ? to : x))));
    // Another value for an arm can be the one `otherwise` has.
    const codes = new Set(inSides.map((c) => codeOf(c.to)));
    const swaps = was.arms.flatMap((_, i) => (paths[i] ? asOtherwise(was, i) : [])).filter((c) => !codes.has(codeOf(c.to)));
    return [...swaps, ...around(changesIn(was.on), (to): Value => ({ ...was, on: to })), ...inSides];
  };

  const returned = (s: Extract<Stmt, { s: "return" }>, path: Path): Walked<Stmt> => ({
    changes: around(returnedValue(s.value, s.at, path), (value): Stmt => ({ ...s, value })),
    after: undefined,
  });

  const bound = (s: Extract<Stmt, { s: "let" }>, path: Path): Walked<Stmt> => ({
    changes: [],
    after: assigned({ ...path, kinds: new Map(path.kinds).set(s.name, s.k) }, s.name, s.value),
  });

  /** A `set` of a call or a built value can be left out, so the local stays as it was. */
  const reassigned = (s: Extract<Stmt, { s: "set" }>, path: Path): Walked<Stmt> => {
    const { v } = s.value;
    const k = path.kinds.get(s.name);
    const [was] = k ? readings(path, s.name, k, s.value.at) : [];
    const computed = v === "call" || v === "list" || ((v === "make" || v === "wrap" || v === "tuple" || v === "some" || v === "none") && !givesSame(nameOf(path, s.name), s.value, path));
    return {
      changes: computed && was && !isSame(was.value, s.value, path) ? [{ to: { ...s, value: was.value }, at: s.at, change: `leaves ${s.name} unchanged where it was set` }] : [],
      after: assigned(path, s.name, s.value),
    };
  };

  /** The paths that have left a round of the loop being walked; undefined outside a loop. */
  let left: Left | undefined;

  /** A `break` can go on with the loop instead. */
  const jumped = (s: Extract<Stmt, { s: "continue" | "break" }>, path: Path): Walked<Stmt> => {
    left?.[s.s].push(path);
    return { changes: s.s === "break" ? [{ to: { s: "continue", at: s.at }, at: s.at, change: "goes on with the loop where it stopped" }] : [], after: undefined };
  };

  /** A counted loop can leave out its last round. */
  const shortened = (s: LoopStmt): readonly Change<Stmt>[] =>
    s.s === "count" ? [{ to: { ...s, to: { v: "op", op: "nat.sub", args: [s.to, { v: "lit", k: NAT, value: 1, at: s.at }], at: s.at } }, at: s.at, change: "stops one round early" }] : [];

  /** One pass of loop `s` from `path`, and the paths that left it early. */
  const passed = (s: LoopStmt, path: Path): { readonly pass: Walked<readonly Stmt[]>; readonly early: Left } => {
    const outer = left;
    const early: Left = { continue: [], break: [] };
    left = early;
    const pass = walk(s.body, { ...path, kinds: new Map([...path.kinds, ...roundVariables(s).map(({ name, k }) => [name, k] as const)]) });
    left = outer;
    return { pass, early };
  };

  /** The loop is walked with what holds at the start of every pass: what no number of passes before it has changed. A `break` leaves it from where it stands. */
  const looped = (s: LoopStmt, path: Path): Walked<Stmt> => {
    const { pass, early } = passed(s, path);
    const next = common(path, [path, ...(pass.after ? [pass.after] : []), ...early.continue], path.matched);
    const settled = next.kinds.size === path.kinds.size && next.aliases.size === path.aliases.size && next.matched.size === path.matched.size && [...path.kinds.keys()].every((name) => leftOf(next, name).length === leftOf(path, name).length);
    if (!settled) return looped(s, next);
    return { changes: [...shortened(s), ...around(pass.changes, (body): Stmt => ({ ...s, body }))], after: common(path, [next, ...early.break], path.matched) };
  };

  const chosen = (s: Extract<Stmt, { s: "if" }>, path: Path): Walked<Stmt> => {
    const yes = walk(s.yes, sideOf(path, s.cond, "true"));
    const no = walk(s.no, sideOf(path, s.cond, "false"));
    const flip: readonly Change<Stmt>[] = codeOf(s.yes) === codeOf(s.no) ? [] : [{ to: { ...s, yes: s.no, no: s.yes }, at: s.at, change: "takes the other side of the if" }];
    return {
      changes: [...flip, ...around(yes.changes, (body): Stmt => ({ ...s, yes: body })), ...around(no.changes, (body): Stmt => ({ ...s, no: body }))],
      after: joined(path, [yes.after, no.after]),
    };
  };

  const branched = (s: Branch, path: Path): Walked<Stmt> => {
    const paths = inArms(path, s.on, s.arms);
    const arms = s.arms.map((arm, i) => ({ arm, walked: walk(arm.body, paths[i]) }));
    const otherwise = walk(s.otherwise, paths.at(-1));
    // Lowering copies the statements after a branch into each case that reaches them, so a field of `on` can be read there.
    const end = joined(path, [...arms.map((a) => a.walked.after), otherwise.after], new Set(path.matched).add(nameOf(path, s.on)));
    return {
      changes: [
        ...arms.flatMap(({ arm, walked }, i) => around(walked.changes, (body): Stmt => ({ ...s, arms: s.arms.with(i, { ...arm, body }) }))),
        ...around(otherwise.changes, (body): Stmt => ({ ...s, otherwise: body })),
      ],
      after: end,
    };
  };

  /** The changes to `s` itself and to the statements inside it. */
  const changed = (s: Exclude<Stmt, { s: "return" }>, path: Path): Walked<Stmt> => {
    switch (s.s) {
      case "let": return bound(s, path);
      case "set": return reassigned(s, path);
      case "each":
      case "count": return looped(s, path);
      case "continue":
      case "break": return jumped(s, path);
      case "if": return chosen(s, path);
      case "branch": return branched(s, path);
    }
  };

  const statement = (s: Stmt, path: Path): Walked<Stmt> => {
    if (s.s === "return") return returned(s, path);
    const { changes, after } = changed(s, path);
    return { changes: [...ownValues(s).flatMap((v, i) => around(changesIn(v), (to) => mapOwnValues(s, (x, place) => (place === i ? to : x)))), ...changes], after };
  };

  /** Each change to one statement of `stmts`, as the whole list with that change. */
  const walk = (stmts: readonly Stmt[], path: Path | undefined): Walked<readonly Stmt[]> => {
    const changes: Change<readonly Stmt[]>[] = [];
    let here = path;
    for (const [i, s] of stmts.entries()) {
      if (!here) break;
      const one = statement(s, here);
      changes.push(...around(one.changes, (to) => stmts.with(i, to)));
      here = one.after;
    }
    return { changes, after: here };
  };

  return walk;
}

/**
 * Every single change to `source` that keeps its types, in source order: each `return` given another
 * value of the return type, each `if` and `pick` with its sides swapped, each `is` negated, each `some`
 * and `every` in place of the other, each `filter` keeping the other items, each `sort` the other way, each `when` only its `none` side,
 * each arm of a `cases` its `otherwise`, each `set` of a computed value left out, each `break` going on with its loop and each counted loop one round
 * shorter. None gives what `source` already gave.
 */
export function mutantsOf(source: HostFn, decls: ReadonlyMap<string, Decl>): readonly Mutant[] {
  const fn = openedFn(source, decls);
  const start: Path = { kinds: new Map(fn.params.map((p) => [p.name, p.k])), aliases: new Map(), left: new Map(), matched: new Set() };
  return mutator(fn, decls)(fn.body, start).changes.map(({ to, at, change }) => ({ fn: { ...fn, body: to }, at, change }));
}
