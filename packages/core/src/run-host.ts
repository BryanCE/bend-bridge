/**
 * Host IR run in TypeScript, on the same values the app's own functions take. With it a build can
 * set the developer's function, the IR a frontend read it as and the Bend translation side by side.
 *
 * Each function is compiled once into JavaScript closures, the first time it is run, and those are run
 * from then on. A variable is a place in an array, found when the function is compiled.
 *
 * Calls are JavaScript calls until the JavaScript stack has {@link ROOM} of them, counted by how deep each
 * function's code nests. The next call then ends the run so far, runs on an empty stack, and the run starts
 * again from the last empty stack with that answer: a function has no effects, so it asks for the same calls
 * in the same order. So no input overflows the JavaScript stack, and endless recursion ends as `stuck`.
 *
 * @module
 */
import { openedFn } from "./forms.ts";
import { foldLoop, presentOf, roundVariables, type Cases, type Fold, type HostFn, type LoopStmt, type OverItems, type Sort, type Stmt, type Value, type Where } from "./host-ir.ts";
import { declOf, tagLiteral, type Decl, type K } from "./ir.ts";
import { casesOfType } from "./cases.ts";
import { OPS, type OpName } from "./ops.ts";

/** The result of running a host function: its value, or why it has none. `inexact` is a run where JavaScript rounded a whole number, past 2^53 - 1 on either side of 0, so nothing it gives after that says what the function means. */
export type HostRun = { readonly kind: "value"; readonly value: unknown } | { readonly kind: "stuck"; readonly why: string } | { readonly kind: "inexact"; readonly why: string };

const MAX_DEPTH = 10_000;

/** How deep code may nest on the JavaScript stack, over every call that is open there. A level is a few hundred bytes, and Node's stack is just under a megabyte. */
const ROOM = 1000;

/** Ends a run with no value, from any depth. */
class Stuck extends Error {}

/** Ends a run at the first whole number that JavaScript may have rounded, from any depth. */
class Inexact extends Error {}

/** Ends a run at a call the JavaScript stack has no room for, from any depth. */
class Deeper extends Error {
  constructor(readonly call: Call) {
    super();
  }
}

const stuck = (why: string): never => {
  throw new Stuck(why);
};

/** What a run works with. `depth` is how many calls are open, and `room` how much deeper code may nest here. `answers` are the calls a run that started again asks for first, in order, and `used` is how many it has had. */
type Run = { readonly codeOf: (id: string) => FnCode | undefined; depth: number; room: number; returned: unknown; readonly answers: readonly unknown[]; used: number };

/** The variables of one call, each at the place its name has in the function. */
type Slots = unknown[];

/** A value, compiled. */
type Code = (slots: Slots, run: Run) => unknown;

/** How a statement list ended: it ran past its end, returned `run.returned`, or left a round of the loop it is in. */
type Ending = "end" | "return" | "continue" | "break";

/** Statements, compiled. */
type Block = (slots: Slots, run: Run) => Ending;

/** A function, compiled. `height`: how deep its code nests. `literals` and `calls`: the numbers and strings written in it, and the ids it calls. */
type FnCode = { readonly start: (args: readonly unknown[], run: Run) => unknown; readonly height: number; readonly literals: ReadonlySet<string | number>; readonly calls: ReadonlySet<string> };

/** A call, not yet run. */
type Call = { readonly code: FnCode; readonly args: readonly unknown[]; readonly depth: number };

/** What the place of a variable holds while it has no value. */
const UNBOUND = Symbol("unbound");

/** A variable that can be seen at one point: its place, and its type where the code says it, for a branch to read the tag by. */
type Seen = { readonly slot: number; readonly k: K | undefined };
type Scope = ReadonlyMap<string, Seen>;

const fieldOf = (of: unknown, field: string): unknown => (typeof of === "object" && of !== null ? Reflect.get(of, field) : stuck(`\`${field}\` is read from a value that isn't an object`));

