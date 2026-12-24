/**
 * Values of block form as Bend's.
 *
 * @module
 */
import { literalOf } from "../../bend-literals.ts";
import { TRANSLATION_ALIASES } from "../../bend-libraries.ts";
import { MAYBE } from "../../cases.ts";
import type { K } from "../../ir.ts";
import { ABSENT, text } from "../../lower/terms.ts";
import { OPS } from "../../ops.ts";
import type { Exp } from "../block.ts";
import { casesIn } from "../type-of.ts";
import { choiceValue } from "./choices.ts";
import { closed, consOf, ctorIn, defined, made, NOTHING_IN, read, type Val } from "./code.ts";
import { baseCall, bendType, type Cx, problem, typeOf } from "./context.ts";
import { overValue, seriesValue, sortValue } from "./lists.ts";

type Of<E extends Exp["e"]> = Extract<Exp, { e: E }>;

/** `from`, and how many whole numbers there are from it up to but not including `to`. From 0 that is `to` itself, since Bend doesn't compute `Nat.sub(n, 0n)` for a variable `n`. */
export const span = (cx: Cx, from: Exp, to: Exp): { readonly from: Val; readonly count: Val } => {
  const [end, start] = [cx.value(cx, to), cx.value(cx, from)];
  return { from: start, count: from.e === "lit" && from.value === 0 ? end : defined(OPS["nat.sub"].bend, end, start) };
};

/** The type of the items of `list`; undefined where it is no list, which is reported as `what`. */
const itemsOf = (cx: Cx, list: Exp, what: string, fix: string): K | undefined => {
  const k = typeOf(cx, list);
  if (k?.k === "array") return k.item;
  problem(cx, list.at, what, fix);
  return undefined;
};

const HOLE = closed(text("?"));

const itemValue = (cx: Cx, e: Of<"item">): Val => {
  const k = itemsOf(cx, e.list, "the value read by position here isn't a list", "read a position of an array");
  if (!k) return HOLE;
  if (k.k === "maybe") return problem(cx, e.at, "an item that may be absent is read by position, so an absent item and a position past the end look the same", "put the optional value in a record, and make a list of those");
  return baseCall(cx, "List.get", k, cx.value(cx, e.list), cx.value(cx, e.index));
};

const sliceValue = (cx: Cx, e: Of<"slice">): Val => {
  const k = itemsOf(cx, e.list, "the value read by position here isn't a list", "read a position of an array");
  if (!k) return HOLE;
  const list = cx.value(cx, e.list);
  if (!e.to) return baseCall(cx, "List.drop", k, list, cx.value(cx, e.from));
  const { from, count } = span(cx, e.from, e.to);
  return baseCall(cx, "List.take", k, baseCall(cx, "List.drop", k, list, from), count);
};

const lookupValue = (cx: Cx, e: Of<"lookup">): Val => {
  const k = typeOf(cx, e.map);
  if (k?.k !== "map") return problem(cx, e.at, "the value read by key here isn't a map", "read a key of a map from strings");
  if (k.value.k === "maybe") return problem(cx, e.at, "a value that may be absent is read by key, so an absent value and a key the map lacks look the same", "put the optional value in a record, and make a map of those");
  return defined(`${TRANSLATION_ALIASES.maps}.Map.lookup`, closed(text(bendType(cx, k.value))), cx.value(cx, e.map), cx.value(cx, e.key));
};

/** What Base's `def`, which takes a map and nothing else, gives of the map that `e` lists. */
const listed = (cx: Cx, def: "Map.keys" | "Map.values" | "Map.size", e: Of<"listing">): Val => {
  const k = typeOf(cx, e.map);
  return k?.k === "map" ? baseCall(cx, def, k.value, cx.value(cx, e.map)) : problem(cx, e.at, `the value whose ${e.of} are listed here isn't a map`, `list the ${e.of} of a map from strings`);
};

const entriesValue = (cx: Cx, e: Of<"entries">): Val => {
  const { type } = e;
  if (type.k !== "map") return problem(cx, e.at, "the map built here is given a type that isn't a map", "give it the type of a map from strings");
  const start = e.base ? cx.value(cx, e.base) : baseCall(cx, "Map.new", type.value);
  return e.entries.reduce((map, { key, value }) => baseCall(cx, "Map.set", type.value, map, cx.value(cx, key), cx.value(cx, value)), start);
};

const countValue = (cx: Cx, e: Of<"count">): Val => {
  if (e.list.e === "listing") return listed(cx, "Map.size", e.list);
  const k = itemsOf(cx, e.list, "the value counted here isn't a list", "count the items of an array");
  return k ? baseCall(cx, "List.length", k, cx.value(cx, e.list)) : HOLE;
};

