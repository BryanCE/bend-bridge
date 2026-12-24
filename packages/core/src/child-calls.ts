/**
 * A function that calls itself inside a loop, on the items of a list one of its parameters holds: a rule on the rules inside it, a
 * comment on its replies. Bend has no mutual recursion, so the loop's def and the function can't call each other. Such a function is
 * read here as one that is given the answers for the parts it asks about, and calls itself nowhere: {@link childCalls} replaces each
 * call by a variable, and says which part each variable is the answer for. Lowering computes those answers.
 *
 * And a function that calls itself with one less than a number it is given, under a test that the number is not 0. {@link countedCalls} reads
 * it as what it does at 0, where it calls itself nowhere, and what it does at one more than another number, which each call is given.
 *
 * @module
 */
import { armOf, callsIn, direct, fieldsRead, hasBody, isPartRead, mapOwnValues, mapParts, partName, partsOf, readsOf, setIn, tagsByArm, uses, valueFor, type HostFn, type OverItems, type Stmt, type Value, type Where } from "./host-ir.ts";
import { BOOL, NAT, type Field, type K, type Problem } from "./ir.ts";
import { OPS, type OpName } from "./ops.ts";

/** What the function's answers are asked for: `field` of the parameter, or with `each` every item of the list it is; and the arguments it is called with, in order. The one for the parameter itself has no use. */
export type Asked = { readonly field: string; readonly each: boolean; readonly args: readonly Value[] };

/** A variable that stands for an answer. With `each` it is the list of the answers, one per item, and inside the loop over those items the answer for the current one. Two that ask the same have one `key`. */
export type Answer = Asked & { readonly name: string; readonly key: string };

/** What the function does where its parameter is case `c`: `stmts`, which read `answers` and call the function nowhere. */
export type ChildCase<C> = { readonly c: C; readonly stmts: readonly Stmt[]; readonly answers: readonly Answer[] };

/** The function by the case of parameter number `place`, or why Bend can't be shown that it ends. */
export type ChildCalls<C> = { readonly ok: true; readonly place: number; readonly cases: readonly ChildCase<C>[] } | { readonly ok: false; readonly problems: readonly Problem[] };

/** One case of a declared type, as a `match` opens it. */
type Shape = { readonly tag: string | undefined; readonly fields: readonly Field[] };

const ANSWER = / answer \d+$/;

/** The name of the answer for the current item of a loop. No host variable has a space in its name, so it can't clash with one. */
const answerFor = (item: string, n: number): string => `${item} answer ${n}`;

/** Whether variable `name` is an answer for the item of the loop that names it `item`. */
export const isAnswerFor = (item: string, name: string): boolean => ANSWER.test(name) && name.replace(ANSWER, "") === item;

/** Variable `name` as a hint for a Bend name: a list of answers is named after the items they are for. */
export const answersHint = (name: string): string => name.replace(ANSWER, "_answers");

/** `v` with variable `to` in place of `from`. */
const renamed = (v: Value, from: string, to: string): Value => (v.v === "var" ? (v.name === from ? { ...v, name: to } : v) : mapParts(v, (part) => renamed(part, from, to)));

/** What a call asks for, as text that is the same for two calls that ask the same. */
const keyOf = (asked: Asked): string => JSON.stringify(asked, (name, x: unknown) => (name === "at" ? undefined : x instanceof Map ? [...x] : x));

/** A loop over list `field` of the parameter, and the answers its body reads so far, by key. */
type Round = { readonly field: string; readonly answers: Map<string, string> };

/** What is known at one point of a path: the value of each local that never changes, by the function's parameters where it can be, the loops around it by item, and the items a `sort` around it compares. */
type Known = { readonly lets: ReadonlyMap<string, Value>; readonly rounds: ReadonlyMap<string, Round>; readonly compared: ReadonlySet<string> };

/** Why a call can't be read as an answer. */
type Refused = Problem & { readonly why: "not a part" | "changes" };

