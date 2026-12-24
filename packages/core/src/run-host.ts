/**
 * Host IR run in TypeScript, on the same values the app's own functions take. With it a build can
 * set the developer's function, the IR a frontend read it as and the Bend translation side by side.
 *
 * Each function is compiled once into JavaScript closures, the first time it is run, and those are run
 * from then on ({@link programOf}). A variable is a place in an array, found when the function is compiled.
 *
 * @module
 */
import { openedFn } from "./forms.ts";
import { foldLoop, presentOf, roundVariables, type Cases, type Fold, type HostFn, type LoopStmt, type OverItems, type Sort, type Stmt, type Value, type Where } from "./host-ir.ts";
import { declOf, type Decl, type K } from "./ir.ts";
import { casesOfType } from "./cases.ts";
import { building, called, type Code, compiledOnce, type FnCode, type HostProgram, type HostRun, type HostValue, programOf, type Run, type Slots, stuck, UNBOUND } from "./run/calls.ts";
import { allCode, countCode, entriesCode, fieldCode, flatCode, itemCode, itemsCode, joinCode, listingCode, lookupCode, makeCode, opCode, overCode, reverseCode, seriesCode, sliceCode, sortCode, variableCode, wholeCode } from "./run/codes.ts";
import { absentOf, applying, isAbsent, tagReader } from "./run/values.ts";

/** How a statement list ended: it ran past its end, returned `run.returned`, or left a round of the loop it is in. */
type Ending = "end" | "return" | "continue" | "break";

/** Statements, compiled. */
type Block = (slots: Slots, run: Run) => Ending;

/** A variable that can be seen at one point: its place, and its type where the code says it, for a branch to read the tag by. */
type Seen = { readonly slot: number; readonly k: K | undefined };
type Scope = ReadonlyMap<string, Seen>;

/** What each of `arms` has, by tag: that of the first arm listing it. */
const byTag = <T>(arms: readonly (readonly [tags: readonly string[], code: T])[]): ReadonlyMap<string, T> => new Map(arms.toReversed().flatMap(([tags, code]) => tags.map((tag) => [tag, code] as const)));

