/**
 * A map from strings, a `Record<string, V>` or a `Map<string, V>`: its values by key, its methods, and a new `Map`. Whether a `Map` can be changed in place is in fresh.ts.
 *
 * @module
 */
import { SymbolFlags } from "typescript/async";
import type { CallExpression, Expression, NewExpression, Node, PropertyAccessExpression } from "typescript/ast";
import { isArrowFunction, isCallExpression, isIdentifier, isParenthesizedExpression, isPropertyAccessExpression } from "typescript/ast/is";
import { optionalOf } from "@bend-bridge/core";
import type { K, Value } from "@bend-bridge/core";
import { type Advice, type Context, declOf, isGlobal, kindName, type Operand, presentTypeAt, refuseForm, type Refusal, type Scope } from "./context.ts";
import { tagWritten, usedIn } from "./narrowing.ts";
import { STRING } from "./operators.ts";
import { plainOnly } from "./optional.ts";
import { bare } from "./syntax.ts";

/** The type of a map. */
export type MapKind = Extract<K, { k: "map" }>;

const OUTSIDE = "work on the Map in TypeScript, outside the proven function, and pass the result in";

/** The refusal of each method of a `Map` that has a fix of its own, by its name. */
const REFUSED_METHODS: ReadonlyMap<string, Refusal> = new Map([
  ["set", { what: "`set` used as a value", fix: "put each `set` on a line of its own, and use the Map after it" }],
  ["delete", { what: "`delete`, which changes a Map in place,", fix: OUTSIDE }],
  ["clear", { what: "`clear`, which changes a Map in place,", fix: "use a new one: `new Map()`" }],
]);

/** The methods of a `Map` that read what it has at a key. */
const BY_KEY = ["get", "has"] as const;
type ByKey = (typeof BY_KEY)[number];

/** Why method `name` of a `Map` is refused as a value. */
const noMapMethod = (name: string): Refusal => REFUSED_METHODS.get(name) ?? { what: `\`${name}\` on a Map`, fix: OUTSIDE };

/** Why method `name` of a `Map`, called on a line of its own, is refused; undefined for one that only reads. */
export const mapMethodRefusal = (name: string): Refusal | undefined => (BY_KEY.some((method) => method === name) ? undefined : noMapMethod(name));

/** The functions of `Object`'s that list what a map holds. */
const LISTINGS = ["keys", "values", "entries"] as const;
type ListingName = (typeof LISTINGS)[number];

/** The one of {@link LISTINGS} that `name` is; undefined for any other function of `Object`'s. */
export const listingNamed = (name: string | undefined): ListingName | undefined => LISTINGS.find((listing) => listing === name);

/** The methods of an array whose answer is the same whatever order its items are in. */
const IN_ANY_ORDER: ReadonlySet<string> = new Set(["some", "every", "includes"]);

/** Bend lists a map in another order than JavaScript does. */
const orderShows = (of: "keys" | "values"): Advice => ["the order of a record's keys is not translated", `use it only through .length, .some, .every or .includes, or pass the ${of} in as an array`];

const NO_PAIR: Advice = [
  "`Object.entries` gives pairs of a key and a value, and bend-ts has no type for a pair your types don't declare",
  "use `Object.keys` or `Object.values` through .length, .some, .every or .includes, or pass the entries in as an array of records",
];

/** Whether `method` is one of a `Map`'s, which may be absent. */
export const isOnMap = async (cx: Context, method: PropertyAccessExpression): Promise<boolean> => {
  const declared = await (await presentTypeAt(cx, method.expression)).getSymbol();
  return declared !== undefined && declared.id === (await cx.checker.resolveName("Map", SymbolFlags.Type))?.id;
};

/** `e` read as a key of a map. One of a set of string literals is the text of the literal it is. */
export const keyIn = async (cx: Context, e: Expression, scope: Scope): Promise<Value | undefined> => {
  const read = plainOnly(cx, e, await cx.read.operand(cx, e, STRING, scope), scope);
  if (!read) return undefined;
  if (read.k.k === "string") return read.value;
  const written = declOf(cx, read.k)?.kind === "enum" ? tagWritten(cx, e, read, STRING, scope) : undefined;
  return written ?? cx.refuse(e, `\`${bare(e).getText()}\` is a ${kindName(read.k)}, and a map's key is a string`, "use a string as the key");
};

/** The value `map`, of type `k`, has at `key`, which `read` writes: absent where it has no such key. */
export const valueAt = async (cx: Context, read: Expression, map: Value, k: MapKind, key: Expression, scope: Scope): Promise<Operand | undefined> => {
  if (k.value.k === "maybe") return cx.refuse(read, `\`${read.getText()}\` reads a value that may itself be absent, so an absent value and a missing key look the same`, "put the optional value in a record, and make a map of those");
  const at = await keyIn(cx, key, scope);
  return at && { value: { v: "lookup", map, key: at, at: cx.where(read) }, k: optionalOf(k.value) };
};

/** Whether `map`, of type `k`, has the key `key`, as `test` asks: whether the value it has there is present. */
export const hasKey = async (cx: Context, test: Expression, map: Value, k: MapKind, key: Expression, scope: Scope): Promise<Value | undefined> => {
  const read = await valueAt(cx, test, map, k, key, scope);
  return read && { v: "is", of: read.value, type: read.k, tags: ["some"], at: cx.where(test) };
};

