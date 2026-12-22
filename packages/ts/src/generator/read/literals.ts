/**
 * Object and array literals to host values: records, union cases, maps and lists, with what each spreads. An object with one field set is the literal that spreads it.
 *
 * @module
 */
import type { ArrayLiteralExpression, Expression, ObjectLiteralElementLike, ObjectLiteralExpression, PropertyAccessExpression } from "typescript/ast";
import { isComputedPropertyName, isIdentifier, isPropertyAssignment, isShorthandPropertyAssignment, isSpreadAssignment, isSpreadElement, isStringLiteral } from "typescript/ast/is";
import { bendTypeOf, innerOf } from "@bend-bridge/core";
import type { K, Value } from "@bend-bridge/core";
import { textOf } from "./constants.ts";
import { type Context, declOf, fieldsOfCase, kindName, type Operand, type Scope, tagsOf } from "./context.ts";
import { fieldRead } from "./fields.ts";
import { keyIn, type MapKind } from "./maps.ts";
import { STRING } from "./operators.ts";
import { lifted, plainOnly } from "./optional.ts";

/** An object literal's parts: the value it spreads, which comes first, and each property it writes after that. */
type LiteralParts = { readonly spread: Expression | undefined; readonly properties: readonly ObjectLiteralElementLike[] };

const partsIn = (cx: Context, e: ObjectLiteralExpression): LiteralParts | undefined => {
  const [first, ...rest] = e.properties;
  const spread = first && isSpreadAssignment(first) ? first.expression : undefined;
  const properties = spread ? rest : [...e.properties];
  const late = properties.find(isSpreadAssignment);
  return late ? cx.refuse(late, `a spread ${late === rest[0] && spread ? "after another spread" : "after a field"} isn't translated yet`, "put the one spread first") : { spread, properties };
};

/** What an object literal is written from: the value it spreads, and each field it writes. */
type Entries = { readonly spread: Expression | undefined; readonly written: ReadonlyMap<string, Expression> };

export const entriesOf = (cx: Context, e: ObjectLiteralExpression): Entries | undefined => {
  const parts = partsIn(cx, e);
  if (!parts) return undefined;
  const written = new Map<string, Expression>();
  for (const p of parts.properties) {
    if (isShorthandPropertyAssignment(p) && isIdentifier(p.name)) written.set(p.name.text, p.name);
    else if (isPropertyAssignment(p) && (isIdentifier(p.name) || isStringLiteral(p.name))) written.set(p.name.text, p.initializer);
    else return cx.refuse(p, "only `field: value` entries and one spread are translated (no methods or computed keys)", "write each field as `name: value`");
  }
  return { spread: parts.spread, written };
};

/** The key property `p` of a map's literal sets, and the expression its value comes from. */
const keyedBy = async (cx: Context, p: ObjectLiteralElementLike, scope: Scope): Promise<{ readonly key: Value; readonly from: Expression } | undefined> => {
  const text = (value: string): Value => ({ v: "lit", k: STRING, value, at: cx.where(p) });
  if (isShorthandPropertyAssignment(p) && isIdentifier(p.name)) return { key: text(p.name.text), from: p.name };
  if (isPropertyAssignment(p)) {
    const { name, initializer: from } = p;
    if (isComputedPropertyName(name)) {
      const key = await keyIn(cx, name.expression, scope);
      return key && { key, from };
    }
    if (isIdentifier(name) || isStringLiteral(name))
      return name.text === "__proto__" ? cx.refuse(p, "`__proto__: value` sets the object's prototype in JavaScript, and adds no key", 'write it as `["__proto__"]: value`') : { key: text(name.text), from };
  }
  return cx.refuse(p, "only `key: value` and `[key]: value` entries and one spread are translated in a map", "write each entry as `[key]: value`");
};

/** The map that `...e` puts the entries of into an object literal of type `want`. JavaScript spreads a `Map` as an object with no entries. */
const baseIn = async (cx: Context, e: Expression, want: MapKind, scope: Scope): Promise<Value | undefined> => {
  const read = plainOnly(cx, e, await cx.read.operand(cx, e, want, scope), scope);
  if (!read) return undefined;
  const { value: base, k } = read;
  const text = e.getText();
  if (k.k !== "map" || k.style !== "record") return cx.refuse(e, `\`${text}\` is a ${k.k === "map" ? "Map" : kindName(k)}, and only a Record can be spread into a Record`, "write each entry as `[key]: value`");
  return sameKind(cx, k, want) ? base : cx.refuse(e, `\`${text}\` holds ${kindName(k.value)} values, and it is spread into a Record of ${kindName(want.value)} values`, "give both the same type of value");
};

