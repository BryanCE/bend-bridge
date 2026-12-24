/**
 * When two values are the same data, and how a message shows one: the one rule by which a law's sides, a function's results and
 * their copies in Bend are compared.
 *
 * @module
 */
import type { Decl, K } from "@bend-bridge/core";

type Decls = ReadonlyMap<string, Decl>;

/** What `value` holds at its own key `key`: nothing where it has no such key, whatever it inherits. */
const ownAt = (value: object, key: string): unknown => (Object.hasOwn(value, key) ? Reflect.get(value, key) : undefined);

/** What JavaScript calls a value's kind: `[object Object]` for a plain object and an instance of a class of the app's, and another name for each built-in one. */
const builtinOf = (value: object): string => Object.prototype.toString.call(value);

/** Whether each of `items` has an equal one of its own among `others`. */
const pairUp = (items: readonly unknown[], others: readonly unknown[]): boolean => {
  const left = [...others];
  return items.every((x) => {
    const at = left.findIndex((y) => same(x, y));
    if (at < 0) return false;
    left.splice(at, 1);
    return true;
  });
};

/**
 * Structural equality of data: own fields, items (a hole is an undefined one), Map entries, Set members and Date times; an absent field equals an undefined one.
 * Numbers are equal when `===` says so (so -0 is 0, as the app sees it) or both are NaN. An object of another built-in class, a `RegExp` say, is equal to itself alone, since nothing here can look inside it.
 */
export function same(a: unknown, b: unknown): boolean {
  if (a === b || Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    const others: readonly unknown[] = b;
    // Not `every`, which passes over a hole.
    return a.length === b.length && !Array.from<unknown>(a).some((x, i) => !same(x, others[i]));
  }
  if (a instanceof Date && b instanceof Date) return Object.is(a.getTime(), b.getTime());
  if (a instanceof Map && b instanceof Map) return a.size === b.size && [...a].every(([key, x]) => b.has(key) && same(x, b.get(key)));
  if (a instanceof Set && b instanceof Set) return a.size === b.size && pairUp([...a], [...b]);
  if (builtinOf(a) !== "[object Object]" || builtinOf(b) !== "[object Object]") return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => same(ownAt(a, key), ownAt(b, key)));
}

/** `value`, of type `k`, with each value directly inside it, by its type, replaced by what `to` makes of it. A value that isn't of its type stays. */
const mapInside = (value: unknown, k: K, decls: Decls, to: (inner: unknown, k: K) => unknown): unknown => {
  const inFields = (fields: Extract<Decl, { kind: "record" }>["fields"]): unknown =>
    typeof value === "object" && value !== null ? { ...value, ...Object.fromEntries(fields.map((f) => [f.ts, to(ownAt(value, f.ts), f.type)])) } : value;
  switch (k.k) {
    case "maybe": return value === null || value === undefined ? value : to(value, k.inner);
    case "array": return Array.isArray(value) ? value.map((x: unknown) => to(x, k.item)) : value;
    case "map":
      if (value instanceof Map) return new Map([...value].map(([key, x]): [unknown, unknown] => [key, to(x, k.value)]));
      return typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value).map(([key, x]) => [key, to(x, k.value)])) : value;
    case "ref": {
      const d = decls.get(k.name);
      switch (d?.kind) {
        case "record": return inFields(d.fields);
        case "union": return inFields(d.cases.find((c) => typeof value === "object" && value !== null && c.tag === ownAt(value, d.tagKey))?.fields ?? []);
        case "tuple": return Array.isArray(value) ? d.items.map((item, i) => to(value[i], item)) : value;
        case "enum":
        case "either":
        case undefined: return value;
      }
    }
    case "bool":
    case "string":
    case "num":
    case "date": return value;
  }
};

/**
 * `value`, of type `k`, as the generated bindings give it back. Where `k` allows both `null` and `undefined`, Bend has one absent
 * value for the two, and the bindings read it as `null`. Everything else stays as it is.
 */
export const asBound = (value: unknown, k: K, decls: Decls): unknown =>
  k.k === "maybe" && k.style === "nullish" && value === undefined ? null : mapInside(value, k, decls, (x, inner) => asBound(x, inner, decls));

/** `value`, of type `k`, with each object that is a map as a `Map`, so a key it holds an absent value at isn't a key it lacks: the two differ to the app, and to Bend. */
const keyed = (value: unknown, k: K, decls: Decls): unknown => {
  const inside = mapInside(value, k, decls, (x, inner) => keyed(x, inner, decls));
  return k.k === "map" && k.style === "record" && typeof inside === "object" && inside !== null ? new Map(Object.entries(inside)) : inside;
};

/** Whether a value of type `k` can hold an object map with an absent value at a key. */
const hasAbsentEntries = (k: K, decls: Decls, seen: ReadonlySet<string> = new Set()): boolean => {
  const has = (inner: K): boolean => hasAbsentEntries(inner, decls, seen);
  switch (k.k) {
    case "map": return (k.style === "record" && k.value.k === "maybe") || has(k.value);
    case "maybe": return has(k.inner);
    case "array": return has(k.item);
    case "ref": {
      const d = decls.get(k.name);
      if (!d || seen.has(k.name)) return false;
      const reached = new Set(seen).add(k.name);
      const parts = d.kind === "record" ? d.fields.map((f) => f.type) : d.kind === "union" ? d.cases.flatMap((c) => c.fields.map((f) => f.type)) : d.kind === "tuple" ? d.items : [];
      return parts.some((part) => hasAbsentEntries(part, decls, reached));
    }
    case "bool":
    case "string":
    case "num":
    case "date": return false;
  }
};

/** Equality of two values of type `k`: {@link same}, where a key an object map holds an absent value at isn't a key it lacks. */
export const sameOf = (k: K, decls: Decls): ((a: unknown, b: unknown) => boolean) =>
  hasAbsentEntries(k, decls) ? (a, b) => same(keyed(a, k, decls), keyed(b, k, decls)) : same;

/** How many characters of a string, and how many items of a list or entries of an object, are written before the rest is only counted. */
type Longest = { readonly text: number; readonly items: number };

/** `v` as TypeScript would write it, with what is past `longest` counted. `__proto__` is a key only in brackets. */
const written = (v: unknown, longest: Longest): string => {
  const listed = <T>(items: readonly T[], one: (x: T) => string): string =>
    [...items.slice(0, longest.items).map(one), ...(items.length > longest.items ? [`... ${items.length - longest.items} more`] : [])].join(", ");
  const inside = (x: unknown): string => written(x, longest);
  if (v === undefined) return "undefined";
  if (typeof v === "string" && v.length > longest.text) return `${JSON.stringify(v.slice(0, longest.text))}... (${v.length} characters)`;
  if (typeof v !== "object" || v === null) return JSON.stringify(v);
  if (v instanceof Date) return `new Date(${JSON.stringify(v.toISOString())})`;
  if (v instanceof Map) return `new Map(${inside([...v])})`;
  if (Array.isArray(v)) return `[${listed<unknown>(v, inside)}]`;
  const entry = (key: string): string => `${key === "__proto__" ? '["__proto__"]' : JSON.stringify(key)}: ${inside(ownAt(v, key))}`;
  return `{ ${listed(Object.keys(v), entry)} }`;
};

/** The whole of a value as text: two values with the same text are the same data. */
export const textOf = (v: unknown): string => written(v, { text: Infinity, items: Infinity });

/** A value as a message shows it: a long string, list or object is cut short. */
export const show = (v: unknown): string => written(v, { text: 200, items: 20 });
