/**
 * Values as Bend expressions.
 *
 * @module
 */
import { freshName } from "../bend-names.ts";
import { type Expr, stringInBend } from "../bend-term.ts";
import { type Case, casesOf, casesOfType, ctorOf, MAYBE, tagsOf } from "../cases.ts";
import { bendTypeOf } from "../emit-bend.ts";
import { TRANSLATION_ALIASES } from "../bend-libraries.ts";
import { type Cases, innerOf, kindOf, type Kinds, optionalOf, type OverItems, partName, presentOf, type Series, type Sort, sourceName, type Value, type Where } from "../host-ir.ts";
import { type Decl, declOf, type K, NAT, NAT_MAX, type NumKind, type Problem, STRING, U32_MAX } from "../ir.ts";
import { OPS } from "../ops.ts";
import { type Bind, casesHere, type Is, isInBase, type Pick, type When } from "./reads.ts";
import { after, type Bound, heldBy, partKnown, type Scope } from "./scope.ts";
import { ABSENT, calling, integer, itemBefore, natural, NO_ITEMS, text, UNIT } from "./terms.ts";

/** The Bend def name of a translated function, from its id; undefined when it isn't translated. */
export type DefName = (id: string) => string | undefined;

/** A translated function's signature, by id, so calls can type their arguments. */
export type Signature = { readonly params: readonly K[]; readonly ret: K };

/** What a branch can match: a type's name for messages, and its cases in declared order. */
type Tagged = { readonly name: string; readonly cases: readonly Case[] };

/** A value read from a list by position. */
type ByPosition = Extract<Value, { v: "at" | "slice" }>;

type Reverse = Extract<Value, { v: "reverse" }>;

type Flat = Extract<Value, { v: "flat" }>;

type Lookup = Extract<Value, { v: "lookup" }>;

type Listing = Extract<Value, { v: "listing" }>;

type Entries = Extract<Value, { v: "entries" }>;

/** Lowers the values that need a helper def to a call of it: a `pick`, a `when`, a `bind` or a `cases` of type `want`, an `is`, an `over`, a `series` and a `sort`. */
export type LiftedValues = { readonly pick: (v: Pick, want: K, scope: Scope) => Expr; readonly when: (v: When, want: K, scope: Scope) => Expr; readonly bind: (v: Bind, want: K, scope: Scope) => Expr; readonly cases: (v: Cases, want: K, scope: Scope) => Expr; readonly is: (v: Is, scope: Scope) => Expr; readonly over: (v: OverItems, scope: Scope) => Expr; readonly series: (v: Series, scope: Scope) => Expr; readonly sort: (v: Sort, scope: Scope) => Expr };

/** What lowering anything into one file needs: the types, how the file names them (`T.`) and the translated functions, those functions' signatures, and the names no variable may take. */
export type ModuleCx = {
  readonly decls: ReadonlyMap<string, Decl>;
  readonly types: string;
  readonly defName: DefName;
  readonly sigs: ReadonlyMap<string, Signature>;
  readonly taken: ReadonlySet<string>;
};

/** What lowering a value needs beside {@link ModuleCx}: the problems found so far, which it adds to. `lifted` is undefined for what is written in a law itself, which {@link needsDef} keeps free of values it lowers. */
export type ValueCx = ModuleCx & {
  readonly problems: Problem[];
  readonly lifted: LiftedValues | undefined;
};

/** For each number type whose literals are translated: its smallest and largest value, what it holds for messages, and a literal of it in Bend. */
const WHOLE: Readonly<Partial<Record<NumKind, { readonly min: number; readonly max: number; readonly holds: string; readonly write: (n: number) => Expr }>>> = {
  Nat: { min: 0, max: NAT_MAX, holds: "a Nat Bend can hold (a whole number from 0 to 2^48-1)", write: natural },
  U32: { min: 0, max: U32_MAX, holds: "a U32 Bend can hold (a whole number from 0 to 2^32-1)", write: (n) => text(`${n}`) },
  Int: { min: -NAT_MAX, max: NAT_MAX, holds: "an Int Bend can hold (a whole number from -(2^48-1) to 2^48-1)", write: integer },
};

/** What stands where a value has a problem. */
const HOLE: Expr = text("?");