/** An object literal where a map is expected: the map it spreads, or an empty one, with each entry it writes set in order. */
const mapOf = async (cx: Context, e: ObjectLiteralExpression, want: MapKind, scope: Scope): Promise<Value | undefined> => {
  const parts = partsIn(cx, e);
  const base = parts?.spread && (await baseIn(cx, parts.spread, want, scope));
  if (!parts || (parts.spread && !base)) return undefined;
  const entries: { readonly key: Value; readonly value: Value }[] = [];
  for (const p of parts.properties) {
    const keyed = await keyedBy(cx, p, scope);
    const set = keyed && (await cx.read.value(cx, keyed.from, want.value, scope));
    if (!set) return undefined;
    entries.push({ key: keyed.key, value: set });
  }
  return { v: "entries", entries, ...(base && { base }), k: want, at: cx.where(e) };
};

/** The case of union `type` that `e` makes: the tag it writes, or the one case the value it spreads can be there. */
const caseMade = async (cx: Context, e: Expression,{ spread, written }: Entries, type: string, tagKey: string): Promise<{ readonly tag: string | undefined } | undefined> => {
  const own = written.get(tagKey);
  if (own) {
    const tag = await textOf(cx, own);
    return tag === undefined ? cx.refuse(own, `the tag ${tagKey} must be a string literal`, `write the case, e.g. \`${tagKey}: "paid"\``) : { tag };
  }
  if (!spread) return { tag: undefined };
  const [tag, ...others] = await tagsOf(cx, spread, tagKey);
  return tag === undefined || others.length ? cx.refuse(e, `\`${spread.getText()}\` doesn't say which case of ${type} this object is`, `write the case, e.g. \`${tagKey}: "paid"\``) : { tag };
};

/** Whether two types are one type in Bend. */
const sameKind = (cx: Context, a: K, b: K): boolean => bendTypeOf(a, cx.decls) === bendTypeOf(b, cx.decls);

/** Field `name`, of type `k`, of an object that spreads `from` (written `spread`) and doesn't write the field itself. */
const supplied = async (cx: Context, spread: Expression, from: Operand, name: string, k: K, scope: Scope): Promise<Value | undefined> => {
  const WRITE_IT = "write the field in the literal";
  const text = spread.getText();
  const d = declOf(cx, from.k);
  const cases = d?.kind === "union" ? await tagsOf(cx, spread, d.tagKey) : new Set([undefined]);
  const kinds = [...cases].map((tag) => fieldsOfCase(cx, from.k, tag).get(name));
  if (!kinds.length || kinds.includes(undefined)) return cx.refuse(spread, `\`${text}\` has no field ${name}, and this object needs it`, WRITE_IT);
  // A field that is plain in every case is one that is present, where this object's is optional.
  const needed = kinds.some((x) => x?.k === "maybe") ? k : innerOf(k);
  const other = kinds.find((x) => x && !sameKind(cx, x, needed));
  if (other) return cx.refuse(spread, `\`${text}\` has a ${kindName(other)} as its ${name}, and this object needs a ${kindName(k)}`, WRITE_IT);
  const read = fieldRead(cx, spread, from.value, name, `${text}.${name}`, scope);
  return read && lifted({ value: read, k: needed }, k).value;
};

/** An object of `type` that `e` makes from `entries`: each field the type declares, as written there, or else read from the value it spreads. With no spread, an optional field it leaves out is absent. `valueOf` reads what is written for a field of type `k`. */
const assembled = async (cx: Context, e: Expression, type: Extract<K, { k: "ref" }>, entries: Entries, valueOf: (written: Expression, k: K | undefined) => Promise<Value | undefined>, scope: Scope): Promise<Value | undefined> => {
  const d = cx.decls.get(type.name);
  const tagKey = d?.kind === "union" ? d.tagKey : undefined;
  const which = tagKey === undefined ? { tag: undefined } : await caseMade(cx, e, entries, type.name, tagKey);
  if (!which) return undefined;
  const { spread, written } = entries;
  const declared = fieldsOfCase(cx, type, which.tag);
  const fields = new Map<string, Value>();
  if (spread) {
    const from = plainOnly(cx, spread, await cx.read.operand(cx, spread, undefined, scope), scope);
    if (!from) return undefined;
    for (const [name, k] of declared) {
      if (written.has(name)) continue;
      const v = await supplied(cx, spread, from, name, k, scope);
      if (!v) return undefined;
      fields.set(name, v);
    }
  }
  for (const [name, init] of written) {
    if (name === tagKey) continue;
    const v = await valueOf(init, declared.get(name));
    if (!v) return undefined;
    fields.set(name, v);
  }
  const at = cx.where(e);
  for (const [name, k] of declared) if (!fields.has(name) && k.k === "maybe" && k.style !== "null") fields.set(name, { v: "none", k, at });
  return { v: "make", type, tag: which.tag, fields, at };
};

