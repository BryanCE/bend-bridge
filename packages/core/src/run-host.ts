/**
 * Host IR run in TypeScript, on the same values the app's own functions take. With it a build can
 * set the developer's function, the IR a frontend read it as and the Bend translation side by side.
 *
 * Calls are kept on a list of their own, not on the JS stack, so endless recursion ends as `stuck`.
 *
 * @module
 */
import { armOf, foldLoop, opened, presentOf, roundVariables, valueFor, type Fold, type HostFn, type LoopStmt, type Sort, type Stmt, type Value } from "./host-ir.ts";
import { tagLiteral, type Decl, type K } from "./ir.ts";
import { casesOfType } from "./lower-host.ts";
import { OPS, type OpName } from "./ops.ts";

/** The result of running a host function: its value, or why it has none. `inexact` is a run where JavaScript rounded a whole number, past 2^53 - 1 on either side of 0, so nothing it gives after that says what the function means. */
export type HostRun = { readonly kind: "value"; readonly value: unknown } | { readonly kind: "stuck"; readonly why: string } | { readonly kind: "inexact"; readonly why: string };

const MAX_DEPTH = 10_000;

/** Ends a run with no value, from any depth. */
class Stuck extends Error {}

/** Ends a run at the first whole number that JavaScript may have rounded, from any depth. */
class Inexact extends Error {}

const stuck = (why: string): never => {
  throw new Stuck(why);
};

/** A call a running body asks for; it is resumed with the callee's value. */
type Call = { readonly fn: string; readonly args: readonly unknown[] };
type Running<T> = Generator<Call, T, unknown>;

/** `ready` has each function run so far, in the form {@link opened} gives. */
type Program = { readonly fns: ReadonlyMap<string, HostFn>; readonly decls: ReadonlyMap<string, Decl>; readonly ready: Map<string, HostFn> };

/** The variables of one call: their values, and their types for a branch to read the tag by. */
type Frame = { readonly vars: Map<string, unknown>; readonly kinds: Map<string, K> };

/** How a statement list ended: it returned, or left a round of the loop it is in; undefined when it ran past its end. */
type Flow = { readonly returned: unknown } | "continue" | "break" | undefined;

const read = (vars: ReadonlyMap<string, unknown>, name: string, at: string): unknown => (vars.has(name) ? vars.get(name) : stuck(`\`${name}\` isn't bound (${at})`));

const fieldOf = (of: unknown, field: string): unknown => (typeof of === "object" && of !== null ? Reflect.get(of, field) : stuck(`\`${field}\` is read from a value that isn't an object`));

/** A value of declared type `decl`, as the app spells it. A tuple and an `either` have no field names, so no `make` builds one. */
function build(decl: Decl, tag: string | undefined, fields: ReadonlyMap<string, unknown>): unknown {
  switch (decl.kind) {
    case "union":
      return { [decl.tagKey]: tagLiteral(decl, tag), ...Object.fromEntries(fields) };
    case "record":
      return Object.fromEntries(fields);
    case "tuple":
      return stuck(`${decl.name} is a tuple, and it is built by field names`);
    case "either":
      return stuck(`${decl.name} is one of several plain values, and it is built by field names`);
    case "enum":
      return tag;
  }
}

/** `result`, which `op` gave, where JavaScript computed it exactly. */
const exact = (result: unknown, op: OpName, at: string): unknown => {
  if (Number.isInteger(result) && !Number.isSafeInteger(result)) throw new Inexact(`\`${op}\` gave ${String(result)}, past 2^53 - 1 (${at})`);
  return result;
};

/** What operation `op` gives for `args`. JavaScript throws a `RangeError` where it has no answer for them, as `repeat` does for a count below zero: the run has no value there. */
const operated = (op: OpName, args: readonly unknown[], at: string): unknown => {
  try {
    return exact(OPS[op].js(...args), op, at);
  } catch (error) {
    if (error instanceof RangeError) return stuck(`\`${op}\` has no answer in JavaScript: ${error.message} (${at})`);
    throw error;
  }
};