/** `k` as Bend writes it in the file being written. */
export const typeOf = (cx: ValueCx, k: K): string => bendTypeOf(k, cx.decls, cx.types);

/** Note a problem, and give what stands for the value that has it. */
export const problem = (cx: ValueCx, where: Where, p: string, fix: string): Expr => {
  cx.problems.push({ where, problem: p, fix });
  return HOLE;
};

/** A value that needs a def, where none can be written. */
const undefinable = (cx: ValueCx, where: Where): Expr => problem(cx, where, "Bend needs a function of its own for this value", "return it from a function, and call that here");

/** A read of a tuple's element that isn't there. */
export const noElement = (cx: ValueCx, read: Extract<Value, { v: "item" }>): Expr => problem(cx, read.at, `element ${read.index} is read from a value that has none there`, "read an element of a tuple, at a position its type has");

/** A Bend name for `hint` that no def and no variable visible in `scope` has (arms are separate paths, so they may share names). */
export const fresh = (cx: ValueCx, hint: string, scope: Scope, also: readonly string[] = []): string => {
  return freshName(hint, new Set([...cx.taken, ...also, ...scope.nexts.map((n) => n.name), ...[...scope.vars.values()].flatMap((b) => [...(b.kind === "plain" ? [b.bend] : b.binds), ...(b.parts ?? []).map((p) => p.bend)])]));
};

export const ctor = (cx: ValueCx, c: Case) => ctorOf(cx.types, c);

/** What a branch on a value of type `k` can match; undefined when the type has no tag. */
export const tagged = (cx: ValueCx, k: K): Tagged | undefined => {
  if (!tagsOf(k, cx.decls).length) return undefined;
  return { name: k.k === "bool" ? "boolean" : k.k === "ref" ? k.name : "an optional value", cases: casesOfType(k, cx.decls) };
};

/** The value of host variable `host`, bound as `b`. A match on what a known case holds leaves only the parts of that, so the case is built from those. */
const whole = (cx: ValueCx, host: string, b: Bound, scope: Scope): Expr => {
  if (b.kind === "plain") return { t: "var", name: b.bend };
  const inside = b.c.holds && scope.vars.get(presentOf(host));
  return { t: "ctor", ctor: ctor(cx, b.c), args: inside ? [whole(cx, presentOf(host), inside, scope)] : b.binds.map((name) => ({ t: "var", name })) };
};

/** Open a known case of Bend variable `b` in `scope`: every host variable bound to it is that case, and what the case holds with nothing around it has a name of its own there. */
export const open = (cx: ValueCx, scope: Scope, b: Extract<Bound, { kind: "plain" }>, c: Case): { binds: string[]; scope: Scope } => {
  const binds: string[] = [];
  // A value held with nothing around it takes the variable's own name, which nothing can read once it is matched.
  for (const f of c.fields) binds.push(c.holds ? b.bend : fresh(cx, `${b.bend}_${f.bend}`, scope, binds));
  const isOpened = (x: Bound): boolean => x.kind === "plain" && x.bend === b.bend;
  const vars = [...scope.vars].map(([host, x]): [string, Bound] => [host, isOpened(x) ? { kind: "case", k: b.k, c, binds, ...(x.parts && { parts: x.parts.filter((p) => !c.fields.some((f) => f.ts === p.field.ts)) }) } : x]);
  // What is held comes before the variable itself, which holds the same Bend variable, so a helper takes it by the name its statements read.
  const held = [...scope.vars].flatMap(([host, x]) => (isOpened(x) ? heldBy(host, c, binds[0]) : []));
  return { binds, scope: { ...scope, vars: new Map([...held, ...vars]), matchable: [...binds, ...after(scope, b.bend)] } };
};

/** A call of Base's `fn`, a function over any type, for type `k`. */
const baseCall = (cx: ValueCx, fn: string, k: K, ...args: readonly Expr[]): Expr => calling(fn, text("&2"), text(typeOf(cx, k)), ...args);

/** `from`, and how many whole numbers there are from it up to but not including `to`. From 0 that is `to` itself, since Bend doesn't compute `Nat.sub(n, 0n)` for a variable `n`. */
export const span = (cx: ValueCx, from: Value, to: Value, scope: Scope): { readonly from: Expr; readonly count: Expr } => {
  const end = value(cx, to, NAT, scope);
  const start = value(cx, from, NAT, scope);
  return { from: start, count: from.v === "lit" && from.value === 0 ? end : calling(OPS["nat.sub"].bend, end, start) };
};