/** An object literal. Where its place expects no type, it is of the declared type its structure equals. */
export const made = async (cx: Context, e: ObjectLiteralExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const type = want ?? (await cx.kindLike(e));
  if (type?.k === "map") return mapOf(cx, e, type, scope);
  if (type?.k !== "ref") return cx.refuse(e, "this object's type isn't one of your declared types", "give it a declared type (a return type, a parameter type, or a typed variable)");
  const entries = entriesOf(cx, e);
  return entries && assembled(cx, e, type, entries, (written, k) => cx.read.value(cx, written, k, scope), scope);
};

/** What `{ ...object, field: from }` makes for a place of type `want`, where `access` is `object.field`. `valueOf` gives the field's value, for the type `k` it is declared as. */
export const withField = async (cx: Context, access: PropertyAccessExpression, from: Expression, want: K, valueOf: (k: K) => Promise<Value | undefined>, scope: Scope): Promise<Value | undefined> => {
  const { expression: object, name: { text: field } } = access;
  const type = innerOf(want);
  if (type.k !== "ref") return cx.refuse(access, `\`${access.getText()}\` is assigned here, and \`${object.getText()}\` is a ${kindName(type)}, not one of your declared types`, `build a new value: { ...${object.getText()}, ${field}: ... }`);
  const entries: Entries = { spread: object, written: new Map([[field, from]]) };
  const value = await assembled(cx, access, type, entries, async (_, k) => (k ? valueOf(k) : cx.refuse(access, `${kindName(type)} has no field ${field}`, "set a field the type declares")), scope);
  return value && lifted({ value, k: type }, want).value;
};

/** The array that `...e` puts the items of into an array literal of type `want`. */
const spreadIn = async (cx: Context, e: Expression, want: Extract<K, { k: "array" }>, scope: Scope): Promise<Value | undefined> => {
  const read = plainOnly(cx, e, await cx.read.operand(cx, e, want, scope), scope);
  if (!read) return undefined;
  const text = e.getText();
  if (read.k.k !== "array") return cx.refuse(e, `\`${text}\` is a ${kindName(read.k)}, and only an array can be spread into an array`, "spread an array, or build one in TypeScript and pass it in");
  return sameKind(cx, read.k, want) ? read.value : cx.refuse(e, `\`${text}\` is a ${kindName(read.k)}, and it is spread into a ${kindName(want)}`, `make each item a ${kindName(want.item)} first, e.g. \`...${text}.map((x) => x)\``);
};

/** An array literal, read as a list of the item type its place expects. With a spread in it, it is the lists it is written from joined in order: each spread array, and each run of items between them. */
export const listOf = async (cx: Context, e: ArrayLiteralExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  if (want?.k !== "array") return cx.refuse(e, "this array literal isn't where an array type is expected", "give it an array type, e.g. a typed local: `const events: PaymentEvent[] = [...]`");
  const k = want.item;
  const parts: Value[] = [];
  let run: Value[] = [];
  const endRun = (): void => {
    const [first] = run;
    if (first) parts.push({ v: "list", k, items: run, at: first.at });
    run = [];
  };
  for (const element of e.elements) {
    const read = isSpreadElement(element) ? await spreadIn(cx, element.expression, want, scope) : await cx.read.value(cx, element, k, scope);
    if (!read) return undefined;
    if (isSpreadElement(element)) {
      endRun();
      parts.push(read);
    } else run.push(read);
  }
  const at = cx.where(e);
  if (!parts.length) return { v: "list", k, items: run, at };
  endRun();
  return { v: "join", k, parts, at };
};