/** `of`, which `method` is called on, as a map. */
const mapUnder = (cx: Context, e: CallExpression, method: PropertyAccessExpression, of: Operand | undefined, scope: Scope): { readonly value: Value; readonly k: MapKind } | undefined => {
  const map = plainOnly(cx, method.expression, of, scope);
  if (!map) return undefined;
  const { value, k } = map;
  return k.k === "map" ? { value, k } : cx.refuse(e, `\`${method.expression.getText()}\` is a ${kindName(k)}, and \`${method.name.text}\` is called on a Map`, OUTSIDE);
};

/** What `e`, a call of `get` or `has` on a map, gives. TypeScript always says that `get` can give undefined. Where a test around it says that the key is there, `get` gives the value that test opened. */
const readByKey = async (cx: Context, e: CallExpression, by: ByKey, { value, k }: { readonly value: Value; readonly k: MapKind }, scope: Scope): Promise<Value | undefined> => {
  const [key, ...more] = e.arguments;
  if (!key || more.length) return cx.refuse(e, `\`${by}\` takes one key, and it is given ${e.arguments.length}`, `write \`stock.${by}(key)\``);
  if (by === "has") return hasKey(cx, e, value, k, key, scope);
  const read = await valueAt(cx, e, value, k, key, scope);
  return read && usedIn(cx, scope, read.value);
};

/** A call of a `Map`'s `method` whose result is used, on `of`, which was read before it. */
export const mapCall = async (cx: Context, e: CallExpression, method: PropertyAccessExpression, of: Operand | undefined, scope: Scope): Promise<Value | undefined> => {
  const by = BY_KEY.find((name) => name === method.name.text);
  if (!by) return refuseForm(cx, e, noMapMethod(method.name.text));
  const map = mapUnder(cx, e, method, of, scope);
  return map && readByKey(cx, e, by, map, scope);
};

/** The map that `e`, a `seen.set(key, value)` on a line of its own, leaves in the place of the one that `method` is called on. */
export const mapAfterSet = async (cx: Context, e: CallExpression, method: PropertyAccessExpression, scope: Scope): Promise<Operand | undefined> => {
  const map = mapUnder(cx, e, method, await cx.read.operand(cx, method.expression, undefined, scope), scope);
  if (!map) return undefined;
  const { value: base, k } = map;
  const [key, given, ...more] = e.arguments;
  if (!key || !given || more.length) return cx.refuse(e, `\`set\` takes a key and a value, and it is given ${e.arguments.length} argument(s)`, "write `stock.set(key, value)`");
  const at = await keyIn(cx, key, scope);
  const value = at && (await cx.read.value(cx, given, k.value, scope));
  return value && { value: { v: "entries", base, entries: [{ key: at, value }], k, at: cx.where(e) }, k };
};

/** How many keys the map `map` has, as the list of them that `n` counts. */
export const keysOf = (cx: Context, n: Node, map: Value): Value => ({ v: "listing", of: "keys", map, k: STRING, at: cx.where(n) });

/** `new Map()`, an empty map of the type its place expects, or else of the one it writes. */
export const newMap = async (cx: Context, e: NewExpression, want: K | undefined): Promise<Value | undefined> => {
  if (!isIdentifier(e.expression) || !(await isGlobal(cx, e.expression, "Map"))) return refuseForm(cx, e, { what: `\`new ${e.expression.getText()}\``, fix: "build it in TypeScript, and pass what the function needs from it" });
  if (e.arguments?.length) return refuseForm(cx, e, { what: "`new Map` with entries", fix: "start an empty one, and put each entry in on a line of its own: `stock.set(key, value)`" });
  const isWritten = want?.k !== "map" && e.typeArguments !== undefined;
  const k = isWritten ? await cx.kindAt(e, e.getText()) : want;
  if (isWritten && !k) return undefined;
  return k?.k === "map" && k.style === "map"
    ? { v: "entries", entries: [], k, at: cx.where(e) }
    : cx.refuse(e, "nothing says what this `new Map()` holds", "write its types: `new Map<string, Nat>()`");
};

/** Whether what is read of `list`, an array, is the same in any order of its items: how many there are, or what a method of {@link IN_ANY_ORDER} says of them, by a callback that takes no position. */
const readInAnyOrder = (list: Expression): boolean => {
  const { parent } = list;
  if (isParenthesizedExpression(parent)) return readInAnyOrder(parent);
  if (!isPropertyAccessExpression(parent)) return false;
  if (parent.name.text === "length") return true;
  const call = parent.parent;
  if (!IN_ANY_ORDER.has(parent.name.text) || !isCallExpression(call) || call.expression !== parent) return false;
  const [callback] = call.arguments.map(bare);
  return !callback || !isArrowFunction(callback) || callback.parameters.length < 2;
};

/** `Object.keys(stock)` or `Object.values(stock)`, where its order can't show. */
export const listed = async (cx: Context, e: CallExpression, of: ListingName, scope: Scope): Promise<Value | undefined> => {
  if (of === "entries") return cx.refuse(e, ...NO_PAIR);
  if (!readInAnyOrder(e)) return cx.refuse(e, ...orderShows(of));
  const [only, ...more] = e.arguments;
  if (!only || more.length) return cx.refuse(e, `\`Object.${of}\` takes one record, and it is given ${e.arguments.length} arguments`, `write \`Object.${of}(stock)\``);
  const map = plainOnly(cx, only, await cx.read.operand(cx, only, undefined, scope), scope);
  if (!map) return undefined;
  const { value, k } = map;
  return k.k === "map" && k.style === "record"
    ? { v: "listing", of, map: value, k: of === "keys" ? STRING : k.value, at: cx.where(e) }
    : cx.refuse(only, `\`${only.getText()}\` is a ${kindName(k)}, and \`Object.${of}\` is translated only of a Record<string, T>`, "hold the values in a Record, or read the fields by name");
};