const byPosition = (cx: ValueCx, v: ByPosition, want: K, scope: Scope): Expr => {
  const k = typed(cx, v.list, scope);
  // A value with no type has a problem, which lowering it reports.
  if (!k) return value(cx, v.list, want, scope);
  if (k.k !== "array") return problem(cx, v.at, "the value read by position here isn't a list", "read a position of an array");
  const list = value(cx, v.list, k, scope);
  if (v.v === "at") {
    if (k.item.k === "maybe") return problem(cx, v.at, "an item that may be absent is read by position, so an absent item and a position past the end look the same", "put the optional value in a record, and make a list of those");
    return baseCall(cx, "List.get", k.item, list, value(cx, v.index, NAT, scope));
  }
  if (!v.to) return baseCall(cx, "List.drop", k.item, list, value(cx, v.from, NAT, scope));
  const { from, count } = span(cx, v.from, v.to, scope);
  return baseCall(cx, "List.take", k.item, baseCall(cx, "List.drop", k.item, list, from), count);
};

const reversed = (cx: ValueCx, v: Reverse, want: K, scope: Scope): Expr => {
  const k = typed(cx, v.list, scope);
  // A value with no type has a problem, which lowering it reports.
  if (!k) return value(cx, v.list, want, scope);
  return k.k === "array" ? baseCall(cx, "List.reverse", k.item, value(cx, v.list, k, scope)) : problem(cx, v.at, "the value reversed here isn't a list", "reverse an array");
};

const flattened = (cx: ValueCx, v: Flat, want: K, scope: Scope): Expr => {
  const k = typed(cx, v.list, scope);
  // A value with no type has a problem, which lowering it reports.
  if (!k) return value(cx, v.list, want, scope);
  return k.k === "array" && k.item.k === "array" ? baseCall(cx, "List.concat", k.item.item, value(cx, v.list, k, scope)) : problem(cx, v.at, "the value flattened here isn't a list of lists", "flatten an array of arrays");
};

const lookup = (cx: ValueCx, v: Lookup, want: K, scope: Scope): Expr => {
  const k = typed(cx, v.map, scope);
  // A value with no type has a problem, which lowering it reports.
  if (!k) return value(cx, v.map, want, scope);
  if (k.k !== "map") return problem(cx, v.at, "the value read by key here isn't a map", "read a key of a map from strings");
  if (k.value.k === "maybe") return problem(cx, v.at, "a value that may be absent is read by key, so an absent value and a key the map lacks look the same", "put the optional value in a record, and make a map of those");
  return calling(`${TRANSLATION_ALIASES.maps}.Map.lookup`, text(typeOf(cx, k.value)), value(cx, v.map, k, scope), value(cx, v.key, STRING, scope));
};

/** What Base's `def`, which takes a map and nothing else, gives of the map that `v` lists. */
const listed = (cx: ValueCx, def: "Map.keys" | "Map.values" | "Map.size", v: Listing, scope: Scope): Expr => {
  const k = typed(cx, v.map, scope);
  // A value with no type has a problem, which lowering it reports.
  if (!k) return value(cx, v.map, v.k, scope);
  return k.k === "map" ? baseCall(cx, def, k.value, value(cx, v.map, k, scope)) : problem(cx, v.at, `the value whose ${v.of} are listed here isn't a map`, `list the ${v.of} of a map from strings`);
};

const entries = (cx: ValueCx, v: Entries, scope: Scope): Expr => {
  const { k } = v;
  if (k.k !== "map") return problem(cx, v.at, "the map built here is given a type that isn't a map", "give it the type of a map from strings");
  const start = v.base ? value(cx, v.base, k, scope) : baseCall(cx, "Map.new", k.value);
  return v.entries.reduce((map, entry) => baseCall(cx, "Map.set", k.value, map, value(cx, entry.key, STRING, scope), value(cx, entry.value, k.value, scope)), start);
};

