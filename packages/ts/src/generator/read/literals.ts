/**
 * Object and array literals, and `Object.assign`, to host values: records, union cases, maps and lists, with what each spreads. An object with one field set is the literal that spreads it.
 *
 * @module
 */
import { IndexKind } from "typescript/async";
import type { Type } from "typescript/async";
import type { ArrayLiteralExpression, CallExpression, Expression, Node, ObjectLiteralElementLike, PropertyAccessExpression } from "typescript/ast";
import { isCallExpression, isComputedPropertyName, isIdentifier, isObjectLiteralExpression, isPropertyAssignment, isSourceFile, isSpreadElement, isStringLiteral, isVariableDeclaration } from "typescript/ast/is";
import { innerOf } from "@bend-bridge/core";
import type { Decl, K, Value, Where } from "@bend-bridge/core";
import { type ArrayKind, arraySpread, type End, listsIn, type SpreadReader } from "./arrays.ts";
import { caseNamed } from "./constants.ts";
import { type Advice, type Context, declOf, fieldsOfCase, kindName, NAT, type Operand, sameKind, type Scope, tagsOf } from "./context.ts";
import { type Entries, entriesOf, type ObjectWritten, partsIn, spreadFirst } from "./entries.ts";
import { fieldRead } from "./fields.ts";
import type { Items } from "./items.ts";
import { keyIn, type MapKind } from "./maps.ts";
import { readOnce } from "./narrowing.ts";
import { STRING } from "./operators.ts";
import { lifted, plainOnly } from "./optional.ts";
import { newSetIn, setItems, setNamed } from "./sets.ts";
import { bare, propertyIn } from "./syntax.ts";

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

/** An object literal where a map is expected: the map it spreads, or an empty one, with each entry it writes set in order. `Object.assign` sets each key by assignment, and that of `__proto__` adds none. */
const mapOf = async (cx: Context, e: ObjectWritten, want: MapKind, scope: Scope): Promise<Value | undefined> => {
  if (isCallExpression(e)) return cx.refuse(e, "`Object.assign` drops the key `__proto__` of a Record, where a spread keeps it", "write the spread: `{ ...stock, [key]: value }`");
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
  const left = [...declared].filter(([name]) => !written.has(name));
  const at = cx.where(e);
  /** The object, where `taken` has each field it is given and doesn't write. */
  const madeWith = async (taken: ReadonlyMap<string, Value>): Promise<Value | undefined> => {
    const fields = new Map(taken);
    for (const [name, init] of written) {
      if (name === tagKey) continue;
      const v = await valueOf(init, declared.get(name));
      if (!v) return undefined;
      fields.set(name, v);
    }
    for (const [name, k] of left) if (!fields.has(name) && k.k === "maybe" && k.style !== "null") fields.set(name, { v: "none", k, at });
    return { v: "make", type, tag: which.tag, fields, at };
  };
  if (!spread) return madeWith(new Map());
  const from = plainOnly(cx, spread, read ?? (await cx.read.operand(cx, spread, undefined, scope)), scope);
  if (!from) return undefined;
  const madeFrom = async (once: Operand, inside: Scope): Promise<Value | undefined> => {
    const taken = new Map<string, Value>();
    for (const [name, k] of left) {
      const v = await supplied(cx, spread, once, name, k, inside);
      if (!v) return undefined;
      taken.set(name, v);
    }
    return madeWith(taken);
  };
  return left.length === 1 ? madeFrom(from, scope) : readOnce(at, from, scope, madeFrom);
};

const UNTYPED: Advice = ["this object's type isn't one of your declared types", "give it a declared type (a return type, a parameter type, or a typed variable)"];