/** Compiles the code of one function, or of one value outside any. */
function compiler(decls: ReadonlyMap<string, Decl>) {
  const build = building();
  const { literals, calls, inside } = build;
  const place = (k?: K): Seen => ({ slot: build.place(), k });

  const variable = (scope: Scope, name: string, at: Where): Code => variableCode(scope.get(name)?.slot, name, at);

  const each = (values: readonly Value[], scope: Scope): readonly Code[] => values.map((v) => value(v, scope));

  const items = (list: Value, scope: Scope, what: string, at: Where): Code<readonly unknown[]> => itemsCode(value(list, scope), what, at);

  const whole = (v: Value, scope: Scope): Code<number> => wholeCode(value(v, scope));

  /** The value of `v`, whose body is run for the items in turn, each bound to its name, and its position to the name for that. */
  const over = (v: Exclude<OverItems, { how: "fold" }>, scope: Scope): Code => {
    const list = items(v.list, scope, "the list", v.at);
    const item = place();
    const index = place();
    const body = value(v.body, new Map([...scope, [v.item, item], ...(v.index === undefined ? [] : [[v.index, index] as const])]));
    return overCode(v.how, list, item.slot, index.slot, body);
  };

  /** What the loop of `v` leaves in the local it builds up. */
  const folded = (v: Fold, scope: Scope): Code => {
    const first = value(v.init, scope);
    const acc = place(v.to);
    const rounds = loop(foldLoop(v), new Map(scope).set(v.acc, acc));
    return (slots, run) => {
      slots[acc.slot] = first(slots, run);
      rounds(slots, run);
      return slots[acc.slot];
    };
  };

  const sorted = (v: Sort, scope: Scope): Code => {
    const list = items(v.list, scope, "the list", v.at);
    const first = place();
    const second = place();
    return sortCode(list, first.slot, second.slot, value(v.body, new Map([...scope, [v.first, first], [v.second, second]])));
  };

  const made = (v: Extract<Value, { v: "make" }>, scope: Scope): Code => {
    const decl = declOf(v.type, decls);
    return decl ? makeCode(decl, v.tag, new Map([...v.fields].map(([name, x]) => [name, value(x, scope)]))) : () => stuck(`no declared type for the value at ${v.at}`);
  };

  /** The operation of `v` on its arguments. An `and` or `or` ends at its first part that settles it, as in the host, so a call in a later part doesn't run. */
  const operated = (v: Extract<Value, { v: "op" }>, scope: Scope): Code => {
    const codes = each(v.args, scope);
    if (v.op !== "bool.and" && v.op !== "bool.or") return opCode(v.op, codes, v.at);
    const settles = v.op === "bool.or";
    const apply = applying(v.op, v.at);
    return (slots, run) => {
      const given: unknown[] = [];
      for (const code of codes) {
        const part = code(slots, run);
        if (part === settles) return part;
        given.push(part);
      }
      return apply(given);
    };
  };

  /** The side of `v` for the case its value is. A value held with nothing around it goes by two names, and is the same value in both. */
  const cases = (v: Cases, scope: Scope): Code => {
    const on = value(v.on, scope);
    const tagOf = tagReader(v.type, decls);
    const named = place(v.type);
    const inner = new Map([...scope, [v.name, named], [presentOf(v.name), named]]);
    const arms = byTag(v.arms.map((arm) => [arm.tags, value(arm.value, inner)]));
    const otherwise = value(v.otherwise, inner);
    return (slots, run) => {
      const x = on(slots, run);
      const side = arms.get(tagOf(x)) ?? otherwise;
      slots[named.slot] = x;
      return side(slots, run);
    };
  };

  const valueCode = (v: Value, scope: Scope): Code => {
    switch (v.v) {
      case "var": return variable(scope, v.name, v.at);
      case "field": return fieldCode(value(v.of, scope), v.field);
      case "item": {
        const of = items(v.of, scope, "the tuple", v.at);
        return (slots, run) => of(slots, run)[v.index];
      }
      case "pick": {
        const [cond, yes, no] = [value(v.cond, scope), value(v.yes, scope), value(v.no, scope)];
        return (slots, run) => (cond(slots, run) === true ? yes(slots, run) : no(slots, run));
      }
      case "is": {
        const of = value(v.of, scope);
        const tagOf = tagReader(v.type, decls);
        return (slots, run) => v.tags.includes(tagOf(of(slots, run)));
      }
      case "make": return made(v, scope);
      case "call": {
        calls.add(v.fn);
        const args = allCode(each(v.args, scope));
        return (slots, run) => called(run, v.fn, args(slots, run));
      }
      case "list":
      case "tuple": return allCode(each(v.items, scope));
      case "join": return joinCode(each(v.parts, scope), v.at);
      case "over": {
        if (v.how === "fold") return folded(v, scope);
        return v.how === "count" ? countCode(items(v.list, scope, "the list", v.at)) : over(v, scope);
      }
      case "sort": return sorted(v, scope);
      case "series": {
        const count = whole(v.count, scope);
        const index = place();
        return seriesCode(count, index.slot, value(v.body, v.index === undefined ? scope : new Map(scope).set(v.index, index)));
      }
      case "reverse": return reverseCode(items(v.list, scope, "the list", v.at));
      case "flat": return flatCode(items(v.list, scope, "the list", v.at), v.at);
      case "at": return itemCode(items(v.list, scope, "the list", v.at), whole(v.index, scope));
      case "slice": return sliceCode(items(v.list, scope, "the list", v.at), whole(v.from, scope), v.to && whole(v.to, scope));
      case "lookup": return lookupCode(value(v.map, scope), value(v.key, scope), v.at);
      case "listing": return listingCode(v.of, value(v.map, scope), v.at);
      case "entries": return entriesCode(v.k, v.base && value(v.base, scope), v.entries.map((entry) => [value(entry.key, scope), value(entry.value, scope)] as const), v.at);
      case "none": {
        const absent = absentOf(v.k);
        return () => absent;
      }
      case "wrap":
      case "some": return value(v.value, scope);
      case "when": {
        const of = value(v.of, scope);
        const named = place();
        const some = value(v.some, new Map(scope).set(v.name, named));
        const none = value(v.none, scope);
        return (slots, run) => {
          const x = of(slots, run);
          if (isAbsent(x)) return none(slots, run);
          slots[named.slot] = x;
          return some(slots, run);
        };
      }
      case "bind": {
        const given = value(v.value, scope);
        const named = place(v.k);
        const body = value(v.body, new Map(scope).set(v.name, named));
        return (slots, run) => {
          slots[named.slot] = given(slots, run);
          return body(slots, run);
        };
      }
      case "cases": return cases(v, scope);
      case "op": return operated(v, scope);
      case "lit":
        if (typeof v.value !== "boolean") literals.add(v.value);
        return () => v.value;
    }
  };
  const value = (v: Value, scope: Scope): Code => inside(() => valueCode(v, scope));

  /** A loop: its body once per round, in order, until one returns or breaks. Only its rounds see the variables it binds. */
  const loop = (s: LoopStmt, scope: Scope): Block => {
    const [round, position] = roundVariables(s);
    const [first, second] = [place(round.k), place(position?.k)];
    const body = list(s.body, new Map([...scope, [round.name, first], ...(position ? [[position.name, second] as const] : [])]));
    /** Whether the loop goes on after a round that ended so. */
    const goesOn = (ending: Ending): boolean => ending === "end" || ending === "continue";
    if (s.s === "count") {
      const from = value(s.from, scope);
      const to = whole(s.to, scope);
      return (slots, run) => {
        const start = from(slots, run);
        const end = to(slots, run);
        for (let i = Number(start); i < end; i++) {
          slots[first.slot] = i;
          const ending = body(slots, run);
          if (!goesOn(ending)) return ending === "return" ? ending : "end";
        }
        return "end";
      };
    }
    const xs = items(s.list, scope, "the loop's list", s.at);
    return (slots, run) => {
      for (const [i, x] of xs(slots, run).entries()) {
        slots[first.slot] = x;
        slots[second.slot] = i;
        const ending = body(slots, run);
        if (!goesOn(ending)) return ending === "return" ? ending : "end";
      }
      return "end";
    };
  };

  /** What `s`, which binds nothing, does. */
  const statement = (s: Exclude<Stmt, { s: "let" | "set" | "branch" }>, scope: Scope): Block => {
    switch (s.s) {
      case "return": {
        const code = value(s.value, scope);
        return (slots, run) => {
          run.returned = code(slots, run);
          return "return";
        };
      }
      case "continue":
      case "break": return () => s.s;
      case "each":
      case "count": return loop(s, scope);
      case "if": {
        const [cond, yes, no] = [value(s.cond, scope), list(s.yes, scope), list(s.no, scope)];
        return (slots, run) => (cond(slots, run) === true ? yes : no)(slots, run);
      }
    }
  };

  /**
   * Statements in order, until one ends the list. A `let` is seen only by the statements after it in its own list, and a `set` outlives the list.
   * What a branch finds inside its variable is seen from there on too, though only the cases that hold something give it: so that has no value yet each time the list starts.
   */
  const listCode = (stmts: readonly Stmt[], outer: Scope): Block => {
    const scope = new Map(outer);
    const unset: number[] = [];
    /** The place of `name`: the one it has where it can be seen already. */
    const bound = (name: string, k?: K): number => {
      const seen = scope.get(name) ?? place(k);
      scope.set(name, seen);
      return seen.slot;
    };
    const steps = stmts.map((s): Block => {
      if (s.s === "let" || s.s === "set") {
        const code = value(s.value, scope);
        const slot = bound(s.name, s.s === "let" ? s.k : undefined);
        return (slots, run) => {
          slots[slot] = code(slots, run);
          return "end";
        };
      }
      if (s.s !== "branch") return statement(s, scope);
      const on = variable(scope, s.on, s.at);
      const k = scope.get(s.on)?.k;
      const tagOf = tagReader(k, decls);
      const holding = casesOfType(k, decls).filter((c) => c.holds);
      const inner = presentOf(s.on);
      const isNew = !scope.has(inner);
      // The cases of an `either` hold different types, and each of those is its own tag, so any of them says how to read it.
      const held = holding.length ? bound(inner, holding[0]?.holds) : undefined;
      if (held !== undefined && isNew) unset.push(held);
      const holds = new Set(holding.map((c) => c.tag));
      const arms = byTag(s.arms.map((arm) => [arm.tags, list(arm.body, scope)]));
      const otherwise = list(s.otherwise, scope);
      return (slots, run) => {
        const x = on(slots, run);
        const tag = tagOf(x);
        if (held !== undefined && holds.has(tag)) slots[held] = x;
        return (arms.get(tag) ?? otherwise)(slots, run);
      };
    });
    return (slots, run) => {
      for (const slot of unset) slots[slot] = UNBOUND;
      for (const step of steps) {
        const ending = step(slots, run);
        if (ending !== "end") return ending;
      }
      return "end";
    };
  };
  const list = (stmts: readonly Stmt[], outer: Scope): Block => inside(() => listCode(stmts, outer));

  /** The code `body` compiles for these parameters. */
  const code = (params: readonly { readonly name: string; readonly k?: K }[], body: (scope: Scope) => Code): FnCode => build.finish(params.length, body(new Map(params.map(({ name, k }) => [name, place(k)] as const))));
  return { value, list, code };
}

