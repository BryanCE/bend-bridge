/**
 * Values of the host IR in block form. One that the source chooses, or computes only on some paths, is a {@link Tail}: the body of a `do`, which a `return` can also
 * have as its own code.
 *
 * @module
 */
import { casesOfType, tagsOf } from "../../cases.ts";
import { type Cases, eitherKind, type Fold, optionalOf, type OverItems, overKind, partName, type PartRead, type Series, type Sort, tagsByArm, type Value, type Where } from "../../host-ir.ts";
import { BOOL, NAT, type K } from "../../ir.ts";
import { OPS } from "../../ops.ts";
import { type Binder, type Exp, sourceOf, type Term } from "../block.ts";
import { type Choice, choose, jump, type Side } from "./choices.ts";
import { bound, type Cx, declare, innermost, narrow, within } from "./table.ts";

/** What is known of a value: its type, and whether it can be computed on any path, needed or not: no part of it has inputs without an answer, and none is a call. */
type Known = { readonly type: K; readonly isSure: boolean };

type Named = Known & { readonly exp: Exp };

/** Code that ends by returning a value. */
type Tail = Known & { readonly term: Term };

/** The type of a value that was refused. It is an object of its own, so that what reads such a value isn't refused for it too. */
const REFUSED: K = { k: "bool" };

/** Stands in for a value that was refused. */
const refused = (at: Where): Named => ({ exp: { e: "lit", type: REFUSED, value: false, at }, type: REFUSED, isSure: true });

const allSure = (parts: readonly Known[]): boolean => parts.every((x) => x.isSure);

const returns = (value: Exp, at: Where): Term => ({ t: "return", value, at });

/** Whether `v` is written in one word, so that a copy of it costs no more than a jump to it. */
export const isPlain = (v: Value): boolean => v.v === "var" || v.v === "lit" || v.v === "none" || (v.v === "make" && v.fields.size === 0);

/** The value variable `name` means here. */
export const variable = (cx: Cx, name: string, at: Where): Named => {
  const entry = cx.table.get(name);
  if (!entry) {
    cx.problem(at, `\`${name}\` isn't a parameter or local of this function`, "use only the function's parameters and locals, and the values built from them");
    return refused(at);
  }
  const held = innermost(entry.held);
  return { exp: cx.read(cx.table.seen(held.name)?.name ?? held.name, at), type: held.type, isSure: true };
};

/** Makes `name` hold `v` from here on. What that adds to the code goes before the code that runs next: nothing where `v` is a variable, whose value `name` then holds too, else the `let` of a new value. */
export const hold = (cx: Cx, name: string, type: K, v: Value, at: Where): { readonly before: (rest: Term) => Term; readonly isSure: boolean } => {
  const from = v.v === "var" ? cx.table.get(v.name) : undefined;
  if (from) {
    cx.table.give(name, type, innermost(from.held).name);
    return { before: (rest) => rest, isSure: true };
  }
  const { exp, isSure } = valueOf(cx, v);
  const binder: Binder = { name: cx.fresh(name), type };
  cx.table.give(name, type, binder.name);
  return { before: (body) => ({ t: "let", binder, value: exp, body, at }), isSure };
};

/** The tags a choice by a value of type `k` tells apart. None is a problem. */
export const tagsToChoose = (cx: Cx, k: K, at: Where): readonly string[] => {
  const tags = tagsOf(k, cx.types.decls);
  if (!tags.length) cx.problem(at, "the value tested here isn't a union, a set of string literals, an optional value or a boolean, so it has no tag to test", "test a tagged union's tag");
  return tags;
};

/** Reports each tag of `arms` that isn't one of `tags`, those of the type. */
export const checkTags = (cx: Cx, arms: readonly { readonly tags: readonly string[] }[], tags: readonly string[], at: Where): void => {
  for (const tag of arms.flatMap((arm) => arm.tags)) if (!tags.includes(tag)) cx.problem(at, `the value tested here has no case ${JSON.stringify(tag)}`, `use one of ${tags.map((x) => JSON.stringify(x)).join(", ")}`);
};