const notAPart = (fn: HostFn, where: Where): Refused => ({
  why: "not a part", where, problem: `${fn.name} calls itself on a value that isn't a part of the one it was given, so Bend can't see that it ends`,
  fix: "call it on a field of the parameter it branches on, or on an item of a list that parameter holds",
});

/** Sorting moves the items, so a list of answers beside them would no longer be in their order. */
const comparesByItself = (fn: HostFn, where: Where): Refused => ({
  why: "changes", where, problem: `${fn.name} calls itself to compare the items of a list it sorts, and Bend needs those answers before it sorts`,
  fix: "make a list of the items with what the call returns for each first, by a `map`, and sort that list",
});

/** `fn` where parameter number `place` is case `c`. */
function inCase<C extends Shape>(fn: HostFn, place: number, on: HostFn["params"][number], c: C, sets: ReadonlySet<string>): ChildCase<C> & { readonly refused: readonly Refused[] } {
  const answers: Answer[] = [];
  const refused: Refused[] = [];
  const given = new Set(fn.params.map((p) => p.name).filter((name) => name !== on.name && !sets.has(name)));

  const resolved = (v: Value, known: Known): Value => (v.v === "var" ? (known.lets.get(v.name) ?? v) : mapParts(v, (part) => resolved(part, known)));
  const isOn = (v: Value): boolean => v.v === "var" && v.name === on.name;
  /** The field of the parameter `v` is, where that has the type `is` accepts. */
  const fieldOf = (v: Value, is: (k: K) => boolean): string | undefined => {
    if (!isPartRead(v) || !isOn(v.of)) return undefined;
    return c.fields.find((f) => f.ts === partName(v) && is(f.type))?.ts;
  };
  const isOwn = (k: K): boolean => k.k === "ref" && on.k.k === "ref" && k.name === on.k.name;

  /** Whether `v` reads the parameter other than by a field. */
  const readsWhole = (v: Value): boolean => isOn(v) || (!(isPartRead(v) && isOn(v.of)) && partsOf(v).some(readsWhole));
  /** Whether `v` can be computed from the parameters before the function's own statements run. */
  const isGiven = (v: Value): boolean => !callsIn(v).includes(fn.id) && !readsWhole(v) && readsOf(v).every((name) => name === on.name || given.has(name));

  /** The variable for what call `v` returns; `v` itself where it is refused. */
  const answer = (v: Extract<Value, { v: "call" }>, known: Known): Value => {
    const args = v.args.map((arg) => resolved(arg, known));
    const part = args[place];
    // Lowering reports a wrong number of arguments.
    if (!part || args.length !== fn.params.length) return v;
    const round = part.v === "var" ? known.rounds.get(part.name) : undefined;
    const field = round?.field ?? fieldOf(part, isOwn);
    if (field === undefined) {
      refused.push(part.v === "var" && known.compared.has(part.name) ? comparesByItself(fn, v.at) : notAPart(fn, v.at));
      return v;
    }
    if (!args.every((arg, i) => i === place || isGiven(arg))) {
      refused.push({
        why: "changes", where: v.at, problem: `${fn.name} calls itself with an argument that isn't computed from its own parameters alone`,
        fix: "pass it only its parameters and what is computed from them, and combine what it returns in the loop: `total += f(child)`, not `total = f(child, total)`",
      });
      return v;
    }
    const asked: Asked = { field, each: round !== undefined, args: args.map((arg, i) => (i === place ? { v: "var", name: on.name, at: v.at } : arg)) };
    const key = keyOf(asked);
    const before = round?.answers.get(key);
    if (before !== undefined) return { v: "var", name: before, at: v.at };
    const name = round && part.v === "var" ? answerFor(part.name, answers.length) : `${field} result ${answers.length}`;
    answers.push({ ...asked, name, key });
    round?.answers.set(key, name);
    return { v: "var", name, at: v.at };
  };

  /** What is known inside a loop over `list` that names its item `item`, and that loop where its items are parts of the parameter. */
  const entered = (list: Value, item: string, known: Known): { readonly inside: Known; readonly round: Round | undefined } => {
    const field = fieldOf(resolved(list, known), (k) => k.k === "array" && isOwn(k.item));
    const round = field === undefined ? undefined : { field, answers: new Map<string, string>() };
    return { round, inside: round ? { ...known, rounds: new Map(known.rounds).set(item, round) } : known };
  };

  /** The one answer the body of a loop reads, where it doesn't read the item itself: the loop is then over the answers. */
  const onlyAnswer = (round: Round | undefined, readsItem: boolean): string | undefined => {
    const names = [...(round?.answers.values() ?? [])];
    return readsItem || names.length !== 1 ? undefined : names[0];
  };

  const over = (v: OverItems, known: Known): Value => {
    const { inside, round } = entered(v.list, v.item, known);
    const body = partsOf(v).length - 1;
    const x = mapParts(v, (part, i) => value(part, i === body ? inside : known));
    if (x.v !== "over" || x.how === "count" || x.how === "filter" || x.how === "find") return x;
    const name = onlyAnswer(round, readsOf(x.body).includes(x.item));
    return name === undefined ? x : { ...x, k: fn.ret, list: { v: "var", name, at: x.at }, body: renamed(x.body, name, x.item) };
  };

  const value = (v: Value, known: Known): Value => {
    if (v.v === "call" && v.fn === fn.id) return answer(v, known);
    if (v.v === "cases" && isOn(resolved(v.on, known))) return value(renamed(valueFor(v, c.tag), v.name, on.name), known);
    if (v.v === "sort") {
      const inside: Known = { ...known, compared: new Set([...known.compared, v.first, v.second]) };
      return { ...v, list: value(v.list, known), body: value(v.body, inside) };
    }
    if (hasBody(v) && v.v !== "series") return over(v, known);
    if (v.v === "bind") return { ...v, value: value(v.value, known), body: value(v.body, { ...known, lets: new Map(known.lets).set(v.name, resolved(v.value, known)) }) };
    return mapParts(v, (part) => value(part, known));
  };

  const each = (s: Extract<Stmt, { s: "each" }>, known: Known): Stmt => {
    const { inside, round } = entered(s.list, s.item, known);
    const body = list(s.body, inside);
    const name = onlyAnswer(round, uses(s.item, body));
    if (name === undefined) return { ...s, list: value(s.list, known), body };
    return { ...s, k: fn.ret, list: { v: "var", name, at: s.at }, body: direct(body, sets, new Map([[name, s.item]])) };
  };

  const statement = (s: Stmt, known: Known): Stmt => {
    switch (s.s) {
      case "return":
      case "let":
      case "set":
      case "continue":
      case "break": return mapOwnValues(s, (v) => value(v, known));
      case "each": return each(s, known);
      case "count": return { ...s, from: value(s.from, known), to: value(s.to, known), body: list(s.body, known) };
      case "if": return { ...s, cond: value(s.cond, known), yes: list(s.yes, known), no: list(s.no, known) };
      case "branch": return { ...s, arms: s.arms.map((arm) => ({ ...arm, body: list(arm.body, known) })), otherwise: list(s.otherwise, known) };
    }
  };

  /** `stmts` up to where every path has left them, with the arm for `c` in place of a branch on the parameter. */
  const list = (stmts: readonly Stmt[], known: Known): readonly Stmt[] => {
    const [first, ...rest] = stmts;
    if (!first) return [];
    if (first.s === "branch" && first.on === on.name) return list([...armOf(first, c.tag), ...rest], known);
    const s = statement(first, known);
    if (s.s === "return" || s.s === "continue" || s.s === "break") return [s];
    const after = first.s === "let" && !sets.has(first.name) ? { ...known, lets: new Map(known.lets).set(first.name, resolved(first.value, known)) } : known;
    return [s, ...list(rest, after)];
  };

  const stmts = direct(list(fn.body, { lets: new Map(), rounds: new Map(), compared: new Set() }), sets);
  // What is left of a list differs from item to item, so no argument can be computed from one.
  const lists = new Set(answers.flatMap((a) => (a.each ? [a.field] : [])));
  for (const { args } of answers) {
    if (args.some((arg) => fieldsRead(on.name, arg).some((field) => lists.has(field)))) {
      refused.push({ why: "changes", where: fn.at, problem: `${fn.name} calls itself with an argument computed from the list whose items it calls itself on`, fix: "pass it only its parameters and what is computed from their other fields" });
    }
  }
  return { c, stmts, answers, refused };
}