const functionCode = (source: HostFn, decls: ReadonlyMap<string, Decl>): FnCode => {
  const fn = openedFn(source, decls);
  const { list, code } = compiler(decls);
  return code(fn.params, (scope) => {
    const body = list(fn.body, scope);
    return (slots, run) => {
      const ending = body(slots, run);
      if (ending === "return") return run.returned;
      return stuck(ending === "end" ? `${fn.name} reaches its end without returning (${fn.at})` : `${fn.name} has a \`${ending}\` outside a loop (${fn.at})`);
    };
  });
};

/** `value`, compiled as a function of the variables `names`, in that order. Give it only values of these variables. */
export const hostValue = (v: Value, names: readonly string[], decls: ReadonlyMap<string, Decl>): HostValue => {
  const { value, code } = compiler(decls);
  return { code: code(names.map((name) => ({ name })), (scope) => value(v, scope)) };
};

/** `fns`, each by its id, as a program. A function is compiled the first time it is called. */
export const hostProgram = (fns: ReadonlyMap<string, HostFn>, decls: ReadonlyMap<string, Decl>): HostProgram => {
  const compile = (fn: HostFn): FnCode => functionCode(fn, decls);
  return programOf(compiledOnce(fns, compile), compile);
};

/** Run host function `id` once: {@link HostProgram}'s `run`. */
export const runHost = (fns: ReadonlyMap<string, HostFn>, decls: ReadonlyMap<string, Decl>, id: string, args: readonly unknown[]): HostRun => hostProgram(fns, decls).run(id, args);
