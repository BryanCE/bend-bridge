/**
 * Object and array literals to host values: records, union cases, maps and lists, with what each spreads. An object with one field set is the literal that spreads it.
 *
 * @module
 */
import type { ArrayLiteralExpression, Expression, ObjectLiteralElementLike, ObjectLiteralExpression, PropertyAccessExpression } from "typescript/ast";
import { isComputedPropertyName, isIdentifier, isPropertyAssignment, isSpreadElement, isStringLiteral } from "typescript/ast/is";
import { innerOf } from "@bend-bridge/core";
import type { Decl, K, Value, Where } from "@bend-bridge/core";
import { type ArrayKind, sameItems } from "./arrays.ts";
import { caseNamed } from "./constants.ts";
import { type Advice, type Context, declOf, fieldsOfCase, kindName, type Operand, sameKind, type Scope, tagsOf } from "./context.ts";
import { type Entries, entriesOf, partsIn, spreadFirst } from "./entries.ts";
import { fieldRead } from "./fields.ts";
import type { Items } from "./items.ts";
import { keyIn, type MapKind } from "./maps.ts";
import { STRING } from "./operators.ts";
import { lifted, plainOnly } from "./optional.ts";
import { setNamed } from "./sets.ts";
import { propertyIn } from "./syntax.ts";