/** `list` as an array; `what` names it when it isn't one. */
const itemsOf = (list: unknown, what: string, at: string): readonly unknown[] => (Array.isArray(list) ? list : stuck(`${what} isn't an array (${at})`));

/** What `map`, an object or a `Map`, holds by key, as a `Map` of its own. An object has only its own keys: `toString` isn't in `{}`. */
const entriesOf = (map: unknown, at: string): Map<string, unknown> => {
  if (map instanceof Map) return new Map<string, unknown>(map);
  return typeof map === "object" && map !== null ? new Map<string, unknown>(Object.entries(map)) : stuck(`the value read as a map isn't one (${at})`);
};

/** Whether an optional value is absent. Either spelling is, whatever the type's `style`. */
const isAbsent = (value: unknown): boolean => value === undefined || value === null;

/** The tag a branch or a `cases` picks its arm by, and an `is` tests: whether an optional is there, a union's tag key, the `typeof` of an `either`'s plain value, else (an enum or a bool) the value itself. */
const tagOf = (on: unknown, k: K | undefined, decls: ReadonlyMap<string, Decl>): string => {
  if (k?.k === "maybe") return isAbsent(on) ? "none" : "some";
  const decl = k?.k === "ref" ? decls.get(k.name) : undefined;
  if (decl?.kind === "either") return typeof on;
  return String(decl?.kind === "union" ? fieldOf(on, decl.tagKey) : on);
};

function* evaluateAll(values: readonly Value[], vars: ReadonlyMap<string, unknown>, decls: ReadonlyMap<string, Decl>): Running<readonly unknown[]> {
  const out: unknown[] = [];
  for (const value of values) out.push(yield* evaluate(value, vars, decls));
  return out;
}

/** What the loop of `value` leaves in the local it builds up. */
function* folded(value: Fold, vars: ReadonlyMap<string, unknown>, decls: ReadonlyMap<string, Decl>): Running<unknown> {
  const frame: Frame = { vars: new Map(vars).set(value.acc, yield* evaluate(value.init, vars, decls)), kinds: new Map([[value.acc, value.to]]) };
  yield* loop(foldLoop(value), frame, decls);
  return frame.vars.get(value.acc);
}

/** The map `value` builds, in the shape its type has in the app. */
function* mapped(value: Extract<Value, { v: "entries" }>, vars: ReadonlyMap<string, unknown>, decls: ReadonlyMap<string, Decl>): Running<unknown> {
  const entries = value.base ? entriesOf(yield* evaluate(value.base, vars, decls), value.at) : new Map<string, unknown>();
  for (const entry of value.entries) entries.set(String(yield* evaluate(entry.key, vars, decls)), yield* evaluate(entry.value, vars, decls));
  return value.k.k === "map" && value.k.style === "map" ? entries : Object.fromEntries(entries);
}

/** What `value` computes from its items, each bound to its name in turn, and its position to the name for that. `some`, `every`, `find` and `findIndex` stop at the first item that settles them. */
function* over(value: Extract<Value, { v: "over" }>, vars: ReadonlyMap<string, unknown>, decls: ReadonlyMap<string, Decl>): Running<unknown> {
  if (value.how === "fold") return yield* folded(value, vars, decls);
  const items = itemsOf(yield* evaluate(value.list, vars, decls), "the list", value.at);
  if (value.how === "count") return items.length;
  const inner = new Map(vars);
  const made: unknown[] = [];
  for (const [place, item] of items.entries()) {
    inner.set(value.item, item);
    if (value.index !== undefined) inner.set(value.index, place);
    const got = yield* evaluate(value.body, inner, decls);
    switch (value.how) {
      case "some":
        if (got === true) return true;
        break;
      case "every":
        if (got !== true) return false;
        break;
      case "filter":
        if (got === true) made.push(item);
        break;
      case "find":
        if (got === true) return item;
        break;
      case "findIndex":
        if (got === true) return place;
        break;
      case "map":
        made.push(got);
        break;
    }
  }
  switch (value.how) {
    case "some": return false;
    case "every": return true;
    case "find": return undefined;
    case "findIndex": return -1;
    case "filter":
    case "map": return made;
  }
}