/** A choice between values, `sides`, by the case of a value that is computed whether `isSure` or not. */
const chosen = (cx: Cx, { isSure, sides, ...by }: Omit<Choice, "sides"> & { readonly isSure: boolean; readonly sides: readonly { readonly tags: readonly string[]; readonly value: Value }[] }): Tail => {
  const made: Tail[] = [];
  const side = ({ tags, value }: { readonly tags: readonly string[]; readonly value: Value }): Side => ({
    tags, isSmall: isPlain(value),
    run: () => {
      const tail = tailOf(cx, value);
      made.push(tail);
      return { goesOn: false, term: () => tail.term };
    },
  });
  const { term } = choose(cx, { ...by, sides: sides.map(side) });
  return { term: term([]), type: made.reduce<K | undefined>((k, tail) => eitherKind(k, tail.type), undefined) ?? BOOL, isSure: isSure && allSure(made) };
};

/** `yes` where the bool `on` is true, else `no`. */
const pick = (cx: Cx, on: Named, yes: Value, no: Value, at: Where): Tail =>
  chosen(cx, { on: on.exp, type: BOOL, source: "test", isSure: on.isSure, enter: () => undefined, sides: [{ tags: ["true"], value: yes }, { tags: ["false"], value: no }], at });

const when = (cx: Cx, v: Extract<Value, { v: "when" }>): Tail => {
  const on = valueOf(cx, v.of);
  if (on.type.k !== "maybe") {
    if (on.type !== REFUSED) cx.problem(v.at, "the value opened here is never absent", "use it as it is");
    return { ...refused(v.at), term: returns(on.exp, v.at) };
  }
  declare(cx, v.name, v.at);
  return chosen(cx, {
    on: on.exp, type: on.type, source: v.name, isSure: on.isSure, at: v.at,
    enter: (_, as) => { if (as) cx.table.give(v.name, as.type, as.name); },
    sides: [{ tags: ["none"], value: v.none }, { tags: ["some"], value: v.some }],
  });
};

const byCase = (cx: Cx, v: Cases): Tail => {
  const tags = tagsToChoose(cx, v.type, v.at);
  checkTags(cx, v.arms, tags, v.at);
  const tested = v.on.v === "var" ? v.on.name : undefined;
  const from = tested === undefined ? undefined : cx.table.get(tested);
  const taken = tagsByArm(v.arms, (from && innermost(from.held).left) ?? tags);
  declare(cx, v.name, v.at);
  return within(cx, () => {
    const on = hold(cx, v.name, v.type, v.on, v.at);
    const tail = chosen(cx, {
      on: variable(cx, v.name, v.at).exp, type: v.type, source: v.name, isSure: on.isSure, at: v.at,
      enter: (here, as) => {
        narrow(cx, v.name, here, as);
        // A tested variable still means the whole value here: only the name the `cases` gives means the one inside.
        if (tested !== undefined) narrow(cx, tested, here);
      },
      sides: [...v.arms.map((arm) => arm.value), v.otherwise].map((value, i) => ({ tags: taken[i] ?? [], value })),
    });
    return { ...tail, term: on.before(tail.term) };
  });
};

const nameFor = (e: Exp): string => (e.e === "name" ? sourceOf(e.name) : e.e === "field" ? e.field : "value");

const is = (cx: Cx, v: Extract<Value, { v: "is" }>): Tail => {
  const on = valueOf(cx, v.of);
  const tags = tagsToChoose(cx, v.type, v.at);
  checkTags(cx, [v], tags, v.at);
  const answer = (value: boolean): Value => ({ v: "lit", k: BOOL, value, at: v.at });
  const [yes = [], no = []] = tagsByArm([v], tags);
  return chosen(cx, { on: on.exp, type: v.type, source: nameFor(on.exp), isSure: on.isSure, enter: () => undefined, sides: [{ tags: yes, value: answer(true) }, { tags: no, value: answer(false) }], at: v.at });
};

