/**
 * The rules of block form for values: what is inside each one has the type that goes there, and it names only what there is.
 *
 * @module
 */
import type { Where } from "../host-ir.ts";
import { BOOL, declOf, type K, NAT, STRING, U32_MAX } from "../ir.ts";
import type { Binder, Exp, Name, Term } from "./block.ts";
import { casesIn, opOf, sameType, type Scope, typeFrom, typeText } from "./type-of.ts";

/** One walk of a function or a law. */
export type Checking = {
  /** What can be read here. */
  readonly scope: Scope;
  /** Every name bound so far, whether or not it can be read here. */
  readonly bound: ReadonlySet<Name>;
  readonly fault: (what: string, at: Where) => void;
  /** Checks `body`, which gives a `ret` to the value it is in, and sees `binders`. */
  readonly body: (body: Term, ret: K, binders: readonly Binder[], at: Where) => void;
};

/** Checks `e`, and that it is a `type`; `what` names its place. The type `e` has, where that is known. */
export const checkAs = (cx: Checking, e: Exp, type: K | undefined, what: string): K | undefined => {
  const has = checkValue(cx, e);
  if (has && type && !sameType(has, type)) cx.fault(`${what} is a ${typeText(has)}, where a ${typeText(type)} goes`, e.at);
  return has;
};

/** Checks each of `given` against the type in its place in `wanted`; `to` names what they are given to. */
export const checkAllAs = (cx: Checking, given: readonly Exp[], wanted: readonly K[], to: string, at: Where): void => {
  if (given.length !== wanted.length) cx.fault(`${to} takes ${wanted.length} value(s), and is given ${given.length}`, at);
  given.forEach((e, i) => checkAs(cx, e, wanted[i], `value ${i + 1} given to ${to}`));
};

/** Whether `binder` is bound as the type `holds` it holds here. */
export const checkBinder = (cx: Checking, binder: Binder, holds: K | undefined, at: Where): void => {
  if (holds && !sameType(binder.type, holds)) cx.fault(`\`${binder.name}\` is bound as a ${typeText(binder.type)}, and holds a ${typeText(holds)}`, at);
};

/** Checks the list `list`. The type of its items, where that is known. */
export const checkItems = (cx: Checking, list: Exp): { readonly list: K; readonly item: K } | undefined => {
  const type = checkValue(cx, list);
  if (type?.k === "array") return { list: type, item: type.item };
  if (type) cx.fault(`a ${typeText(type)} is used as a list`, list.at);
  return undefined;
};

/** Checks the map `map`. The type of its values, where that is known. */
const checkMap = (cx: Checking, map: Exp): { readonly map: K; readonly value: K } | undefined => {
  const type = checkValue(cx, map);
  if (type?.k === "map") return { map: type, value: type.value };
  if (type) cx.fault(`a ${typeText(type)} is used as a map`, map.at);
  return undefined;
};

/** Whether `value` is written as a value of type `k` is. */
const fits = (k: K, value: string | number | boolean): boolean => {
  switch (k.k) {
    case "bool": return typeof value === "boolean";
    case "string": return typeof value === "string";
    case "date": return Number.isInteger(value) && Number(value) >= 0;
    case "num":
      if (typeof value !== "number") return false;
      return k.bend === "F32" || (Number.isInteger(value) && (k.bend === "Int" || (value >= 0 && (k.bend === "Nat" || value <= U32_MAX))));
    case "array":
    case "maybe":
    case "map":
    case "ref": return false;
  }
};

const checkMake = (cx: Checking, e: Extract<Exp, { e: "make" }>): void => {
  const whole = `${typeText(e.type)}${e.tag === undefined ? "" : ` case \`${e.tag}\``}`;
  const made = declOf(e.type, cx.scope.types.decls) && casesIn(e.type, cx.scope.types).get(e.tag);
  if (!made) cx.fault(`${whole} isn't a declared type, or one of its cases`, e.at);
  for (const [name, value] of e.fields) {
    const field = made?.fields.find((f) => f.ts === name);
    if (made && !field) cx.fault(`${whole} has no field \`${name}\``, e.at);
    checkAs(cx, value, field?.type, `field \`${name}\` of ${whole}`);
  }
  for (const { ts } of made?.fields ?? []) if (!e.fields.has(ts)) cx.fault(`${whole} is made without its field \`${ts}\``, e.at);
};

const checkCall = (cx: Checking, e: Extract<Exp, { e: "op" | "call" }>): void => {
  const [name, wanted] = e.e === "op" ? [e.op, opOf(e.op)?.args] : [e.fn, cx.scope.types.fns.get(e.fn)?.params];
  if (wanted) return checkAllAs(cx, e.args, wanted, `\`${name}\``, e.at);
  cx.fault(`there is no ${e.e === "op" ? "operation" : "function"} \`${name}\``, e.at);
  for (const arg of e.args) checkValue(cx, arg);
};