export const value = (cx: ValueCx, v: Value, want: K, scope: Scope): Expr => {
  switch (v.v) {
    case "var": {
      const b = scope.vars.get(v.name);
      if (!b) return problem(cx, v.at, `\`${sourceName(v.name)}\` isn't a parameter or local of this function`, "use only the function's parameters and locals, and the values built from them");
      return whole(cx, v.name, b, scope);
    }
    case "field":
    case "item": {
      // A function binds the value to a local before it gets here.
      if (v.of.v !== "var") return undefinable(cx, v.at);
      const of = sourceName(v.of.name);
      const b = scope.vars.get(v.of.name);
      if (!b) return problem(cx, v.at, `\`${of}\` isn't a parameter or local of this function`, "use only the function's parameters and locals, and the values built from them");
      const part = partKnown(b, partName(v));
      if (part) return { t: "var", name: part.bend };
      if (v.v === "item") return noElement(cx, v);
      if (b.kind === "plain") return problem(cx, v.at, `\`${of}.${partName(v)}\` is read where ${of}'s case isn't known`, `branch on ${of}'s tag first, and read the field inside the branch`);
      return problem(cx, v.at, `\`${of}.${partName(v)}\` reads the tag (or a field the case doesn't have) as a value`, "return a value built from the case's own fields");
    }
    case "pick":
      return cx.lifted ? cx.lifted.pick(v, want, scope) : undefinable(cx, v.at);
    case "is":
      return cx.lifted ? cx.lifted.is(v, scope) : undefinable(cx, v.at);
    case "over":
      if (v.how === "count" && v.list.v === "listing") return listed(cx, "Map.size", v.list, scope);
      if (v.how === "count") return baseCall(cx, "List.length", v.k, value(cx, v.list, { k: "array", item: v.k }, scope));
      return cx.lifted ? cx.lifted.over(v, scope) : undefinable(cx, v.at);
    case "sort":
      return cx.lifted ? cx.lifted.sort(v, scope) : undefinable(cx, v.at);
    case "series":
      return cx.lifted ? cx.lifted.series(v, scope) : undefinable(cx, v.at);
    case "at":
    case "slice":
      return byPosition(cx, v, want, scope);
    case "reverse":
      return reversed(cx, v, want, scope);
    case "flat":
      return flattened(cx, v, want, scope);
    case "lookup":
      return lookup(cx, v, want, scope);
    case "listing":
      return listed(cx, v.of === "keys" ? "Map.keys" : "Map.values", v, scope);
    case "entries":
      return entries(cx, v, scope);
    case "make": {
      const decl = declOf(v.type, cx.decls);
      if (!decl || decl.kind === "tuple" || decl.kind === "either") return problem(cx, v.at, "this value's type isn't one of your declared types with named fields or tags", "give the value a declared record or union type");
      const c = casesOf(decl).find((x) => x.tag === v.tag);
      if (!c) return problem(cx, v.at, `${decl.name} has no case ${JSON.stringify(v.tag)}`, `use one of ${casesOf(decl).map((x) => JSON.stringify(x.tag)).join(", ")}`);
      for (const name of v.fields.keys()) if (!c.fields.some((f) => f.ts === name)) problem(cx, v.at, `${decl.name} ${c.tag === undefined ? "" : `case ${JSON.stringify(c.tag)} `}has no field ${name}`, "remove the field: only declared fields cross into Bend");
      const args = c.fields.map((f) => {
        const given = v.fields.get(f.ts);
        return given ? value(cx, given, f.type, scope) : problem(cx, v.at, `field ${f.ts} isn't given`, `write ${f.ts} in the object`);
      });
      return { t: "ctor", ctor: ctor(cx, c), args };
    }
    case "wrap": {
      const decl = cx.decls.get(v.type);
      const c = decl?.kind === "either" ? decl.cases.find((x) => x.is === v.is) : undefined;
      if (!c) return problem(cx, v.at, `${v.type} isn't a type with a ${v.is} among its plain values`, `add ${v.is} to the type, or give a value of one of its own`);
      return { t: "ctor", ctor: `${cx.types}${c.ctor}`, args: [value(cx, v.value, c.type, scope)] };
    }
    case "tuple": {
      const decl = declOf(v.k, cx.decls);
      if (decl?.kind !== "tuple") return problem(cx, v.at, "this value's type isn't one of your declared tuple types", "give the value a declared tuple type");
      if (decl.items.length !== v.items.length) return problem(cx, v.at, `${decl.name} has ${decl.items.length} element(s), given ${v.items.length}`, "write each element of the tuple");
      return { t: "ctor", ctor: `${cx.types}${decl.ctor}`, args: decl.items.map((k, i) => value(cx, v.items[i]!, k, scope)) };
    }
    case "call": {
      const name = cx.defName(v.fn);
      const sig = cx.sigs.get(v.fn);
      if (!name || !sig) return problem(cx, v.at, `\`${v.fn}\` isn't a function bend-ts translates`, "mark it for translation too, or compute the value without it");
      if (sig.params.length !== v.args.length) return problem(cx, v.at, `\`${v.fn}\` takes ${sig.params.length} argument(s), given ${v.args.length}`, "pass every argument (defaults and optional arguments aren't translated)");
      const args = v.args.map((a, i) => value(cx, a, sig.params[i]!, scope));
      if (scope.own?.fn !== v.fn) return { t: "call", fn: name, args };
      const { place, next } = scope.own;
      const others = args.filter((_, i) => i !== place);
      return { t: "call", fn: next, args: others.length ? others : [UNIT] };
    }
    case "op": {
      const op = OPS[v.op];
      if (op.args.length !== v.args.length) return problem(cx, v.at, `${v.op} takes ${op.args.length} argument(s), given ${v.args.length}`, "pass the operation each of its arguments");
      return { t: "call", fn: op.bend, args: v.args.map((a, i) => value(cx, a, op.args[i]!, scope)) };
    }
    case "list":
      return v.items.map((x) => value(cx, x, v.k, scope)).reduceRight<Expr>((tail, head) => itemBefore(head, tail), NO_ITEMS);
    case "join": {
      const list: K = { k: "array", item: v.k };
      return v.parts.reduceRight<Expr | undefined>((rest, part) => {
        if (!rest) return value(cx, part, list, scope);
        const [only, ...others] = part.v === "list" ? part.items : [];
        return only && !others.length ? itemBefore(value(cx, only, v.k, scope), rest) : baseCall(cx, "List.append", v.k, value(cx, part, list, scope), rest);
      }, undefined) ?? NO_ITEMS;
    }
    case "none":
      return ABSENT;
    case "some":
      return { t: "ctor", ctor: MAYBE.some, args: [value(cx, v.value, innerOf(v.k), scope)] };
    case "when": {
      if (!isInBase(v)) return cx.lifted ? cx.lifted.when(v, want, scope) : undefinable(cx, v.at);
      const inner = innerOf(want);
      return baseCall(cx, want.k === "maybe" ? "Maybe.or" : "Maybe.default", inner, value(cx, v.of, optionalOf(inner), scope), value(cx, v.none, want, scope));
    }
    case "bind":
      return cx.lifted ? cx.lifted.bind(v, want, scope) : undefinable(cx, v.at);
    case "cases":
      return cx.lifted ? cx.lifted.cases(v, want, scope) : undefinable(cx, v.at);
    case "lit":
      return literal(cx, v, want);
  }
};

