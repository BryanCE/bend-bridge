/**
 * A Bend name for each variable: one no other variable has where it can be read.
 *
 * A loop and the functions its body runs have the same names for the same variables, which is how the proof search tells what one of them passes on.
 *
 * @module
 */
import { bendName, freshName } from "../../bend-names.ts";
import type { Fun, Ordered, Placed, Val, Var } from "./code.ts";
import type { Parts } from "./needs.ts";

/** The functions that take only what they read, so that a name they don't take is free in them. */
const TAKES_WHAT_IT_READS: ReadonlySet<Fun["role"]> = new Set<Fun["role"]>(["some", "every", "filter", "find", "findIndex", "map", "series", "sort", "insert", "is"]);
const LOOPS: ReadonlySet<Fun["role"]> = new Set<Fun["role"]>(["for", "forIndex", "times"]);

/** The name of each variable of `main` and of the functions in it. No name is one of `taken`. */
export const namesIn = (main: Fun, placed: ReadonlyMap<Fun, Placed>, parts: Parts, taken: ReadonlySet<string>): ReadonlyMap<Var, string> => {
  const names = new Map<Var, string>();
  const done = new Set<Fun>();

  /** The variables around `fun` whose names nothing in it may take. */
  const around = (fun: Fun): readonly Var[] => {
    const { scope = [], loops = [] } = placed.get(fun) ?? {};
    const read = parts.needs(fun);
    const nexts = loops.flatMap(({ rounds }) => rounds?.next ?? []);
    const wholes = new Set(scope.flatMap((x) => (x.of && read.has(x) ? [x.of.whole] : [])));
    const later = [...scope, ...fun.front, ...fun.back];
    const isKept = (x: Var): boolean => {
      if (read.has(x)) return true;
      if (LOOPS.has(fun.role)) return x.of !== undefined;
      if (TAKES_WHAT_IT_READS.has(fun.role)) return x.of !== undefined && wholes.has(x.of.whole);
      // A value nothing reads any more gives its name to the next one of the same source variable.
      return x.source === undefined || !later.slice(later.indexOf(x) + 1).some((y) => y.source === x.source);
    };
    return [...scope.filter(isKept), ...nexts];
  };

  const nameFun = (fun: Fun): void => {
    if (done.has(fun)) return;
    done.add(fun);
    const code = placed.get(fun)?.body;
    if (!code) return;
    const used = new Set([...taken, ...around(fun).flatMap((x) => names.get(x) ?? [])]);
    const name = (x: Var): void => {
      const own = names.get(x) ?? freshName(x.hint, used);
      names.set(x, own);
      used.add(own);
    };
    // The names a loop carries are the source's, so they come first.
    [...fun.back, ...fun.front, ...fun.last].forEach(name);
    if (fun.rounds) [fun.rounds.next, fun.rounds.unit].forEach(name);
    if (fun.ret !== "Type" && "by" in fun.ret) nameFun(fun.ret.by);
    walk(code, used);
  };

  /** Names what `c` binds, on a path where the names in `used` are taken. */
  const walk = (c: Ordered, used: ReadonlySet<string>): void => {
    switch (c.c) {
      case "give": return value(c.value);
      case "match": {
        for (const { binds, body } of c.arms) {
          const inArm = new Set(used);
          for (const x of binds) {
            const own = names.get(x) ?? nameOfPart(x, inArm);
            names.set(x, own);
            inArm.add(own);
          }
          walk(body, inArm);
        }
        if (c.rest) walk(c.rest, used);
        return;
      }
      case "first": {
        nameFun(c.fun);
        return walk(c.inner, used);
      }
      case "in": return nameInside(c.fun, used);
    }
  };

  /** What a case holds bare takes the name of the variable that is opened, which nothing can read once it is. */
  const nameOfPart = (x: Var, used: ReadonlySet<string>): string => {
    const whole = x.of && names.get(x.of.whole);
    if (x.of && whole !== undefined) return x.of.field === undefined ? whole : freshName(`${whole}_${x.of.field}`, used);
    return freshName(x.hint, used);
  };

  /** Names what the body or the end of a round binds. It may be written in the loop's own def, so no name there is free. */
  const nameInside = (fun: Fun, used: ReadonlySet<string>): void => {
    if (done.has(fun)) return;
    done.add(fun);
    const code = placed.get(fun)?.body;
    if (code) walk(code, new Set([...used, ...around(fun).flatMap((x) => names.get(x) ?? [])]));
  };

  const value = (v: Val): void => {
    if (v.v === "ctor" || v.v === "def") v.args.forEach((arg) => value(arg));
    if (v.v !== "run") return;
    nameFun(v.fun);
    for (const arg of v.args.values()) value(arg);
  };

  nameFun(main);
  return names;
};

/** What a def on `on` is named after. */
export const nameOn = (on: Var | string, names: ReadonlyMap<Var, string>): string => (typeof on === "string" ? on : (names.get(on) ?? bendName(on.hint)));
