/**
 * A map from strings, a `Record<string, V>` or a `Map<string, V>`: its values by key, its methods, and a new `Map`.
 *
 * @module
 */
import { SymbolFlags } from "typescript/async";
import type { CallExpression, Expression, NewExpression, PropertyAccessExpression } from "typescript/ast";
import { isArrowFunction, isCallExpression, isIdentifier, isParenthesizedExpression, isPropertyAccessExpression } from "typescript/ast/is";
import { optionalOf } from "@bend-bridge/core";
import type { K, Value } from "@bend-bridge/core";
import { type Advice, type Context, declOf, isGlobal, kindName, type Operand, presentTypeAt, refuseForm, type Refusal, type Scope } from "./context.ts";
import { tagWritten } from "./narrowing.ts";
import { STRING } from "./operators.ts";
import { plainOnly } from "./optional.ts";
import { bare } from "./syntax.ts";

/** The type of a map. */
export type MapKind = Extract<K, { k: "map" }>;

const OUTSIDE = "work on the Map in TypeScript, outside the proven function, and pass the result in";

/** The refusal of each method of a `Map` that has a fix of its own, by its name. */
const REFUSED_METHODS: ReadonlyMap<string, Refusal> = new Map([
  ["has", { what: "`has` on a Map", fix: "read the value and test it, e.g. `stock.get(key) !== undefined`" }],
  ["set", { what: "`set`, which changes a Map in place,", fix: "hold the values in a Record, and build a new one: `{ ...stock, [key]: value }`" }],
  ["delete", { what: "`delete`, which changes a Map in place,", fix: OUTSIDE }],
  ["clear", { what: "`clear`, which changes a Map in place,", fix: "use a new one: `new Map()`" }],
]);

/** Why method `name` of a `Map` is refused; undefined for `get`, the one that is translated. */
const noMapMethod = (name: string): Refusal | undefined => (name === "get" ? undefined : (REFUSED_METHODS.get(name) ?? { what: `\`${name}\` on a Map`, fix: OUTSIDE }));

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

/** Why `method`, called on a line of its own, is refused; undefined when it isn't a method of a `Map`, or is one that is translated. */
export const mapMethodRefusal = async (cx: Context, method: PropertyAccessExpression): Promise<Refusal | undefined> => ((await isOnMap(cx, method)) ? noMapMethod(method.name.text) : undefined);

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

/** A call of a `Map`'s `method`, on `of`, which was read before it. TypeScript always says that `get` can give undefined. */
export const mapCall = async (cx: Context, e: CallExpression, method: PropertyAccessExpression, of: Operand | undefined, scope: Scope): Promise<Value | undefined> => {
  const refused = noMapMethod(method.name.text);
  if (refused) return refuseForm(cx, e, refused);
  const map = plainOnly(cx, method.expression, of, scope);
  if (!map) return undefined;
  if (map.k.k !== "map") return cx.refuse(e, `\`${method.expression.getText()}\` is a ${kindName(map.k)}, and \`get\` reads a key of a Map`, OUTSIDE);
  const [key, ...more] = e.arguments;
  if (!key || more.length) return cx.refuse(e, `\`get\` takes one key, and it is given ${e.arguments.length}`, "write `stock.get(key)`");
  return (await valueAt(cx, e, map.value, map.k, key, scope))?.value;
};

/** `new Map()`, an empty map of the type its place expects. */
export const newMap = async (cx: Context, e: NewExpression, want: K | undefined): Promise<Value | undefined> => {
  if (!isIdentifier(e.expression) || !(await isGlobal(cx, e.expression, "Map"))) return refuseForm(cx, e, { what: `\`new ${e.expression.getText()}\``, fix: "build it in TypeScript, and pass what the function needs from it" });
  if (e.arguments?.length) return refuseForm(cx, e, { what: "`new Map` with entries", fix: "build the Map in TypeScript and pass it in, or hold the values in a Record: `{ [key]: value }`" });
  return want?.k === "map" && want.style === "map"
    ? { v: "entries", entries: [], k: want, at: cx.where(e) }
    : cx.refuse(e, "this `new Map()` isn't where a Map type is expected", "give it a type, e.g. a typed local: `const stock: Map<string, Nat> = new Map()`");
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