const literal = (cx: ValueCx, v: Extract<Value, { v: "lit" }>, want: K): Expr => {
  const k = want.k === v.k.k ? want : v.k;
  if (k.k === "bool" && typeof v.value === "boolean") return { t: "lit", text: v.value ? "True{}" : "False{}" };
  const whole = k.k === "num" ? WHOLE[k.bend] : undefined;
  if (k.k === "num" && whole && typeof v.value === "number") {
    if (!Number.isSafeInteger(v.value) || v.value < whole.min || v.value > whole.max) return problem(cx, v.at, `${v.value} isn't ${whole.holds}`, "use a whole number in that range");
    return whole.write(v.value);
  }
  if (k.k === "string" && typeof v.value === "string") {
    const written = stringInBend(v.value);
    return "literal" in written ? text(written.literal) : problem(cx, v.at, `this string literal has ${JSON.stringify(written.lone).slice(1, -1)}, half of a surrogate pair, and a Bend string holds whole characters`, "write the whole character, e.g. \"\\u{1F600}\"");
  }
  return problem(cx, v.at, `a ${k.k === "num" ? k.bend : k.k} literal isn't translated yet`, "pass the value in as a parameter");
};

/** A value of type `k`, the smallest there is, to stand where no path gets but Bend asks for one. Undefined for a type with none that can be written: one of the types `around` it, or an F32. */
export const standIn = (cx: ModuleCx, k: K, at: Where, around: ReadonlySet<string> = new Set()): Value | undefined => {
  switch (k.k) {
    case "bool": return { v: "lit", k, value: false, at };
    case "string": return { v: "lit", k, value: "", at };
    case "date": return { v: "lit", k: NAT, value: 0, at };
    case "num": return k.bend === "F32" ? undefined : { v: "lit", k, value: 0, at };
    case "array": return { v: "list", k: k.item, items: [], at };
    case "maybe": return { v: "none", k, at };
    case "map": return { v: "entries", entries: [], k, at };
    case "ref": {
      const decl = around.has(k.name) ? undefined : cx.decls.get(k.name);
      const inside = new Set([...around, k.name]);
      if (decl?.kind === "either") {
        const [c] = decl.cases;
        const plain = c && standIn(cx, c.type, at, inside);
        return plain && { v: "wrap", type: k.name, is: c.is, value: plain, at };
      }
      for (const c of decl ? casesOf(decl) : []) {
        const parts = c.fields.flatMap((f) => standIn(cx, f.type, at, inside) ?? []);
        if (parts.length < c.fields.length) continue;
        return decl?.kind === "tuple" ? { v: "tuple", items: parts, k, at } : { v: "make", type: k, tag: c.tag, fields: new Map(c.fields.map((f, i) => [f.ts, parts[i]!])), at };
      }
      return undefined;
    }
  }
};