/** The list of `value` in the order its body gives. Each item, the last one first, is put before the first item there that it goes no later than, so those the body doesn't tell apart keep their order. */
function* sorted(value: Sort, vars: ReadonlyMap<string, unknown>, decls: ReadonlyMap<string, Decl>): Running<readonly unknown[]> {
  const items = itemsOf(yield* evaluate(value.list, vars, decls), "the list", value.at);
  const inner = new Map(vars);
  const ordered: unknown[] = [];
  for (const item of items.toReversed()) {
    inner.set(value.first, item);
    let place = 0;
    for (; place < ordered.length; place++) {
      inner.set(value.second, ordered[place]);
      if ((yield* evaluate(value.body, inner, decls)) === true) break;
    }
    ordered.splice(place, 0, item);
  }
  return ordered;
}

/** What `value`, an `and` or an `or`, is: its first part that is `settles`, which ends it there as in the host, so a call in a later part doesn't run. */
function* connected(value: Extract<Value, { v: "op" }>, settles: boolean, vars: ReadonlyMap<string, unknown>, decls: ReadonlyMap<string, Decl>): Running<unknown> {
  const parts: unknown[] = [];
  for (const arg of value.args) {
    const part = yield* evaluate(arg, vars, decls);
    if (part === settles) return part;
    parts.push(part);
  }
  return operated(value.op, parts, value.at);
}

function* evaluate(value: Value, vars: ReadonlyMap<string, unknown>, decls: ReadonlyMap<string, Decl>): Running<unknown> {
  switch (value.v) {
    case "var":
      return read(vars, value.name, value.at);
    case "field":
      return fieldOf(yield* evaluate(value.of, vars, decls), value.field);
    case "pick":
      return yield* evaluate((yield* evaluate(value.cond, vars, decls)) === true ? value.yes : value.no, vars, decls);
    case "is":
      return value.tags.includes(tagOf(yield* evaluate(value.of, vars, decls), value.type, decls));
    case "make": {
      const decl = (value.type.k === "ref" ? decls.get(value.type.name) : undefined) ?? stuck(`no declared type for the value at ${value.at}`);
      const fields = new Map<string, unknown>();
      for (const [name, field] of value.fields) fields.set(name, yield* evaluate(field, vars, decls));
      return build(decl, value.tag, fields);
    }
    case "call":
      return yield { fn: value.fn, args: yield* evaluateAll(value.args, vars, decls) };
    case "item":
      return itemsOf(yield* evaluate(value.of, vars, decls), "the tuple", value.at)[value.index];
    case "list":
    case "tuple":
      return yield* evaluateAll(value.items, vars, decls);
    case "join":
      return (yield* evaluateAll(value.parts, vars, decls)).flatMap((part) => itemsOf(part, "a list joined to others", value.at));
    case "over":
      return yield* over(value, vars, decls);
    case "sort":
      return yield* sorted(value, vars, decls);
    case "series": {
      const inner = new Map(vars);
      const made: unknown[] = [];
      for (const [place] of upTo(0, Number(yield* evaluate(value.count, vars, decls)))) {
        if (value.index !== undefined) inner.set(value.index, place);
        made.push(yield* evaluate(value.body, inner, decls));
      }
      return made;
    }
    case "reverse":
      return itemsOf(yield* evaluate(value.list, vars, decls), "the list", value.at).toReversed();
    case "flat":
      return itemsOf(yield* evaluate(value.list, vars, decls), "the list", value.at).flatMap((part) => itemsOf(part, "an item of the list of lists", value.at));
    case "at": {
      const items = itemsOf(yield* evaluate(value.list, vars, decls), "the list", value.at);
      return items[Number(yield* evaluate(value.index, vars, decls))];
    }
    case "slice": {
      const items = itemsOf(yield* evaluate(value.list, vars, decls), "the list", value.at);
      const from = Number(yield* evaluate(value.from, vars, decls));
      return items.slice(from, value.to && Number(yield* evaluate(value.to, vars, decls)));
    }
    case "lookup": {
      const map = entriesOf(yield* evaluate(value.map, vars, decls), value.at);
      return map.get(String(yield* evaluate(value.key, vars, decls)));
    }
    case "listing": {
      const map = entriesOf(yield* evaluate(value.map, vars, decls), value.at);
      return [...(value.of === "keys" ? map.keys() : map.values())];
    }
    case "entries":
      return yield* mapped(value, vars, decls);
    case "none":
      return value.k.k === "maybe" && value.k.style === "null" ? null : undefined;
    case "wrap":
    case "some":
      return yield* evaluate(value.value, vars, decls);
    case "when": {
      const of = yield* evaluate(value.of, vars, decls);
      return isAbsent(of) ? yield* evaluate(value.none, vars, decls) : yield* evaluate(value.some, new Map(vars).set(value.name, of), decls);
    }
    case "bind":
      return yield* evaluate(value.body, new Map(vars).set(value.name, yield* evaluate(value.value, vars, decls)), decls);
    case "cases": {
      const on = yield* evaluate(value.on, vars, decls);
      // A value held with nothing around it goes by two names, and is the same value in both.
      return yield* evaluate(valueFor(value, tagOf(on, value.type, decls)), new Map(vars).set(value.name, on).set(presentOf(value.name), on), decls);
    }
    case "lit":
      return value.value;
    case "op":
      if (value.op === "bool.and" || value.op === "bool.or") return yield* connected(value, value.op === "bool.or", vars, decls);
      return operated(value.op, yield* evaluateAll(value.args, vars, decls), value.at);
  }
}