/** Builds a value of declared type `decl` from its fields, as the app spells it. A tuple and an `either` have no field names, so no `make` builds one. */
function builderOf(decl: Decl, tag: string | undefined): (fields: readonly (readonly [string, unknown])[]) => unknown {
  switch (decl.kind) {
    case "union": {
      const literal = tagLiteral(decl, tag);
      return (fields) => Object.fromEntries([[decl.tagKey, literal], ...fields]);
    }
    case "record":
      return (fields) => Object.fromEntries(fields);
    case "tuple":
      return () => stuck(`${decl.name} is a tuple, and it is built by field names`);
    case "either":
      return () => stuck(`${decl.name} is one of several plain values, and it is built by field names`);
    case "enum":
      return () => tag;
  }
}

/** `result`, which `op` gave, where JavaScript computed it exactly. */
const exact = (result: unknown, op: OpName, at: string): unknown => {
  if (Number.isInteger(result) && !Number.isSafeInteger(result)) throw new Inexact(`\`${op}\` gave ${String(result)}, past 2^53 - 1 (${at})`);
  return result;
};

/** `list` as an array; `what` names it when it isn't one. */
const itemsOf = (list: unknown, what: string, at: string): readonly unknown[] => (Array.isArray(list) ? list : stuck(`${what} isn't an array (${at})`));

const notAMap = (at: string): string => `the value read as a map isn't one (${at})`;

/** What `map`, an object or a `Map`, holds by key, as a `Map` of its own. An object has only its own keys: `toString` isn't in `{}`. */
const entriesOf = (map: unknown, at: string): Map<string, unknown> => {
  if (map instanceof Map) return new Map<string, unknown>(map);
  return typeof map === "object" && map !== null ? new Map<string, unknown>(Object.entries(map)) : stuck(notAMap(at));
};

/** What `map`, an object or a `Map`, has at `key`: absent where it has no such key of its own, whatever an object inherits. */
const heldAt = (map: unknown, key: string, at: string): unknown => {
  if (map instanceof Map) {
    const held: ReadonlyMap<unknown, unknown> = map;
    return held.get(key);
  }
  if (typeof map !== "object" || map === null) return stuck(notAMap(at));
  return Object.hasOwn(map, key) ? Reflect.get(map, key) : undefined;
};

/** Whether an optional value is absent. Either spelling is, whatever the type's `style`. */
const isAbsent = (value: unknown): boolean => value === undefined || value === null;

/** Reads the tag a branch or a `cases` picks its arm by, and an `is` tests, off a value of type `k`: whether an optional is there, a union's tag key, the `typeof` of an `either`'s plain value, else (an enum or a bool) the value itself. */
const tagReader = (k: K | undefined, decls: ReadonlyMap<string, Decl>): ((on: unknown) => string) => {
  if (k?.k === "maybe") return (on) => (isAbsent(on) ? "none" : "some");
  const decl = declOf(k, decls);
  if (decl?.kind === "either") return (on) => typeof on;
  return decl?.kind === "union" ? (on) => String(fieldOf(on, decl.tagKey)) : String;
};

/** What each of `arms` has, by tag: that of the first arm listing it. */
const byTag = <T>(arms: readonly (readonly [tags: readonly string[], code: T])[]): ReadonlyMap<string, T> => new Map(arms.toReversed().flatMap(([tags, code]) => tags.map((tag) => [tag, code] as const)));

const noFunction = (id: string): string => `no function \`${id}\``;

/** The answer of function `id` on `args`, run on this stack where it has room. */
const called = (run: Run, id: string, args: readonly unknown[]): unknown => {
  if (run.depth === MAX_DEPTH) return stuck(`more than ${MAX_DEPTH} calls deep, at \`${id}\``);
  const code = run.codeOf(id) ?? stuck(noFunction(id));
  if (code.height > run.room) {
    if (run.used < run.answers.length) return run.answers[run.used++];
    throw new Deeper({ code, args, depth: run.depth + 1 });
  }
  run.depth++;
  run.room -= code.height;
  const answer = code.start(args, run);
  run.depth--;
  run.room += code.height;
  return answer;
};

