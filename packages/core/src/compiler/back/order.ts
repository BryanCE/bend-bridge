/**
 * Every `match` on a variable that Bend can open there (pass 8 of docs/COMPILER.md).
 *
 * A def matches its own parameters and what those matches bind, each no earlier than the last one matched. So a `match` on any other variable moves to a function that takes that
 * variable first. A record is opened where a part of it is first read, and what is opened is read by its parts from then on.
 *
 * @module
 */
import type { Case } from "../../cases.ts";
import { casesIn } from "../type-of.ts";
import { type Code, type CodeArm, ctorIn, type Fun, funOf, give, type Module, type Open, type Ordered, type Placed, read, run, sameAs, type Val, type Var, wholeOf } from "./code.ts";
import { standing } from "./context.ts";

/**
 * What is known at one point. `scope` are the variables that can be read, in the order a def takes them, `matchable` those a `match` may still open, in binder
 * order, and `loops` the functions this is in a round of. `owner` is the function whose code this is.
 */
type At = { readonly scope: readonly Var[]; readonly matchable: readonly Var[]; readonly open: Open; readonly loops: readonly Fun[]; readonly owner: Fun };

type PartRead = Extract<Val, { v: "part" }>;

/** The variables after `x` in `matchable`. */
const after = (matchable: readonly Var[], x: Var): readonly Var[] => matchable.slice(matchable.indexOf(x) + 1);

const without = (from: readonly Var[], gone: readonly Var[]): readonly Var[] => from.filter((x) => !gone.includes(x));