const flatValue = (cx: Cx, e: Of<"flat">): Val => {
  const k = itemsOf(cx, e.list, "the value flattened here isn't a list of lists", "flatten an array of arrays");
  if (!k) return HOLE;
  return k.k === "array" ? baseCall(cx, "List.concat", k.item, cx.value(cx, e.list)) : problem(cx, e.at, "the value flattened here isn't a list of lists", "flatten an array of arrays");
};

const reverseValue = (cx: Cx, e: Of<"reverse">): Val => {
  const k = itemsOf(cx, e.list, "the value reversed here isn't a list", "reverse an array");
  return k ? baseCall(cx, "List.reverse", k, cx.value(cx, e.list)) : HOLE;
};

const joinValue = (cx: Cx, { item, parts }: Of<"join">): Val => {
  const joined = parts.reduceRight<Val | undefined>((rest, part) => {
    if (!rest) return cx.value(cx, part);
    const [only, ...others] = part.e === "list" ? part.items : [];
    return only && !others.length ? consOf(cx.value(cx, only), rest) : baseCall(cx, "List.append", item, cx.value(cx, part), rest);
  }, undefined);
  return joined ?? NOTHING_IN;
};

const makeValue = (cx: Cx, e: Of<"make">): Val => {
  const c = casesIn(e.type, cx.module.types).get(e.tag);
  const type = bendType(cx, e.type);
  if (!c) return problem(cx, e.at, `${type} has no case ${JSON.stringify(e.tag)}`, "build a value of one of the type's own cases");
  for (const name of e.fields.keys()) if (!c.fields.some((f) => f.ts === name)) problem(cx, e.at, `${type} has no field ${name} here`, "remove the field: only declared fields cross into Bend");
  return made(ctorIn(cx.module, c), ...c.fields.map((f) => {
    const given = e.fields.get(f.ts);
    return given ? cx.value(cx, given) : problem(cx, e.at, `field ${f.ts} isn't given`, `write ${f.ts} in the object`);
  }));
};

const callValue = (cx: Cx, e: Of<"call">): Val => {
  const name = cx.module.defName(e.fn);
  const sig = cx.module.types.fns.get(e.fn);
  if (!name || !sig) return problem(cx, e.at, `\`${e.fn}\` isn't a function that is translated`, "mark it for translation too, or compute the value without it");
  if (sig.params.length !== e.args.length) return problem(cx, e.at, `\`${e.fn}\` takes ${sig.params.length} argument(s), given ${e.args.length}`, "pass every argument (defaults and optional arguments aren't translated)");
  return defined(name, ...e.args.map((arg) => cx.value(cx, arg)));
};

const fieldValue = (cx: Cx, e: Of<"field">): Val => {
  const type = typeOf(cx, e);
  const of = e.of.e === "name" ? cx.vars.get(e.of.name) : undefined;
  if (!of || !type) return problem(cx, e.at, `\`${e.field}\` is read from a value whose case isn't known`, "give the value a name, branch on its tag, and read the field inside the branch");
  return { v: "part", of, field: e.field, type, at: e.at };
};

/** `e` as a value of Bend. One that chooses, or goes through a list, runs a function of its own. `selfId` is the id of the function `e` is in. */
export const valueIn = (selfId: string) => (cx: Cx, e: Exp): Val => {
  switch (e.e) {
    case "name": {
      const of = cx.vars.get(e.name);
      return of ? read(of) : problem(cx, e.at, `\`${e.name}\` isn't a parameter or local of this function`, "use only the function's parameters and locals, and the values built from them");
    }
    case "lit": {
      const written = literalOf(e.type, e.value);
      return written.ok ? closed(written.expr) : problem(cx, e.at, written.problem, written.fix);
    }
    case "none": return closed(ABSENT);
    case "some": return made(MAYBE.some, cx.value(cx, e.value));
    case "op": return defined(OPS[e.op].bend, ...e.args.map((arg) => cx.value(cx, arg)));
    case "call": return e.fn === selfId ? cx.self(e.args.map((arg) => cx.value(cx, arg)), e.at) : callValue(cx, e);
    case "make": return makeValue(cx, e);
    case "field": return fieldValue(cx, e);
    case "do": return choiceValue(cx, e);
    case "list": return e.items.map((x) => cx.value(cx, x)).reduceRight<Val>((tail, head) => consOf(head, tail), NOTHING_IN);
    case "join": return joinValue(cx, e);
    case "over": return overValue(cx, e);
    case "sort": return sortValue(cx, e);
    case "series": return seriesValue(cx, e);
    case "count": return countValue(cx, e);
    case "reverse": return reverseValue(cx, e);
    case "flat": return flatValue(cx, e);
    case "item": return itemValue(cx, e);
    case "slice": return sliceValue(cx, e);
    case "lookup": return lookupValue(cx, e);
    case "entries": return entriesValue(cx, e);
    case "listing": return listed(cx, e.of === "keys" ? "Map.keys" : "Map.values", e);
  }
};