const checkOver = (cx: Checking, e: Extract<Exp, { e: "over" }>): void => {
  checkBinder(cx, e.item, checkItems(cx, e.list)?.item, e.at);
  if (e.index) checkBinder(cx, e.index, NAT, e.at);
  if (e.how !== "map" && !sameType(e.to, BOOL)) cx.fault(`the body of a \`${e.how}\` gives a ${typeText(e.to)}, where a bool goes`, e.at);
  cx.body(e.body, e.to, e.index ? [e.item, e.index] : [e.item], e.at);
};

const checkSort = (cx: Checking, e: Extract<Exp, { e: "sort" }>): void => {
  const item = checkItems(cx, e.list)?.item;
  checkBinder(cx, e.first, item, e.at);
  checkBinder(cx, e.second, item, e.at);
  cx.body(e.body, BOOL, [e.first, e.second], e.at);
};

const checkEntries = (cx: Checking, e: Extract<Exp, { e: "entries" }>): void => {
  if (e.type.k !== "map") cx.fault(`a map is made as a ${typeText(e.type)}`, e.at);
  const type = e.type.k === "map" ? e.type : undefined;
  if (e.base) checkAs(cx, e.base, type, "the map added to");
  for (const { key, value } of e.entries) {
    checkAs(cx, key, STRING, "a key");
    checkAs(cx, value, type?.value, "a value of a map");
  }
};

/** Checks each value and body inside `e`. The type of the one its own type is worked out from, where there is one (`typedBy`). */
const checkInside = (cx: Checking, e: Exp): K | undefined => {
  switch (e.e) {
    case "name":
      if (!cx.scope.names.has(e.name)) cx.fault(cx.bound.has(e.name) ? `\`${e.name}\` is read outside the code that sees it` : `\`${e.name}\` is read, and nothing binds it`, e.at);
      return undefined;
    case "lit":
      if (!fits(e.type, e.value)) cx.fault(`${JSON.stringify(e.value)} is written as a ${typeText(e.type)}`, e.at);
      return undefined;
    case "op":
    case "call": checkCall(cx, e); return undefined;
    case "make": checkMake(cx, e); return undefined;
    case "field": return checkValue(cx, e.of);
    case "none":
    case "some":
      if (e.type.k !== "maybe") cx.fault(`a value that ${e.e === "none" ? "is absent" : "may be absent"} is made as a ${typeText(e.type)}`, e.at);
      if (e.e === "some") checkAs(cx, e.value, e.type.k === "maybe" ? e.type.inner : undefined, "the value present");
      return undefined;
    case "do": cx.body(e.body, e.type, [], e.at); return undefined;
    case "list": for (const x of e.items) checkAs(cx, x, e.item, "an item of a list"); return undefined;
    case "join": for (const x of e.parts) checkAs(cx, x, { k: "array", item: e.item }, "a list joined to others"); return undefined;
    case "over": checkOver(cx, e); return undefined;
    case "count": checkItems(cx, e.list); return undefined;
    case "sort": checkSort(cx, e); return undefined;
    case "series":
      checkAs(cx, e.count, NAT, "a count");
      if (e.index) checkBinder(cx, e.index, NAT, e.at);
      cx.body(e.body, e.to, e.index ? [e.index] : [], e.at);
      return undefined;
    case "reverse": return checkItems(cx, e.list)?.list;
    case "flat": {
      const lists = checkItems(cx, e.list);
      if (lists && lists.item.k !== "array") cx.fault(`a list of ${typeText(lists.item)} is used as a list of lists`, e.at);
      return lists?.list;
    }
    case "item": {
      const items = checkItems(cx, e.list);
      checkAs(cx, e.index, NAT, "a position");
      return items?.list;
    }
    case "slice": {
      const items = checkItems(cx, e.list);
      checkAs(cx, e.from, NAT, "a position");
      if (e.to) checkAs(cx, e.to, NAT, "a position");
      return items?.list;
    }
    case "lookup": {
      const map = checkMap(cx, e.map);
      checkAs(cx, e.key, STRING, "a key");
      return map?.map;
    }
    case "entries": checkEntries(cx, e); return undefined;
    case "listing": {
      const map = checkMap(cx, e.map);
      const holds = e.of === "keys" ? STRING : map?.value;
      if (holds && !sameType(e.item, holds)) cx.fault(`the ${e.of} of a map are listed as ${typeText(e.item)}, and are ${typeText(holds)}`, e.at);
      return undefined;
    }
  }
};

/** Checks `e` and all that is inside it. Its type, where that is known. */
export const checkValue = (cx: Checking, e: Exp): K | undefined => {
  const inner = checkInside(cx, e);
  const type = typeFrom(e, inner, cx.scope);
  if (e.e === "field" && inner && !type) cx.fault(`\`${e.field}\` is read from ${e.of.e === "name" ? `\`${e.of.name}\`, ` : ""}a ${typeText(inner)}, and not every case it can be has that field, of one type`, e.at);
  return type;
};