/** Each whole number from `from` up to but not including `to`. */
function* upTo(from: number, to: number): Generator<readonly [number], void> {
  for (let i = from; i < to; i++) yield [i];
}

/** Each of `items`, with its position. */
function* placed(items: readonly unknown[]): Generator<readonly [unknown, number], void> {
  for (const [place, item] of items.entries()) yield [item, place];
}

/** What loop `s` gives the variables it binds ({@link roundVariables}), in their order, for each round. An item's position comes after it, also where it has no name. */
function* roundsOf(s: LoopStmt, vars: ReadonlyMap<string, unknown>, decls: ReadonlyMap<string, Decl>): Running<Iterable<readonly unknown[]>> {
  if (s.s === "each") return placed(itemsOf(yield* evaluate(s.list, vars, decls), "the loop's list", s.at));
  const from = yield* evaluate(s.from, vars, decls);
  return upTo(Number(from), Number(yield* evaluate(s.to, vars, decls)));
}

/** Run a loop: its body once per round, in order, until one returns or breaks. */
function* loop(s: LoopStmt, frame: Frame, decls: ReadonlyMap<string, Decl>): Running<Flow> {
  const own = roundVariables(s);
  for (const values of yield* roundsOf(s, frame.vars, decls)) {
    for (const [i, { name, k }] of own.entries()) {
      frame.vars.set(name, values[i]);
      frame.kinds.set(name, k);
    }
    const flow = yield* block(s.body, frame, decls);
    if (flow === "break") break;
    if (typeof flow === "object") return flow;
  }
  for (const { name } of own) frame.vars.delete(name);
  return undefined;
}

