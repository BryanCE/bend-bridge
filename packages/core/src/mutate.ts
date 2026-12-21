/**
 * Mutants: a host function broken on purpose, one change at a time. A change every law still holds
 * on is a change no law notices.
 *
 * A change that gives what the function already gave on that path is no mutant, since no law could
 * notice it. So the walk follows which cases each variable can still be.
 *
 * @module
 */
import { bendTypeOf } from "./emit-bend.ts";
import type { HostFn, Stmt, Value, Where } from "./host-ir.ts";
import type { Decl, Field, K } from "./ir.ts";
import { casesOf } from "./lower-host.ts";

/** One deliberate change to a function: the changed function, where the change is, and what it is in plain words. */
export type Mutant = { readonly fn: HostFn; readonly at: Where; readonly change: string };

/** A case a value can be: the tag that picks it (none for a record or tuple) and its fields. */
type Shape = { readonly tag: string | undefined; readonly fields: readonly Field[] };

const BOOLS: readonly Shape[] = [{ tag: "true", fields: [] }, { tag: "false", fields: [] }];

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

/** `changes` to a part, as changes to the whole that `put` builds around it. */
const around = <T, U>(changes: readonly Change<T>[], put: (to: T) => U): readonly Change<U>[] => changes.map((c) => ({ ...c, to: put(c.to) }));

/** A statement list without its places: two lists with the same code do the same. */
const codeOf = (stmts: readonly Stmt[]): string => JSON.stringify(stmts, (key, x: unknown) => (key === "at" ? undefined : x instanceof Map ? [...x] : x));

const nameOf = (path: Path, name: string): string => path.aliases.get(name) ?? name;

/** `value` as the developer would read it. */
function shown(value: Value, decls: ReadonlyMap<string, Decl>): string {
  switch (value.v) {
    case "var": return value.name;
    case "field": return `${value.of}.${value.field}`;
    case "lit": return JSON.stringify(value.value);
    case "call": return `the result of ${value.fn}`;
    case "op": return "a condition";
    case "make": {
      const decl = value.type.k === "ref" ? decls.get(value.type.name) : undefined;
      if (decl?.kind === "enum") return JSON.stringify(value.tag);
      if (decl?.kind === "union") return `{ ${decl.tagKey}: ${JSON.stringify(value.tag)}${value.fields.size ? ", ..." : ""} }`;
      return decl?.kind === "tuple" ? "[ ... ]" : "{ ... }";
    }
  }
}