/**
 * Read `fn`, whose statements are {@link direct}, as {@link ChildCalls} by the first parameter that every call of the function itself is
 * given a part of. `casesOf` gives the cases of a type, none for one a `match` can't open by case.
 */
export function childCalls<C extends Shape>(fn: HostFn, casesOf: (k: K) => readonly C[]): ChildCalls<C> {
  const sets = new Set(setIn(fn.body));
  const tries = fn.params.flatMap((on, place) => {
    if (on.k.k !== "ref" || sets.has(on.name)) return [];
    const cases = casesOf(on.k).map((c) => inCase(fn, place, on, c, sets));
    return cases.length ? [{ place, cases, refused: cases.flatMap((x) => x.refused) }] : [];
  });
  const read = tries.find((t) => !t.refused.length);
  if (read) return { ok: true, place: read.place, cases: read.cases.map(({ c, stmts, answers }) => ({ c, stmts, answers })) };
  const onParts = tries.find((t) => t.refused.every((r) => r.why === "changes"));
  const [refused = notAPart(fn, fn.at)] = (onParts ?? tries[0])?.refused ?? [];
  const { where, problem, fix } = refused;
  return { ok: false, problems: [{ where, problem, fix }] };
}

/** A call of the function itself. */
type SelfCall = Extract<Value, { v: "call" }>;