/** `main`, whose code and that of every function in it is in `bodies`, each `match` in place. */
export const order = (module: Module, main: Fun, bodies: ReadonlyMap<Fun, Code>): ReadonlyMap<Fun, Placed> => {
  const placed = new Map<Fun, Placed>();
  const begun = new Set<Fun>();
  /** The function that reads a field which many cases have, by the type, the field and the cases. */
  const readers = new Map<string, { readonly fun: Fun; readonly takes: Var }>();

  const casesOf = ({ type, cases }: Var): readonly Case[] => {
    const all = type ? [...casesIn(type, module.types).values()] : [];
    return cases ? all.filter((c) => c.tag === undefined || cases.includes(c.tag)) : all;
  };

  /** Puts the code of `fun` in place, where it is written at `at`. In a def of its own a `match` can open every variable of `opens`, and all it reads where nothing else is said. */
  const place = (fun: Fun, at: At, code: Code | undefined = bodies.get(fun), opens?: readonly Var[]): void => {
    if (begun.has(fun)) return;
    begun.add(fun);
    if (!code) throw new Error("bend-bridge: a function of the back end has no code");
    if (fun.ret !== "Type" && "by" in fun.ret) place(fun.ret.by, { ...at, scope: [], open: new Map() });
    const own = [...fun.front, ...fun.back];
    const scope = [...at.scope, ...own.filter((x) => !x.hidden && !at.scope.includes(x))];
    const body = codeIn(code, { ...at, scope, matchable: [...fun.front, ...without(opens ?? scope, fun.front)], owner: fun });
    placed.set(fun, { body, scope: at.scope, loops: at.loops });
  };

  /** The one case a `match` with no tag to know opens `x` for: a record, a tuple, or the only case a union can be here. */
  const soleCase = (x: Var): Case | undefined => {
    const [only, ...others] = casesOf(x);
    return only && others.length === 0 && !only.holds ? only : undefined;
  };

  /** The first variable `value` reads a part of that is still to be opened, in the order they are read. */
  const unopened = (value: Val, open: Open): Var | undefined => {
    switch (value.v) {
      case "part": {
        const x = sameAs(value.of, open);
        return open.has(x) || !soleCase(x) ? undefined : x;
      }
      case "var":
      case "closed": return undefined;
      case "ctor":
      case "def": return firstOf(value.args, open);
      case "run": return firstOf(value.args.values(), open);
    }
  };
  const firstOf = (values: Iterable<Val>, open: Open): Var | undefined => {
    for (const value of values) {
      const found = unopened(value, open);
      if (found) return found;
    }
    return undefined;
  };

  /** A read of a field of `x` where it can be more than one case that has it: a call of a function that opens it. */
  const partOfMany = ({ field, type, at: where }: PartRead, x: Var, at: At): Val => {
    const cases = casesOf(x);
    const key = JSON.stringify([x.type, field, cases.map((c) => c.tag)]);
    const known = readers.get(key);
    if (known) return run(known.fun, [[known.takes, wholeOf(x, at.open)]]);
    const { type: whole } = x;
    if (!whole || !cases.length || cases.some((c) => !c.fields.some((f) => f.ts === field))) {
      module.problems.push({ where, problem: `\`${x.hint}.${field}\` is read where ${x.hint}'s case isn't known`, fix: `branch on ${x.hint}'s tag first, and read the field inside the branch` });
      return read(x);
    }
    const takes: Var = { hint: `cases_${x.hint}`, type: whole, ...(x.cases && { cases: x.cases }) };
    const fun = funOf({ role: "cases", on: x.hint, front: [takes], ret: type, at: where });
    readers.set(key, { fun, takes });
    const arms = [...casesIn(whole, module.types).values()].map((c): CodeArm => {
      const isHere = cases.some((mine) => mine.tag === c.tag);
      return { c, body: give(isHere ? { v: "part", of: takes, field, type, at: where } : standing(module, type, where)) };
    });
    place(fun, { ...at, scope: [], open: new Map() }, { c: "match", on: takes, arms });
    return run(fun, [[takes, wholeOf(x, at.open)]]);
  };

  /** `value` where everything it reads is open, with the functions it runs in place. */
  const valueIn = (value: Val, at: At): Val => {
    switch (value.v) {
      case "var": return wholeOf(value.of, at.open);
      case "part": {
        const x = sameAs(value.of, at.open);
        const found = at.open.get(x);
        if (!found || !("binds" in found)) return partOfMany(value, x, at);
        const part = found.binds[found.c.fields.findIndex((f) => f.ts === value.field)];
        return part ? wholeOf(part, at.open) : partOfMany(value, x, at);
      }
      case "closed": return value;
      case "ctor":
      case "def": return { ...value, args: value.args.map((arg) => valueIn(arg, at)) };
      case "run": {
        place(value.fun, at);
        return { ...value, args: new Map([...value.args].map(([param, arg]) => [param, valueIn(arg, at)])), open: at.open };
      }
    }
  };

  /** Runs `code` in a function that takes `x` first, since no `match` here can open that. */
  const lifted = (x: Var, code: Code, at: At): Ordered => {
    const fun = funOf({ role: "on", on: x, front: [x], ret: at.owner.ret, at: at.owner.at });
    place(fun, at, code);
    return { c: "give", value: { ...run(fun), open: at.open } };
  };

  /** What a `match` on `x` binds in the arm for `c`, and what is known there. */
  const arrive = (x: Var, { c, binds: named, as, brings, matchable }: Omit<CodeArm, "body">, at: At): { readonly binds: readonly Var[]; readonly at: At } => {
    const binds = named ?? c.fields.map((f): Var => (c.holds ? (as ?? { hint: x.hint, type: f.type, of: { whole: x } }) : { hint: `${x.hint}_${f.bend}`, type: f.type, of: { whole: x, field: f.bend } }));
    const open = new Map(at.open).set(x, { ctor: ctorIn(module, c), c, binds });
    const shown = binds.filter((bind) => !bind.hidden);
    const [held] = shown;
    // A value held bare is read as the variable itself was, which goes before the others. One that is a local of its own goes after them.
    const isLocal = held?.source !== undefined && held.source !== x.source;
    const place = at.scope.indexOf(x);
    const rest = without(at.scope, [x, ...(brings ?? shown)]);
    const scope = brings ? [...rest, ...brings] : place < 0 || (c.holds && isLocal) ? [...rest, ...shown] : c.holds ? [...shown, ...rest] : at.scope.flatMap((y) => (y === x ? shown : [y]));
    return { binds, at: { ...at, open, scope, matchable: matchable ?? [...(brings ?? shown), ...without(after(at.matchable, x), brings ?? [])] } };
  };

  /** Opens `x`, which is of case `sole` alone, and goes on with `use`. Its other cases, which no path brings here, get a value that stands in. */
  const opened = (x: Var, sole: Case, at: At, use: (at: At) => Ordered): Ordered => {
    const all = x.type ? [...casesIn(x.type, module.types).values()] : [sole];
    const { ret } = at.owner;
    return {
      c: "match", on: x, arms: all.map((c) => {
        const inside = arrive(x, { c }, at);
        const isSole = c.tag === sole.tag;
        const value = isSole || ret === "Type" || "by" in ret ? undefined : standing(module, ret, at.owner.at);
        return { ctor: ctorIn(module, c), binds: inside.binds, body: value ? { c: "give", value } : use(inside.at) };
      }),
    };
  };

  /** Opens each record that `value` reads a part of and goes on with `use`; or with `closed` at the first that no `match` here can open. */
  const opening = (value: Val, at: At, closed: (x: Var, at: At) => Ordered, use: (at: At) => Ordered): Ordered => {
    const x = unopened(value, at.open);
    const sole = x && soleCase(x);
    if (!x || !sole) return use(at);
    return at.matchable.includes(x) ? opened(x, sole, at, (inside) => opening(value, inside, closed, use)) : closed(x, at);
  };

  const matched = (code: Extract<Code, { c: "match" }>, at: At): Ordered => {
    const x = sameAs(code.on, at.open);
    const found = at.open.get(x);
    if (found && "binds" in found) {
      // Its case is known on this path, so there is nothing to choose.
      const arm = code.arms.find((a) => a.c.ctor === found.c.ctor);
      const open = new Map(at.open);
      if (arm) (arm.binds ?? (arm.as ? [arm.as] : [])).forEach((bind, i) => { const same = found.binds[i]; if (same && same !== bind) open.set(bind, { same }); });
      const next = arm?.body ?? code.rest;
      if (next) return codeIn(next, { ...at, open });
    }
    if (!at.matchable.includes(x)) return lifted(x, code, at);
    const arms = code.arms.map((arm) => {
      const inside = arrive(x, arm, at);
      return { ctor: ctorIn(module, arm.c), binds: inside.binds, body: codeIn(arm.body, inside.at) };
    });
    return { c: "match", on: x, arms, ...(code.rest && { rest: codeIn(code.rest, { ...at, matchable: after(at.matchable, x) }) }) };
  };

  const codeIn = (code: Code, at: At): Ordered => {
    switch (code.c) {
      case "give": return opening(code.value, at, (x, here) => lifted(x, code, here), (here) => ({ c: "give", value: valueIn(code.value, here) }));
      case "match": return matched(code, at);
      case "open": {
        const x = sameAs(code.on, at.open);
        const sole = at.open.has(x) || !at.matchable.includes(x) ? undefined : soleCase(x);
        return sole ? opened(x, sole, at, (inside) => codeIn(code.inner, inside)) : codeIn(code.inner, at);
      }
      case "first": {
        place(code.fun, at);
        return { c: "first", fun: code.fun, inner: codeIn(code.inner, at) };
      }
      case "step": {
        const inFun = (here: At): Ordered => ({ c: "give", value: valueIn(code.to(run(code.each)), here) });
        const value = bodies.get(code.each);
        if (code.isWhole || value?.c !== "give") return inFun(at);
        return opening(value.value, at, (_, here) => inFun(here), (here) => ({ c: "give", value: valueIn(code.to(value.value), here) }));
      }
      case "in": {
        const { rounds } = at.owner;
        // It may be written here, so it opens no more than can be opened here.
        place(code.fun, { ...at, loops: rounds?.body === code.fun ? [...at.loops, at.owner] : at.loops }, bodies.get(code.fun), at.matchable);
        return { c: "in", fun: code.fun, open: at.open };
      }
    }
  };

  place(main, { scope: [], matchable: [], open: new Map(), loops: [], owner: main });
  return placed;
};