/** Compiles the code of one function, or of one value outside any. */
function compiler(decls: ReadonlyMap<string, Decl>) {
  const literals = new Set<string | number>();
  const calls = new Set<string>();
  let places = 0;
  let nesting = 0;
  let height = 0;
  const place = (k?: K): Seen => ({ slot: places++, k });

  /** What `compile` gives, one level deeper. */
  const inside = <T>(compile: () => T): T => {
    height = Math.max(height, ++nesting);
    const code = compile();
    nesting--;
    return code;
  };

  const variable = (scope: Scope, name: string, at: Where): Code => {
    const unbound = (): never => stuck(`\`${name}\` isn't bound (${at})`);
    const seen = scope.get(name);
    if (!seen) return unbound;
    const { slot } = seen;
    return (slots) => (slots[slot] === UNBOUND ? unbound() : slots[slot]);
  };

  const all = (values: readonly Value[], scope: Scope): ((slots: Slots, run: Run) => unknown[]) => {
    const codes = values.map((v) => value(v, scope));
    return (slots, run) => {
      const given: unknown[] = [];
      for (const code of codes) given.push(code(slots, run));
      return given;
    };
  };

  /** `list` as an array; `what` names it when it isn't one. */
  const items = (list: Value, scope: Scope, what: string, at: Where): ((slots: Slots, run: Run) => readonly unknown[]) => {
    const code = value(list, scope);
    return (slots, run) => itemsOf(code(slots, run), what, at);
  };

  const whole = (v: Value, scope: Scope): ((slots: Slots, run: Run) => number) => {
    const code = value(v, scope);
    return (slots, run) => Number(code(slots, run));
  };

  /** The value of `v`, whose body is run for the items in turn, each bound to its name, and its position to the name for that. `some`, `every`, `find` and `findIndex` stop at the first item that settles them. */
  const over = (v: Exclude<OverItems, { how: "fold" }>, scope: Scope): Code => {
    const list = items(v.list, scope, "the list", v.at);
    const item = place();
    const index = place();
    const body = value(v.body, new Map([...scope, [v.item, item], ...(v.index === undefined ? [] : [[v.index, index] as const])]));
    const each = (slots: Slots, run: Run) => (x: unknown, i: number): unknown => {
      slots[item.slot] = x;
      slots[index.slot] = i;
      return body(slots, run);
    };
    const holds = (slots: Slots, run: Run): ((x: unknown, i: number) => boolean) => {
      const got = each(slots, run);
      return (x, i) => got(x, i) === true;
    };
    switch (v.how) {
      case "some": return (slots, run) => list(slots, run).some(holds(slots, run));
      case "every": return (slots, run) => list(slots, run).every(holds(slots, run));
      case "filter": return (slots, run) => list(slots, run).filter(holds(slots, run));
      case "find": return (slots, run) => list(slots, run).find(holds(slots, run));
      case "findIndex": return (slots, run) => list(slots, run).findIndex(holds(slots, run));
      case "map": return (slots, run) => list(slots, run).map(each(slots, run));
    }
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

  /** The list of `v` in the order its body gives. Each item, the last one first, is put before the first item there that it goes no later than, so those the body doesn't tell apart keep their order. */
  const sorted = (v: Sort, scope: Scope): Code => {
    const list = items(v.list, scope, "the list", v.at);
    const first = place();
    const second = place();
    const body = value(v.body, new Map([...scope, [v.first, first], [v.second, second]]));
    return (slots, run) => {
      const ordered: unknown[] = [];
      for (const x of list(slots, run).toReversed()) {
        slots[first.slot] = x;
        const at = ordered.findIndex((y) => {
          slots[second.slot] = y;
          return body(slots, run) === true;
        });
        ordered.splice(at < 0 ? ordered.length : at, 0, x);
      }
      return ordered;
    };
  };

  /** The map `v` builds, in the shape its type has in the app. */
  const mapped = (v: Extract<Value, { v: "entries" }>, scope: Scope): Code => {
    const base = v.base && value(v.base, scope);
    const added = v.entries.map((entry) => [value(entry.key, scope), value(entry.value, scope)] as const);
    const asMap = v.k.k === "map" && v.k.style === "map";
    return (slots, run) => {
      const entries = base ? entriesOf(base(slots, run), v.at) : new Map<string, unknown>();
      for (const [key, x] of added) entries.set(String(key(slots, run)), x(slots, run));
      return asMap ? entries : Object.fromEntries(entries);
    };
  };

  const made = (v: Extract<Value, { v: "make" }>, scope: Scope): Code => {
    const decl = declOf(v.type, decls);
    if (!decl) return () => stuck(`no declared type for the value at ${v.at}`);
    const build = builderOf(decl, v.tag);
    const names = [...v.fields.keys()];
    const fields = all([...v.fields.values()], scope);
    return (slots, run) => {
      const given = fields(slots, run);
      return build(names.map((name, i) => [name, given[i]]));
    };
  };

  /** The operation of `v` on its arguments. An `and` or `or` ends at its first part that settles it, as in the host, so a call in a later part doesn't run. JavaScript throws a `RangeError` where it has no answer, as `repeat` does for a count below zero: the run has no value there. */
  const operated = (v: Extract<Value, { v: "op" }>, scope: Scope): Code => {
    const { js } = OPS[v.op];
    const codes = v.args.map((arg) => value(arg, scope));
    const settles = v.op === "bool.and" ? false : v.op === "bool.or" ? true : undefined;
    return (slots, run) => {
      const given: unknown[] = [];
      for (const code of codes) {
        const part = code(slots, run);
        if (settles !== undefined && part === settles) return part;
        given.push(part);
      }
      try {
        return exact(js(...given), v.op, v.at);
      } catch (error) {
        if (error instanceof RangeError) return stuck(`\`${v.op}\` has no answer in JavaScript: ${error.message} (${v.at})`);
        throw error;
      }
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
      case "field": {
        const of = value(v.of, scope);
        return (slots, run) => fieldOf(of(slots, run), v.field);
      }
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
        const args = all(v.args, scope);
        return (slots, run) => called(run, v.fn, args(slots, run));
      }
      case "list":
      case "tuple": return all(v.items, scope);
      case "join": {
        const parts = all(v.parts, scope);
        return (slots, run) => parts(slots, run).flatMap((part) => itemsOf(part, "a list joined to others", v.at));
      }
      case "over": {
        if (v.how === "fold") return folded(v, scope);
        if (v.how !== "count") return over(v, scope);
        const list = items(v.list, scope, "the list", v.at);
        return (slots, run) => list(slots, run).length;
      }
      case "sort": return sorted(v, scope);
      case "series": {
        const count = whole(v.count, scope);
        const index = place();
        const body = value(v.body, v.index === undefined ? scope : new Map(scope).set(v.index, index));
        return (slots, run) => {
          const list: unknown[] = [];
          for (let i = 0, to = count(slots, run); i < to; i++) {
            slots[index.slot] = i;
            list.push(body(slots, run));
          }
          return list;
        };
      }
      case "reverse": {
        const list = items(v.list, scope, "the list", v.at);
        return (slots, run) => list(slots, run).toReversed();
      }
      case "flat": {
        const list = items(v.list, scope, "the list", v.at);
        return (slots, run) => list(slots, run).flatMap((part) => itemsOf(part, "an item of the list of lists", v.at));
      }
      case "at": {
        const list = items(v.list, scope, "the list", v.at);
        const index = whole(v.index, scope);
        return (slots, run) => list(slots, run)[index(slots, run)];
      }
      case "slice": {
        const list = items(v.list, scope, "the list", v.at);
        const from = whole(v.from, scope);
        const to = v.to && whole(v.to, scope);
        return (slots, run) => list(slots, run).slice(from(slots, run), to?.(slots, run));
      }
      case "lookup": {
        const map = value(v.map, scope);
        const key = value(v.key, scope);
        return (slots, run) => heldAt(map(slots, run), String(key(slots, run)), v.at);
      }
      case "listing": {
        const map = value(v.map, scope);
        return (slots, run) => {
          const entries = entriesOf(map(slots, run), v.at);
          return [...(v.of === "keys" ? entries.keys() : entries.values())];
        };
      }
      case "entries": return mapped(v, scope);
      case "none": {
        const absent = v.k.k === "maybe" && v.k.style === "null" ? null : undefined;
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

  /** The code `body` compiles for these parameters. A parameter given no argument has no value. */
  const code = (params: readonly { readonly name: string; readonly k?: K }[], body: (scope: Scope) => Code): FnCode => {
    const own = params.map(({ name, k }) => [name, place(k)] as const);
    const start = body(new Map(own));
    const blank = Array.from({ length: places }, () => UNBOUND);
    return {
      start: (args, run) => {
        const slots: Slots = blank.slice();
        // The parameters have the first places, in order.
        for (let i = 0; i < own.length && i < args.length; i++) slots[i] = args[i];
        return start(slots, run);
      },
      height, literals, calls,
    };
  };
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

/** A host value outside any function, compiled for a {@link HostProgram} to run: one side of a law, or its condition. */
export type HostValue = { readonly code: FnCode };

/** `value`, compiled as a function of the variables `names`, in that order. Give it only values of these variables. */
export const hostValue = (v: Value, names: readonly string[], decls: ReadonlyMap<string, Decl>): HostValue => {
  const { value, code } = compiler(decls);
  return { code: code(names.map((name) => ({ name })), (scope) => value(v, scope)) };
};

/** Run `first` to its value. Each call inside it that has no room starts on an empty stack. */
const drive = (first: Pick<Call, "code" | "args">, codeOf: Run["codeOf"]): HostRun => {
  /** The calls this run waits for, each made by the one before, with the answers it has had. */
  const waiting: { readonly call: Call; readonly answers: unknown[] }[] = [];
  let now: (typeof waiting)[number] = { call: { ...first, depth: 0 }, answers: [] };
  for (;;) {
    const { call: { code, args, depth }, answers } = now;
    try {
      const answer = code.start(args, { codeOf, depth, room: ROOM - code.height, returned: undefined, answers, used: 0 });
      const caller = waiting.pop();
      if (!caller) return { kind: "value", value: answer };
      caller.answers.push(answer);
      now = caller;
    } catch (ended) {
      if (ended instanceof Stuck) return { kind: "stuck", why: ended.message };
      if (ended instanceof Inexact) return { kind: "inexact", why: ended.message };
      if (!(ended instanceof Deeper)) throw ended;
      waiting.push(now);
      now = { call: ended.call, answers: [] };
    }
  }
};

/** Host functions to run as often as needed, each compiled once. */
export type HostProgram = {
  /**
   * Run function `id` on host values, the same values the app's own function takes:
   * a union value is an object with its tag key, a record is an object, a tuple an array, an enum its string, an `either` its plain value, a map an object or a `Map`,
   * an absent optional `undefined` or `null`.
   */
  readonly run: (id: string, args: readonly unknown[]) => HostRun;
  /** Run a value outside any function, with its variables' values in order. */
  readonly evaluate: (value: HostValue, args: readonly unknown[]) => HostRun;
  /** The numbers and strings written in function `id` and in those it calls, at any depth. */
  readonly literals: (id: string) => ReadonlySet<string | number>;
  /** This program with `fn` in place of the function of its id. The others stay compiled. */
  readonly with: (fn: HostFn) => HostProgram;
  /** This program, telling `note` the id of each function a run calls, each time. */
  readonly noting: (note: (id: string) => void) => HostProgram;
};

const programOf = (codeOf: Run["codeOf"], decls: ReadonlyMap<string, Decl>): HostProgram => ({
  run: (id, args) => {
    const code = codeOf(id);
    return code ? drive({ code, args }, codeOf) : { kind: "stuck", why: noFunction(id) };
  },
  evaluate: ({ code }, args) => drive({ code, args }, codeOf),
  literals: (id) => {
    const reached = new Set([id]);
    const written = new Set<string | number>();
    // A set gives what is added while it is read.
    for (const callee of reached) {
      const code = codeOf(callee);
      for (const literal of code?.literals ?? []) written.add(literal);
      for (const next of code?.calls ?? []) reached.add(next);
    }
    return written;
  },
  with: (fn) => {
    let own: FnCode | undefined;
    return programOf((id) => (id === fn.id ? (own ??= functionCode(fn, decls)) : codeOf(id)), decls);
  },
  noting: (note) => programOf((id) => {
    note(id);
    return codeOf(id);
  }, decls),
});

/** `fns`, each by its id, as a program. A function is compiled the first time it is called. */
export const hostProgram = (fns: ReadonlyMap<string, HostFn>, decls: ReadonlyMap<string, Decl>): HostProgram => {
  const ready = new Map<string, FnCode>();
  return programOf((id) => {
    const fn = fns.get(id);
    const code = ready.get(id) ?? (fn && functionCode(fn, decls));
    if (code) ready.set(id, code);
    return code;
  }, decls);
};

/** Run host function `id` once: {@link HostProgram}'s `run`. */
export const runHost = (fns: ReadonlyMap<string, HostFn>, decls: ReadonlyMap<string, Decl>, id: string, args: readonly unknown[]): HostRun => hostProgram(fns, decls).run(id, args);