/**
 * A function by the number it counts down, parameter number `place`: what it does `atZero`, and what it does `above` that, where variable `less`
 * is the number less 1. `keepsBefore`: whether each call passes the parameters before that one as they are.
 * Or `why` it can't be read so, as the end of a fix; undefined where it has no such number, or calls itself on parts of another parameter.
 */
export type CountedCalls =
  | { readonly ok: true; readonly place: number; readonly less: string; readonly atZero: readonly Stmt[]; readonly above: readonly Stmt[]; readonly keepsBefore: boolean }
  | { readonly ok: false; readonly why: string | undefined };

/** What a function that calls itself on a number has to do, for a fix. */
export const COUNTED_RULE = "a function may call itself with n - 1, under a test that n is not 0";

const isNat = (k: K): boolean => k.k === "num" && k.bend === "Nat";
const isVar = (v: Value | undefined, name: string): boolean => v?.v === "var" && v.name === name;
const truthOf = (v: Value): boolean | undefined => (v.v === "lit" && typeof v.value === "boolean" ? v.value : undefined);

const RELATIONS: ReadonlySet<OpName> = new Set<OpName>(["nat.eq", "nat.ne", "nat.lt", "nat.le", "nat.gt", "nat.ge"]);

/** What `fn` does where its number `n` is 0, or where it is `above` that, with each test that settles taken; and the calls of itself that leaves. */
function atNumber(fn: HostFn, n: string, less: string, above: boolean, sets: ReadonlySet<string>, casesOf: (k: K) => readonly Shape[]): { readonly stmts: readonly Stmt[]; readonly calls: readonly SelfCall[] } {
  const calls: SelfCall[] = [];
  /** The locals whose value is settled, or is `less`: each read of one is that value. */
  type Known = ReadonlyMap<string, Value>;
  /** What is known at one point of a path, and the type of each variable that has one in `fn`. */
  type Here = { readonly known: Known; readonly kinds: ReadonlyMap<string, K> };
  const bool = (value: boolean, { at }: Value): Value => ({ v: "lit", k: BOOL, value, at });

  /** What comparing `n` with a literal gives, where it is the same for every number `n` can be here. */
  const settled = ({ op, args: [a, b] }: Extract<Value, { v: "op" }>): boolean | undefined => {
    const other = a && isVar(a, n) ? b : a;
    if (!RELATIONS.has(op) || !a || !b || !(isVar(a, n) || isVar(b, n)) || other?.v !== "lit") return undefined;
    // A comparison changes at the literal or nowhere.
    const [first, ...others] = (above ? [1, Math.max(1, Number(other.value)), Infinity] : [0]).map((x) => OPS[op].js(other === b ? x : other.value, other === b ? other.value : x) === true);
    return others.every((x) => x === first) ? first : undefined;
  };

  /** `a && b`, or `a || b`: `b` is computed only where `a` doesn't settle it, so a call in it is on a side of its own. */
  const connected = (v: Extract<Value, { v: "op" }>, a: Value, b: Value, known: Known): Value => {
    const settles = v.op === "bool.or";
    const left = value(a, known);
    const truth = truthOf(left);
    if (truth !== undefined) return truth === settles ? left : value(b, known);
    const right = value(b, known);
    const second = truthOf(right);
    if (second !== undefined) return second === settles ? right : left;
    if (!callsIn(right).includes(fn.id)) return { ...v, args: [left, right] };
    return settles ? { v: "pick", cond: left, yes: bool(true, v), no: right, at: v.at } : { v: "pick", cond: left, yes: right, no: bool(false, v), at: v.at };
  };

  const value = (v: Value, known: Known): Value => {
    if (v.v === "var") return v.name === n && !above ? { v: "lit", k: NAT, value: 0, at: v.at } : (known.get(v.name) ?? v);
    if (v.v === "pick") {
      const cond = value(v.cond, known);
      const truth = truthOf(cond);
      return truth === undefined ? { ...v, cond, yes: value(v.yes, known), no: value(v.no, known) } : value(truth ? v.yes : v.no, known);
    }
    if (v.v === "op") {
      const [a, b] = v.args;
      const truth = settled(v);
      if (truth !== undefined) return bool(truth, v);
      if (above && v.op === "nat.sub" && isVar(a, n) && b?.v === "lit" && b.value === 1) return { v: "var", name: less, at: v.at };
      if (a && b && (v.op === "bool.and" || v.op === "bool.or")) return connected(v, a, b, known);
      const inside = v.op === "bool.not" && a ? value(a, known) : undefined;
      const negated = inside && truthOf(inside);
      if (inside) return negated === undefined ? { ...v, args: [inside] } : bool(!negated, v);
    }
    if (v.v === "bind") {
      const given = value(v.value, known);
      const isKnown = truthOf(given) !== undefined || isVar(given, less);
      if (isKnown) return value(v.body, new Map(known).set(v.name, given));
      return { ...v, value: given, body: value(v.body, new Map([...known].filter(([name]) => name !== v.name))) };
    }
    const x = mapParts(v, (part) => value(part, known));
    if (x.v === "call" && x.fn === fn.id) calls.push(x);
    return x;
  };

  /** `stmts` up to where every path has left them, with the side a settled test takes in its place; and whether every path has. */
  const list = (stmts: readonly Stmt[], here: Here): { readonly stmts: readonly Stmt[]; readonly leaves: boolean } => {
    const [first, ...rest] = stmts;
    if (!first) return { stmts: [], leaves: false };
    const { known, kinds } = here;
    const own = (v: Value): Value => value(v, known);
    /** `done`, then the statements after it where some path goes on. */
    const then = (done: readonly Stmt[], leaves = false, next = here): ReturnType<typeof list> => {
      if (leaves) return { stmts: done, leaves };
      const after = list(rest, next);
      return { stmts: [...done, ...after.stmts], leaves: after.leaves };
    };
    const taken = (side: readonly Stmt[]): ReturnType<typeof list> => {
      const inside = list(side, here);
      return then(inside.stmts, inside.leaves);
    };
    switch (first.s) {
      case "return":
      case "continue":
      case "break": return then([mapOwnValues(first, own)], true);
      case "let": {
        const given = own(first.value);
        if (!sets.has(first.name) && (truthOf(given) !== undefined || isVar(given, less))) return then([], false, { known: new Map(known).set(first.name, given), kinds });
        return then([{ ...first, value: given }], false, { known, kinds: new Map(kinds).set(first.name, first.k) });
      }
      case "set": return then([mapOwnValues(first, own)]);
      case "each": return then([{ ...first, list: own(first.list), body: list(first.body, here).stmts }]);
      case "count": return then([{ ...first, from: own(first.from), to: own(first.to), body: list(first.body, here).stmts }]);
      case "if": {
        const cond = own(first.cond);
        const truth = truthOf(cond);
        if (truth !== undefined) return taken(truth ? first.yes : first.no);
        const [yes, no] = [list(first.yes, here), list(first.no, here)];
        return then([{ ...first, cond, yes: yes.stmts, no: no.stmts }], yes.leaves && no.leaves);
      }
      case "branch": {
        const on = known.get(first.on);
        const truth = on && truthOf(on);
        if (truth !== undefined) return taken(armOf(first, String(truth)));
        const arms = first.arms.map((arm) => ({ arm, inside: list(arm.body, here) }));
        const otherwise = list(first.otherwise, here);
        const k = kinds.get(first.on);
        const tags = k ? casesOf(k).flatMap((c) => c.tag ?? []) : [];
        const isListed = tags.length > 0 && tagsByArm(first.arms, tags).at(-1)?.length === 0;
        return then([{ ...first, arms: arms.map(({ arm, inside }) => ({ ...arm, body: inside.stmts })), otherwise: otherwise.stmts }], arms.every(({ inside }) => inside.leaves) && (isListed || otherwise.leaves));
      }
    }
  };

  const { stmts } = list(fn.body, { known: new Map(), kinds: new Map(fn.params.map((p) => [p.name, p.k])) });
  return { stmts: direct(stmts, sets), calls };
}