/** `scope` where variable `name` has type `k`, for {@link kindsAt}, which reads only types: the name needs no Bend variable. */
const typedAs = (scope: Scope, name: string, k: K): Scope => ({ ...scope, vars: new Map(scope.vars).set(name, { kind: "plain", bend: "", k }) });

/** What `scope` says of the types in a value. */
const kindsAt = (cx: ValueCx, scope: Scope): Kinds => ({
  variable: (name) => scope.vars.get(name)?.k,
  result: (fn) => cx.sigs.get(fn)?.ret,
  field: (of, field) => {
    const b = of.v === "var" ? scope.vars.get(of.name) : undefined;
    const part = b && partKnown(b, field);
    if (part || b?.kind === "case") return part?.field.type;
    const decl = declOf(typed(cx, of, scope), cx.decls);
    const fields = decl?.kind === "record" || decl?.kind === "tuple" ? casesOf(decl).flatMap((c) => c.fields) : [];
    return fields.find((f) => f.ts === field)?.type;
  },
  inCase: (v, tag) => {
    const taken = casesHere(casesOfType(v.type, cx.decls), undefined, v.left).filter((x) => (tag === undefined ? !v.arms.some((arm) => x.tag !== undefined && arm.tags.includes(x.tag)) : x.tag === tag));
    const held = v.on.v === "var" ? scope.vars.get(v.on.name) : undefined;
    const c = taken.find((x) => held?.kind === "case" && x.tag === held.c.tag) ?? taken[0];
    // Only types are read here, so the fields need no Bend variables.
    return kindsAt(cx, c ? { ...scope, vars: new Map([...scope.vars, [v.name, { kind: "case", k: v.type, c, binds: [] }], ...heldBy(v.name, c)]) } : scope);
  },
  naming: (name, k) => kindsAt(cx, typedAs(scope, name, k)),
});

/** The type of `v` in `scope`; undefined when it reads something that isn't there. */
export const typed = (cx: ValueCx, v: Value, scope: Scope): K | undefined => kindOf(v, kindsAt(cx, scope));

/** The scope a function or law starts in: each parameter as a Bend variable of its own name. */
export const bindParams = (cx: ValueCx, params: readonly { readonly name: string; readonly k: K }[]): { scope: Scope; params: { name: string; k: K }[] } => {
  const vars = new Map<string, Bound>();
  const made: Scope["made"] = new Map();
  const bound: { name: string; k: K }[] = [];
  for (const p of params) {
    const bend = fresh(cx, p.name, { vars, matchable: [], nexts: [], loop: undefined, made, copies: 1 });
    vars.set(p.name, { kind: "plain", bend, k: p.k });
    bound.push({ name: bend, k: p.k });
  }
  return { scope: { vars, matchable: bound.map((p) => p.name), nexts: [], loop: undefined, made, copies: 1 }, params: bound };
};