const bind = (cx: Cx, v: Extract<Value, { v: "bind" }>): Tail => {
  declare(cx, v.name, v.at);
  return within(cx, () => {
    const held = hold(cx, v.name, v.k, v.value, v.at);
    const tail = tailOf(cx, v.body);
    return { term: held.before(tail.term), type: tail.type, isSure: held.isSure && tail.isSure };
  });
};

/** The item of a round, and its position where the body turns out to read it. */
const itemBinders = (cx: Cx, v: { readonly item: string; readonly k: K; readonly index?: string; readonly at: Where }): { readonly item: Binder; readonly index: () => { readonly index?: Binder } } => {
  const item = bound(cx, v.item, v.k, v.at);
  return { item, index: indexBinder(cx, v) };
};

/** A position with a name, which is bound where the code after this turns out to read it. */
const indexBinder = (cx: Cx, v: { readonly index?: string; readonly at: Where }): (() => { readonly index?: Binder }) => {
  const index = v.index === undefined ? undefined : bound(cx, v.index, NAT, v.at);
  return () => (index && cx.isRead(index.name) ? { index } : {});
};

const fold = (cx: Cx, v: Fold): Tail => {
  const [list, init] = [valueOf(cx, v.list), valueOf(cx, v.init)];
  return within(cx, () => {
    const acc = bound(cx, v.acc, v.to, v.at);
    const { item, index } = itemBinders(cx, v);
    const label = cx.label("round");
    const next = valueOf(cx, v.body);
    const term: Term = {
      t: "loop", label, rounds: { by: "items", list: list.exp, item, ...index() }, params: [acc], init: [init.exp],
      body: jump(label, [next.exp], v.at), done: returns(cx.read(acc.name, v.at), v.at), at: v.at,
    };
    return { term, type: v.to, isSure: allSure([list, init, next]) };
  });
};

/** `v` as code that returns it. */
export const tailOf = (cx: Cx, v: Value): Tail => {
  if (v.v === "pick") return pick(cx, valueOf(cx, v.cond), v.yes, v.no, v.at);
  if (v.v === "when") return when(cx, v);
  if (v.v === "bind") return bind(cx, v);
  if (v.v === "cases") return byCase(cx, v);
  if (v.v === "is") return is(cx, v);
  if (v.v === "over" && v.how === "fold") return fold(cx, v);
  const { exp, ...known } = valueOf(cx, v);
  return { ...known, term: returns(exp, v.at) };
};

const done = (cx: Cx, v: Value): Named => {
  const { term, ...known } = tailOf(cx, v);
  return { ...known, exp: { e: "do", type: known.type, body: term, at: v.at } };
};

const part = (cx: Cx, v: PartRead): Named => {
  const of = valueOf(cx, v.of);
  const field = partName(v);
  const entry = v.of.v === "var" ? cx.table.get(v.of.name) : undefined;
  const held = entry && innermost(entry.held);
  const known = held && (cx.table.seen(held.name)?.cases ?? held.left);
  const cases = casesOfType(of.type, cx.types.decls).filter((c) => !known || c.tag === undefined || known.includes(c.tag));
  const types = cases.flatMap((c) => c.fields.find((f) => f.ts === field)?.type ?? []);
  const [type] = types;
  if (!type) {
    if (of.type !== REFUSED) cx.problem(v.at, v.v === "item" ? `element ${field} is read from a value that has none there` : `\`${field}\` is read from a value that has no such field`, "read a field or element that the value's type has");
    return refused(v.at);
  }
  return { exp: { e: "field", of: of.exp, field, at: v.at }, type, isSure: of.isSure && types.length === cases.length };
};