/** Read `fn`, whose statements are {@link direct}, as {@link CountedCalls} by the first number that every call of the function itself is given less 1. `casesOf` gives the cases of a type. */
export function countedCalls(fn: HostFn, casesOf: (k: K) => readonly Shape[]): CountedCalls {
  const sets = new Set(setIn(fn.body));
  const tries = fn.params.flatMap(({ name, k }, place) => {
    if (!isNat(k)) return [];
    // No host variable has a space in its name, so this one can't clash with one.
    const less = `${name} less 1`;
    const [zero, above] = [atNumber(fn, name, less, false, sets, casesOf), atNumber(fn, name, less, true, sets, casesOf)];
    const counts = above.calls.length > 0 && above.calls.every((c) => c.args.length === fn.params.length && isVar(c.args[place], less));
    return [{ name, place, less, zero, above, counts, isSet: sets.has(name) }];
  });
  const read = tries.find((t) => t.counts && !t.isSet && !t.zero.calls.length);
  if (read) {
    const before = fn.params.slice(0, read.place);
    const keepsBefore = read.above.calls.every((c) => before.every((p, i) => isVar(c.args[i], p.name) && !sets.has(p.name)));
    return { ok: true, place: read.place, less: read.less, atZero: read.zero.stmts, above: read.above.stmts, keepsBefore };
  }
  const [first] = tries;
  const names = new Set(fn.params.map((p) => p.name));
  const isPart = (v: Value | undefined): boolean => v !== undefined && (isPartRead(v) || (v.v === "var" && !names.has(v.name)));
  const onParts = first?.above.calls.length && fn.params.some(({ k }, i) => (k.k === "ref" || k.k === "array" || k.k === "maybe") && first.above.calls.every((c) => isPart(c.args[i])));
  if (!first || onParts) return { ok: false, why: undefined };
  const counted = tries.find((t) => t.counts);
  if (!counted) return { ok: false, why: "here no parameter is passed less 1 at every call" };
  return { ok: false, why: counted.isSet ? `here ${counted.name} is given a new value` : `here ${counted.name} can be 0 where it calls itself` };
}