/** The object of `type` that `e` writes. `read` is the value it spreads, where that is read already. */
const madeAs = async (cx: Context, e: ObjectWritten, type: Declared, scope: Scope, read?: Operand): Promise<Value | undefined> => {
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
const madeFromSpread = async (cx: Context, e: ObjectWritten, scope: Scope): Promise<Value | undefined> => {
  const parts = spreadFirst(e);
  if (!parts) return cx.refuse(e, ...UNTYPED);
  const read = await cx.read.operand(cx, parts.spread, undefined, scope);
  if (!read) return undefined;
  return read.k.k === "ref" && (await hasFields(cx, parts.spread, read.k, parts.names)) ? madeAs(cx, e, read.k, scope, read) : cx.refuse(e, ...UNTYPED);
};

/** The new object `e` writes. Where its place expects no type, it is of the declared type its structure equals, or else of the type of the value it spreads. */
export const made = async (cx: Context, e: ObjectWritten, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const type = want ?? (await cx.kindLike(e));
  if (type?.k === "map") return mapOf(cx, e, type, scope);
  if (type?.k === "ref") return madeAs(cx, e, type, scope);
  return type ? cx.refuse(e, ...UNTYPED) : madeFromSpread(cx, e, scope);
};

/** `Object.assign({}, a, b)`, the object that `{ ...a, ...b }` writes. Any other first argument is an object that the call changes. */
export const merged = async (cx: Context, e: CallExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const [into] = e.arguments;
  const target = into && bare(into);
  return target && isObjectLiteralExpression(target) && !target.properties.length
    ? made(cx, e, want, scope)
    : cx.refuse(e, `\`Object.assign\` changes ${target ? `\`${target.getText()}\`` : "its first argument"} in place`, "start from a new object, `Object.assign({}, a, { field: value })`, or write the spread: `{ ...a, field: value }`");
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

/** What `...e` spreads ({@link arraySpread}), or the items of the `Set` it does: one that a local holds, or a new one. */
export const spreadOf: SpreadReader = async (cx, e, hint, scope) => {
  const made = await newSetIn(cx, e);
  const set = made ? await setItems(cx, made, scope) : await setNamed(cx, e, scope);
  if (set) return { value: set.list, k: { k: "array", item: set.item } };
  return made ? undefined : arraySpread(cx, e, hint, scope);
};

/** The array that `e` copies, where it is `[...xs]` alone; undefined for any other literal. */
const copiedIn = ({ elements: [only, ...more] }: ArrayLiteralExpression): Expression | undefined => (only && !more.length && isSpreadElement(only) ? only.expression : undefined);

/** An array literal of type `want`. With a spread in it, it is the lists it is written from, joined. */
const listAs = async (cx: Context, e: ArrayLiteralExpression, want: ArrayKind, scope: Scope): Promise<Value | undefined> => {
  const at = cx.where(e);
  const k = want.item;
  const parts = await listsIn(cx, e.elements, want, scope, spreadOf);
  if (!parts) return undefined;
  return e.elements.some(isSpreadElement) ? { v: "join", k, parts, at } : { ...(parts[0] ?? { v: "list", k, items: [] }), at };
};

/**
 * The type of the items of `e`, the literal of an `as const` list that nothing gives a type: the set of its texts where it has only those, as TypeScript
 * has it, and else the type of the items as they are written, where a number is a Nat until one of them is of another type.
 */
const constItem = async (cx: Context, e: ArrayLiteralExpression, list: Type, scope: Scope): Promise<K | undefined> => {
  const kinds: K[] = [];
  for (const element of e.elements) {
    const item = await cx.read.operand(cx, element, undefined, scope);
    if (!item) return undefined;
    kinds.push(item.k);
  }
  const texts = kinds.every(({ k }) => k === "string") ? await cx.checker.getIndexTypeOfType(list, IndexKind.Number) : undefined;
  if (!texts) return kinds.find((k) => !sameKind(cx, k, NAT)) ?? kinds[0];
  let declared: Node = e;
  while (!isVariableDeclaration(declared) && !isSourceFile(declared)) declared = declared.parent;
  const owner = isVariableDeclaration(declared) ? declared.name.getText() : "list";
  return cx.kindOfType(texts, `${cx.where(e)} the items of ${owner}`, `const ${owner}`, { owner, part: "item" });
};

/** An array literal, of the type its place expects. Where that is no array, it is of the type TypeScript gives it, and a copy (`[...xs]`) is of the type `xs` is read as: TypeScript says `number` for a `Nat` that is computed, and narrows what a `filter` keeps. One that is `as const` is a list of what it writes. */
export const listOf = async (cx: Context, e: ArrayLiteralExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  if (want?.k === "array") return listAs(cx, e, want, scope);
  const from = copiedIn(e);
  if (from) {
    const copied = await spreadOf(cx, from, undefined, scope);
    return copied && { v: "join", k: copied.k.item, parts: [copied.value], at: cx.where(e) };
  }
  const type = await cx.kindLike(e);
  if (type?.k === "array") return listAs(cx, e, type, scope);
  const list = await cx.checker.getTypeAtLocation(e);
  if (list.isTupleType() && e.elements.length && !e.elements.some(isSpreadElement)) {
    const item = await constItem(cx, e, list, scope);
    return item && listAs(cx, e, { k: "array", item }, scope);
  }
  return cx.refuse(e, "this array literal isn't where an array type is expected", "give it an array type, e.g. a typed local: `const events: PaymentEvent[] = [...]`");
};

/** `list`, an array of `item`s, with what `added` writes put in at one of its ends: `[...list, a, b]`, or `[a, b, ...list]`. */
export const withItems = async (cx: Context, { list, item: k }: Items, added: readonly Expression[], end: End, at: Where, scope: Scope): Promise<Value | undefined> => {
  const lists = await listsIn(cx, added, { k: "array", item: k }, scope, spreadOf);
  return lists && { v: "join", k, parts: end === "last" ? [list, ...lists] : [...lists, list], at };
};