/** An operation. The host computes the second part of an `&&` or `||` only where the first doesn't settle it, and that can be told only where the second part isn't sure to have an answer. */
const operation = (cx: Cx, v: Extract<Value, { v: "op" }>): Named => {
  const { op, at } = v;
  const { ret } = OPS[op];
  const args = v.args.map((arg) => valueOf(cx, arg));
  const [first, second] = args;
  if ((op === "bool.and" || op === "bool.or") && first && second && !second.isSure) {
    const settled = op === "bool.or";
    const arm = (value: boolean): Term => returns(value === settled ? { e: "lit", type: BOOL, value, at } : second.exp, at);
    const body: Term = { t: "match", on: first.exp, type: BOOL, arms: [{ tag: "true", body: arm(true) }, { tag: "false", body: arm(false) }], dead: [], at };
    return { exp: { e: "do", type: BOOL, body, at }, type: BOOL, isSure: false };
  }
  // A comparison or test has an answer for any arguments. A number can be out of range, and a text can be asked for a number of times.
  return { exp: { e: "op", op, args: args.map((x) => x.exp), at }, type: ret, isSure: ret.k === "bool" && allSure(args) };
};

const over = (cx: Cx, v: Exclude<OverItems, { how: "fold" }>): Named => {
  const list = valueOf(cx, v.list);
  return within(cx, () => {
    const { item, index } = itemBinders(cx, v);
    const { term: body, isSure } = tailOf(cx, v.body);
    return { exp: { e: "over", how: v.how, list: list.exp, item, ...index(), to: v.how === "map" ? v.to : BOOL, body, at: v.at }, type: overKind(v), isSure: list.isSure && isSure };
  });
};

const sort = (cx: Cx, v: Sort): Named => {
  const list = valueOf(cx, v.list);
  return within(cx, () => {
    const [first, second] = [bound(cx, v.first, v.k, v.at), bound(cx, v.second, v.k, v.at)];
    const { term: body, isSure } = tailOf(cx, v.body);
    return { exp: { e: "sort", list: list.exp, first, second, body, at: v.at }, type: { k: "array", item: v.k }, isSure: list.isSure && isSure };
  });
};

const series = (cx: Cx, v: Series): Named => {
  const count = valueOf(cx, v.count);
  return within(cx, () => {
    const index = indexBinder(cx, v);
    const { term: body, isSure } = tailOf(cx, v.body);
    return { exp: { e: "series", count: count.exp, ...index(), to: v.to, body, at: v.at }, type: { k: "array", item: v.to }, isSure: count.isSure && isSure };
  });
};

const call = (cx: Cx, v: Extract<Value, { v: "call" }>): Named => {
  const args = v.args.map((arg) => valueOf(cx, arg).exp);
  const type = cx.types.fns.get(v.fn)?.ret;
  if (!type) {
    cx.problem(v.at, `\`${v.fn}\` isn't a function that is translated`, "mark it for translation too, or compute the value without it");
    return refused(v.at);
  }
  return { exp: { e: "call", fn: v.fn, args, at: v.at }, type, isSure: false };
};

/** The type of the items of `list`. */
const itemOf = (cx: Cx, list: K, at: Where): K => {
  if (list.k === "array") return list.item;
  if (list !== REFUSED) cx.problem(at, "the value read as a list here isn't one", "read an array");
  return REFUSED;
};

/** The type of the values of `map`. */
const valueIn = (cx: Cx, map: K, at: Where): K => {
  if (map.k === "map") return map.value;
  if (map !== REFUSED) cx.problem(at, "the value read by key here isn't a map", "read a key of a map from strings");
  return REFUSED;
};