/** The key property `p` of a map's literal sets, and the expression its value comes from. */
const keyedBy = async (cx: Context, p: ObjectLiteralElementLike, scope: Scope): Promise<{ readonly key: Value; readonly from: Expression } | undefined> => {
  const property = propertyIn(p);
  if (property) return { key: { v: "lit", k: STRING, value: property.name, at: cx.where(p) }, from: property.from };
  if (isPropertyAssignment(p)) {
    const { name, initializer: from } = p;
    if (isComputedPropertyName(name)) {
      const key = await keyIn(cx, name.expression, scope);
      return key && { key, from };
    }
    if (isIdentifier(name) || isStringLiteral(name)) return cx.refuse(p, "`__proto__: value` sets the object's prototype in JavaScript, and adds no key", 'write it as `["__proto__"]: value`');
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

/** The case of union `d` that `e` makes: the tag it writes, or the one case the value it spreads can be there. */
const caseMade = async (cx: Context, e: Expression, { spread, written }: Entries, { name, tagKey, cases }: Extract<Decl, { kind: "union" }>): Promise<{ readonly tag: string | undefined } | undefined> => {
  const own = written.get(tagKey);
  const WRITE_IT = `write the case, e.g. \`${tagKey}: ${JSON.stringify(cases[0]?.tag)}\``;
  if (own) {
    const tag = await caseNamed(cx, own);
    return tag === undefined ? cx.refuse(own, `the tag ${tagKey} must be a ${typeof cases[0]?.tag} literal`, WRITE_IT) : { tag };
  }
  if (!spread) return { tag: undefined };
  const [tag, ...others] = await tagsOf(cx, spread, tagKey);
  return tag === undefined || others.length ? cx.refuse(e, `\`${spread.getText()}\` doesn't say which case of ${name} this object is`, WRITE_IT) : { tag };
};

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
  const read = fieldRead(cx, spread, from.value, name, text, scope);
  return read && lifted(cx, { value: read, k: needed }, k).value;
};

/** A type the app declares, by its name. */
type Declared = Extract<K, { k: "ref" }>;

/** An object of `type` that `e` makes from `entries`: each field the type declares, as written there, or else read from the value it spreads. With no spread, an optional field it leaves out is absent. `valueOf` reads what is written for a field of type `k`. `read` is the value it spreads, where that is read already. */
const assembled = async (cx: Context, e: Expression, type: Declared, entries: Entries, valueOf: (written: Expression, k: K | undefined) => Promise<Value | undefined>, scope: Scope, read?: Operand): Promise<Value | undefined> => {
  const d = cx.decls.get(type.name);
  const tagKey = d?.kind === "union" ? d.tagKey : undefined;
  const which = d?.kind === "union" ? await caseMade(cx, e, entries, d) : { tag: undefined };
  if (!which) return undefined;
  const { spread, written } = entries;
  const declared = fieldsOfCase(cx, type, which.tag);
  const fields = new Map<string, Value>();
  if (spread) {
    const from = plainOnly(cx, spread, read ?? (await cx.read.operand(cx, spread, undefined, scope)), scope);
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

const UNTYPED: Advice = ["this object's type isn't one of your declared types", "give it a declared type (a return type, a parameter type, or a typed variable)"];

/** The object of `type` that `e` writes. `read` is the value it spreads, where that is read already. */
const madeAs = async (cx: Context, e: ObjectLiteralExpression, type: Declared, scope: Scope, read?: Operand): Promise<Value | undefined> => {
  const entries = entriesOf(cx, e);
  return entries && assembled(cx, e, type, entries, (written, k) => cx.read.value(cx, written, k, scope), scope, read);
};

/** Whether a `k`, which `spread` writes, has each field of `names`: as a record, or as the one case that a union's value can be there. */
const hasFields = async (cx: Context, spread: Expression, k: K, names: readonly string[]): Promise<boolean> => {
  const d = declOf(cx, k);
  if (d?.kind !== "record" && d?.kind !== "union") return false;
  const cases = d.kind === "union" ? [...(await tagsOf(cx, spread, d.tagKey))] : [undefined];
  const fields = fieldsOfCase(cx, k, cases[0]);
  return cases.length === 1 && names.every((name) => fields.has(name));
};

/** The object `e` writes where neither its place nor its structure says which type it is: one of the type of the value it spreads, where it sets only fields that has. */
const madeFromSpread = async (cx: Context, e: ObjectLiteralExpression, scope: Scope): Promise<Value | undefined> => {
  const parts = spreadFirst(e);
  if (!parts) return cx.refuse(e, ...UNTYPED);
  const read = await cx.read.operand(cx, parts.spread, undefined, scope);
  if (!read) return undefined;
  return read.k.k === "ref" && (await hasFields(cx, parts.spread, read.k, parts.names)) ? madeAs(cx, e, read.k, scope, read) : cx.refuse(e, ...UNTYPED);
};

/** An object literal. Where its place expects no type, it is of the declared type its structure equals, or else of the type of the value it spreads. */
export const made = async (cx: Context, e: ObjectLiteralExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const type = want ?? (await cx.kindLike(e));
  if (type?.k === "map") return mapOf(cx, e, type, scope);
  if (type?.k === "ref") return madeAs(cx, e, type, scope);
  return type ? cx.refuse(e, ...UNTYPED) : madeFromSpread(cx, e, scope);
};

/** What `{ ...object, field: from }` makes for a place of type `want`, where `access` is `object.field`. `valueOf` gives the field's value, for the type `k` it is declared as. */
export const withField = async (cx: Context, access: PropertyAccessExpression, from: Expression, want: K, valueOf: (k: K) => Promise<Value | undefined>, scope: Scope): Promise<Value | undefined> => {
  const { expression: object, name: { text: field } } = access;
  const type = innerOf(want);
  if (type.k !== "ref") return cx.refuse(access, `\`${access.getText()}\` is assigned here, and \`${object.getText()}\` is a ${kindName(type)}, not one of your declared types`, `build a new value: { ...${object.getText()}, ${field}: ... }`);
  const entries: Entries = { spread: object, written: new Map([[field, from]]) };
  const value = await assembled(cx, access, type, entries, async (_, k) => (k ? valueOf(k) : cx.refuse(access, `${kindName(type)} has no field ${field}`, "set a field the type declares")), scope);
  return value && lifted(cx, { value, k: type }, want).value;
};

/** The array that `...e` spreads, or the items of the local `Set` it does, with its type. `hint` is the type of the array it goes into, where that is known. */
const arrayIn = async (cx: Context, e: Expression, hint: ArrayKind | undefined, scope: Scope): Promise<{ readonly value: Value; readonly k: ArrayKind } | undefined> => {
  const set = await setNamed(cx, e, scope);
  if (set) return { value: set.list, k: { k: "array", item: set.item } };
  const read = plainOnly(cx, e, await cx.read.operand(cx, e, hint, scope), scope);
  if (!read) return undefined;
  const { value, k } = read;
  return k.k === "array" ? { value, k } : cx.refuse(e, `\`${e.getText()}\` is a ${kindName(k)}, and only an array can be spread into an array`, "spread an array, or build one in TypeScript and pass it in");
};

/** The array that `...e` puts the items of into an array of type `want`. */
const spreadIn = async (cx: Context, e: Expression, want: ArrayKind, scope: Scope): Promise<Value | undefined> => {
  const read = await arrayIn(cx, e, want, scope);
  return read && sameItems(cx, e, read, want, { joins: "spread into", mark: "..." });
};

/** The one item that `e` writes into an array of `k`s. TypeScript takes a union's value for one of its cases where it knows which it is, and Bend doesn't. */
const itemIn = async (cx: Context, e: Expression, k: K, scope: Scope): Promise<Value | undefined> => {
  const item = await cx.read.value(cx, e, k, scope);
  const own = item && (await cx.read.kindOf(cx, item, e, scope));
  if (!own || sameKind(cx, own, k)) return own && item;
  return cx.refuse(e, `\`${e.getText()}\` is a ${kindName(own)}, and it is put in a ${kindName({ k: "array", item: k })}`, `give the array the type of its items, e.g. a typed local: \`const held: ${kindName({ k: "array", item: own })} = [...]\``);
};

/** The lists that `elements` write for an array of type `want`, in order: each spread array, and each run of items between them. */
const listsIn = async (cx: Context, elements: readonly Expression[], want: ArrayKind, scope: Scope): Promise<readonly Value[] | undefined> => {
  const parts: Value[] = [];
  let run: Value[] = [];
  const endRun = (): void => {
    const [first] = run;
    if (first) parts.push({ v: "list", k: want.item, items: run, at: first.at });
    run = [];
  };
  for (const element of elements) {
    const read = isSpreadElement(element) ? await spreadIn(cx, element.expression, want, scope) : await itemIn(cx, element, want.item, scope);
    if (!read) return undefined;
    if (isSpreadElement(element)) {
      endRun();
      parts.push(read);
    } else run.push(read);
  }
  endRun();
  return parts;
};

/** The array that `e` copies, where it is `[...xs]` alone; undefined for any other literal. */
const copiedIn = ({ elements: [only, ...more] }: ArrayLiteralExpression): Expression | undefined => (only && !more.length && isSpreadElement(only) ? only.expression : undefined);

/** An array literal of type `want`. With a spread in it, it is the lists it is written from, joined. */
const listAs = async (cx: Context, e: ArrayLiteralExpression, want: ArrayKind, scope: Scope): Promise<Value | undefined> => {
  const at = cx.where(e);
  const k = want.item;
  const parts = await listsIn(cx, e.elements, want, scope);
  if (!parts) return undefined;
  return e.elements.some(isSpreadElement) ? { v: "join", k, parts, at } : { ...(parts[0] ?? { v: "list", k, items: [] }), at };
};

/** An array literal, of the type its place expects. Where that is no array, it is of the type TypeScript gives it, and a copy (`[...xs]`) is of the type `xs` is read as: TypeScript says `number` for a `Nat` that is computed, and narrows what a `filter` keeps. */
export const listOf = async (cx: Context, e: ArrayLiteralExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  if (want?.k === "array") return listAs(cx, e, want, scope);
  const from = copiedIn(e);
  if (from) {
    const copied = await arrayIn(cx, from, undefined, scope);
    return copied && { v: "join", k: copied.k.item, parts: [copied.value], at: cx.where(e) };
  }
  const type = await cx.kindLike(e);
  return type?.k === "array" ? listAs(cx, e, type, scope) : cx.refuse(e, "this array literal isn't where an array type is expected", "give it an array type, e.g. a typed local: `const events: PaymentEvent[] = [...]`");
};

/** `list`, an array of `item`s, with what `added` writes put in at one of its ends: `[...list, a, b]`, or `[a, b, ...list]`. */
export const withItems = async (cx: Context, { list, item: k }: Items, added: readonly Expression[], end: "first" | "last", at: Where, scope: Scope): Promise<Value | undefined> => {
  const lists = await listsIn(cx, added, { k: "array", item: k }, scope);
  return lists && { v: "join", k, parts: end === "last" ? [list, ...lists] : [...lists, list], at };
};