/** The changes to `fn`, found by walking its paths. */
function mutator(fn: HostFn, decls: ReadonlyMap<string, Decl>) {
  const sameType = (a: K, b: K): boolean => bendTypeOf(a, decls) === bendTypeOf(b, decls);

  const shapesOf = (k: K | undefined): readonly Shape[] => {
    if (k?.k === "bool") return BOOLS;
    const decl = k?.k === "ref" ? decls.get(k.name) : undefined;
    return decl ? casesOf(decl) : [];
  };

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

  /** `path` where `name` is one of `shapes`; undefined when there are none, so no path gets there. */
  const narrowed = (path: Path, name: string, shapes: readonly Shape[]): Path | undefined => {
    if (!shapes.length) return undefined;
    const n = nameOf(path, name);
    return { ...path, left: new Map(path.left).set(n, shapes), matched: new Set(path.matched).add(n) };
  };

  /** What is known where the paths `ends`, which parted at `before`, come back together. */
  const joined = (before: Path, ends: readonly (Path | undefined)[]): Path | undefined => {
    const live = ends.filter((p) => p !== undefined);
    if (!live.length) return undefined;
    const stillLeft = (name: string) => leftOf(before, name).filter((s) => live.some((p) => leftOf(p, name).some((x) => x.tag === s.tag)));
    return { ...before, left: new Map([...before.kinds.keys()].map((name) => [name, stillLeft(name)])) };
  };

  /** What `was` holds in field `f`, of the same type. */
  const fieldIn = (was: Value, f: Field, path: Path): Value | undefined => {
    const has = (s: Shape): boolean => s.fields.some((g) => g.ts === f.ts && sameType(g.type, f.type));
    if (was.v === "make") return shapesOf(was.type).some((s) => s.tag === was.tag && has(s)) ? was.fields.get(f.ts) : undefined;
    if (was.v !== "var" || !path.matched.has(nameOf(path, was.name))) return undefined;
    return leftOf(path, was.name).every(has) ? { v: "field", of: was.name, field: f.ts, at: was.at } : undefined;
  };

  /** A value of case `c`, each field taken from `was` or else from a parameter; none when a field has neither. */
  const filled = (c: Shape, was: Value, path: Path): readonly Value[] => {
    const fields = c.fields.flatMap((f): readonly (readonly [string, Value])[] => {
      const param = fn.params.find((p) => sameType(p.k, f.type));
      const given: Value | undefined = fieldIn(was, f, path) ?? (param && { v: "var", name: param.name, at: was.at });
      return given ? [[f.ts, given]] : [];
    });
    return fields.length === c.fields.length ? [{ v: "make", type: fn.ret, tag: c.tag, fields: new Map(fields), at: was.at }] : [];
  };

  /** Each other case of the union or enum `fn` returns. */
  const otherCases = (was: Value, path: Path): readonly Value[] => {
    const decl = fn.ret.k === "ref" ? decls.get(fn.ret.name) : undefined;
    if (decl?.kind !== "union" && decl?.kind !== "enum") return [];
    const tag = was.v === "make" ? was.tag : was.v === "var" ? onlyOf(path, was.name)?.tag : undefined;
    return casesOf(decl).filter((c) => c.tag !== tag).flatMap((c) => filled(c, was, path));
  };

  /** Whether returning parameter `param` at `path` gives what returning `was` gives. */
  const givesSame = (param: string, was: Value, path: Path): boolean => {
    if (was.v === "var" && nameOf(path, was.name) === param) return true;
    const only = onlyOf(path, param);
    if (!only) return false;
    if (was.v === "lit") return String(was.value) === only.tag;
    if (was.v === "var") return !only.fields.length && onlyOf(path, was.name)?.tag === only.tag;
    return was.v === "make" && was.tag === only.tag && only.fields.every((f) => {
      const x = was.fields.get(f.ts);
      return x?.v === "field" && nameOf(path, x.of) === param && x.field === f.ts;
    });
  };

  const otherParams = (was: Value, path: Path): readonly Value[] =>
    fn.params.filter((p) => sameType(p.k, fn.ret) && !givesSame(p.name, was, path)).map((p) => ({ v: "var", name: p.name, at: was.at }));

  const flipped = (was: Value): readonly Value[] => (was.v === "lit" && was.k.k === "bool" ? [{ ...was, value: was.value !== true }] : []);

  const returned = (s: Extract<Stmt, { s: "return" }>, path: Path): Walked<Stmt> => ({
    changes: [...otherCases(s.value, path), ...flipped(s.value), ...otherParams(s.value, path)].map((value) => ({
      to: { ...s, value },
      at: s.at,
      change: `returns ${shown(value, decls)} where it returned ${shown(s.value, decls)}`,
    })),
    after: undefined,
  });

  const bound = (s: Extract<Stmt, { s: "let" }>, path: Path): Walked<Stmt> => {
    const aliases = s.value.v === "var" ? new Map(path.aliases).set(s.name, nameOf(path, s.value.name)) : path.aliases;
    return { changes: [], after: { ...path, kinds: new Map(path.kinds).set(s.name, s.k), aliases } };
  };

  const chosen = (s: Extract<Stmt, { s: "if" }>, path: Path): Walked<Stmt> => {
    const side = (tag: "true" | "false"): Path | undefined =>
      s.cond.v === "var" ? narrowed(path, s.cond.name, leftOf(path, s.cond.name).filter((c) => c.tag === tag)) : path;
    const yes = walk(s.yes, side("true"));
    const no = walk(s.no, side("false"));
    const swapped: readonly Change<Stmt>[] = codeOf(s.yes) === codeOf(s.no) ? [] : [{ to: { ...s, yes: s.no, no: s.yes }, at: s.at, change: "takes the other side of the if" }];
    return {
      changes: [...swapped, ...around(yes.changes, (body): Stmt => ({ ...s, yes: body })), ...around(no.changes, (body): Stmt => ({ ...s, no: body }))],
      after: joined(path, [yes.after, no.after]),
    };
  };

  const branched = (s: Extract<Stmt, { s: "branch" }>, path: Path): Walked<Stmt> => {
    let rest = leftOf(path, s.on);
    const arms = s.arms.map((arm) => {
      const taken = rest.filter((c) => c.tag !== undefined && arm.tags.includes(c.tag));
      rest = rest.filter((c) => !taken.includes(c));
      return { arm, walked: walk(arm.body, narrowed(path, s.on, taken)) };
    });
    const otherwise = walk(s.otherwise, narrowed(path, s.on, rest));
    const end = joined(path, [...arms.map((a) => a.walked.after), otherwise.after]);
    return {
      changes: [
        ...arms.flatMap(({ arm, walked }, i) => around(walked.changes, (body): Stmt => ({ ...s, arms: s.arms.with(i, { ...arm, body }) }))),
        ...around(otherwise.changes, (body): Stmt => ({ ...s, otherwise: body })),
      ],
      // Lowering copies the statements after a branch into each case that reaches them, so a field of `on` can be read there.
      after: end && { ...end, matched: new Set(end.matched).add(nameOf(path, s.on)) },
    };
  };

  const statement = (s: Stmt, path: Path): Walked<Stmt> => {
    switch (s.s) {
      case "return": return returned(s, path);
      case "let": return bound(s, path);
      case "if": return chosen(s, path);
      case "branch": return branched(s, path);
    }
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
 * Every single change to `fn` that keeps its types, in source order: each `return` given another
 * value of the return type, and each `if` with its sides swapped. None gives what `fn` already gave.
 */
export function mutantsOf(fn: HostFn, decls: ReadonlyMap<string, Decl>): readonly Mutant[] {
  const start: Path = { kinds: new Map(fn.params.map((p) => [p.name, p.k])), aliases: new Map(), left: new Map(), matched: new Set() };
  return mutator(fn, decls)(fn.body, start).changes.map(({ to, at, change }) => ({ fn: { ...fn, body: to }, at, change }));
}