/** `v` in block form. */
export const valueOf = (cx: Cx, v: Value): Named => {
  const { at } = v;
  const all = (vs: readonly Value[]) => {
    const parts = vs.map((x) => valueOf(cx, x));
    return { exps: parts.map((x) => x.exp), isSure: allSure(parts) };
  };
  switch (v.v) {
    case "var": return variable(cx, v.name, at);
    case "lit": return { exp: { e: "lit", type: v.k, value: v.value, at }, type: v.k, isSure: true };
    case "none": return { exp: { e: "none", type: v.k, at }, type: v.k, isSure: true };
    case "some": {
      const { exp: value, isSure } = valueOf(cx, v.value);
      return { exp: { e: "some", type: v.k, value, at }, type: v.k, isSure };
    }
    case "field":
    case "item": return part(cx, v);
    case "pick":
    case "when":
    case "bind":
    case "cases":
    case "is": return done(cx, v);
    case "op": return operation(cx, v);
    case "call": return call(cx, v);
    case "make": {
      const { exps, isSure } = all([...v.fields.values()]);
      return { exp: { e: "make", type: v.type, tag: v.tag, fields: new Map([...v.fields.keys()].map((name, i) => [name, exps[i]!])), at }, type: v.type, isSure };
    }
    case "wrap": {
      const type: K = { k: "ref", name: v.type };
      const { exp, isSure } = valueOf(cx, v.value);
      return { exp: { e: "make", type, tag: v.is, fields: new Map([["value", exp]]), at }, type, isSure };
    }
    case "tuple": {
      const { exps, isSure } = all(v.items);
      return { exp: { e: "make", type: v.k, tag: undefined, fields: new Map(exps.map((exp, i) => [String(i), exp])), at }, type: v.k, isSure };
    }
    case "list": {
      const { exps: items, isSure } = all(v.items);
      return { exp: { e: "list", item: v.k, items, at }, type: { k: "array", item: v.k }, isSure };
    }
    case "join": {
      const { exps: parts, isSure } = all(v.parts);
      return { exp: { e: "join", item: v.k, parts, at }, type: { k: "array", item: v.k }, isSure };
    }
    case "over": {
      if (v.how === "fold") return done(cx, v);
      if (v.how !== "count") return over(cx, v);
      const { exp: list, isSure } = valueOf(cx, v.list);
      return { exp: { e: "count", list, at }, type: NAT, isSure };
    }
    case "sort": return sort(cx, v);
    case "series": return series(cx, v);
    case "reverse": {
      const { exp: list, ...known } = valueOf(cx, v.list);
      return { ...known, exp: { e: "reverse", list, at } };
    }
    case "flat": {
      const { exp: list, type, isSure } = valueOf(cx, v.list);
      return { exp: { e: "flat", list, at }, type: itemOf(cx, type, at), isSure };
    }
    case "at": {
      const [list, index] = [valueOf(cx, v.list), valueOf(cx, v.index)];
      return { exp: { e: "item", list: list.exp, index: index.exp, at }, type: optionalOf(itemOf(cx, list.type, at)), isSure: allSure([list, index]) };
    }
    case "slice": {
      const [list, from, to] = [valueOf(cx, v.list), valueOf(cx, v.from), v.to && valueOf(cx, v.to)];
      return { exp: { e: "slice", list: list.exp, from: from.exp, ...(to && { to: to.exp }), at }, type: list.type, isSure: allSure([list, from, ...(to ? [to] : [])]) };
    }
    case "lookup": {
      const [map, key] = [valueOf(cx, v.map), valueOf(cx, v.key)];
      return { exp: { e: "lookup", map: map.exp, key: key.exp, at }, type: optionalOf(valueIn(cx, map.type, at)), isSure: allSure([map, key]) };
    }
    case "entries": {
      const base = v.base && valueOf(cx, v.base);
      const entries = v.entries.map(({ key, value }) => ({ key: valueOf(cx, key), value: valueOf(cx, value) }));
      return {
        exp: { e: "entries", type: v.k, ...(base && { base: base.exp }), entries: entries.map(({ key, value }) => ({ key: key.exp, value: value.exp })), at },
        type: v.k, isSure: allSure([...(base ? [base] : []), ...entries.flatMap(({ key, value }) => [key, value])]),
      };
    }
    case "listing": {
      const { exp: map, isSure } = valueOf(cx, v.map);
      return { exp: { e: "listing", of: v.of, map, item: v.k, at }, type: { k: "array", item: v.k }, isSure };
    }
  }
};