function* block(stmts: readonly Stmt[], outer: Frame, decls: ReadonlyMap<string, Decl>): Running<Flow> {
  // A `let` is seen only by the statements after it in its own list.
  const frame: Frame = { vars: new Map(outer.vars), kinds: new Map(outer.kinds) };
  let flow: Flow;
  for (const s of stmts) {
    switch (s.s) {
      case "return":
        return { returned: yield* evaluate(s.value, frame.vars, decls) };
      case "continue":
      case "break":
        flow = s.s;
        break;
      case "let":
        frame.vars.set(s.name, yield* evaluate(s.value, frame.vars, decls));
        frame.kinds.set(s.name, s.k);
        break;
      case "set":
        frame.vars.set(s.name, yield* evaluate(s.value, frame.vars, decls));
        break;
      case "each":
      case "count":
        flow = yield* loop(s, frame, decls);
        break;
      case "branch": {
        const on = read(frame.vars, s.on, s.at);
        const k = frame.kinds.get(s.on);
        const tag = tagOf(on, k, decls);
        const holds = casesOfType(k, decls).find((c) => c.tag === tag)?.holds;
        if (holds) {
          frame.vars.set(presentOf(s.on), on);
          frame.kinds.set(presentOf(s.on), holds);
        }
        flow = yield* block(armOf(s, tag), frame, decls);
        break;
      }
      case "if":
        flow = yield* block((yield* evaluate(s.cond, frame.vars, decls)) === true ? s.yes : s.no, frame, decls);
        break;
    }
    if (flow) break;
  }
  // A `set` outlives this list, however it ended; a `let` does not.
  for (const name of outer.vars.keys()) outer.vars.set(name, frame.vars.get(name));
  return flow;
}

/** Function `id`, ready to run. */
const readied = ({ fns, decls, ready }: Program, id: string): HostFn => {
  const fn = ready.get(id) ?? opened(fns.get(id) ?? stuck(`no function \`${id}\``), (k) => casesOfType(k, decls));
  ready.set(id, fn);
  return fn;
};

function* invoke(program: Program, id: string, args: readonly unknown[]): Running<unknown> {
  const fn = readied(program, id);
  // A parameter given no argument stays unbound.
  const given = fn.params.slice(0, args.length);
  const frame: Frame = { vars: new Map(given.map((p, i) => [p.name, args[i]])), kinds: new Map(given.map((p) => [p.name, p.k])) };
  const flow = yield* block(fn.body, frame, program.decls);
  if (typeof flow === "object") return flow.returned;
  return stuck(flow ? `${fn.name} has a \`${flow}\` outside a loop (${fn.at})` : `${fn.name} reaches its end without returning (${fn.at})`);
}

/** Run `first` to its value, running each call it and its callees ask for. */
function drive(program: Program, first: Running<unknown>): HostRun {
  const callers: Running<unknown>[] = [];
  let running = first;
  let returned: unknown;
  try {
    for (;;) {
      const next = running.next(returned);
      if (!next.done) {
        if (callers.length === MAX_DEPTH) return { kind: "stuck", why: `more than ${MAX_DEPTH} calls deep, at \`${next.value.fn}\`` };
        callers.push(running);
        running = invoke(program, next.value.fn, next.value.args);
        continue;
      }
      const caller = callers.pop();
      if (!caller) return { kind: "value", value: next.value };
      running = caller;
      returned = next.value;
    }
  } catch (error) {
    if (error instanceof Stuck) return { kind: "stuck", why: error.message };
    if (error instanceof Inexact) return { kind: "inexact", why: error.message };
    throw error;
  }
}

/**
 * Run host function `id` on host values, the same values the app's own function takes:
 * a union value is an object with its tag key, a record is an object, a tuple an array, an enum its string, an `either` its plain value, a map an object or a `Map`,
 * an absent optional `undefined` or `null`.
 */
export function runHost(fns: ReadonlyMap<string, HostFn>, decls: ReadonlyMap<string, Decl>, id: string, args: readonly unknown[]): HostRun {
  const program: Program = { fns, decls, ready: new Map() };
  return drive(program, invoke(program, id, args));
}

/** A host value expression, evaluated with `vars` in scope. Laws are checked with it. */
export function evalHost(fns: ReadonlyMap<string, HostFn>, decls: ReadonlyMap<string, Decl>, value: Value, vars: ReadonlyMap<string, unknown>): HostRun {
  return drive({ fns, decls, ready: new Map() }, evaluate(value, vars, decls));
}
