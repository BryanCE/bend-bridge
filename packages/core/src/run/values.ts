/**
 * Host values as a run reads and builds them: the shapes the app's own functions take and give.
 *
 * @module
 */
import { declOf, tagLiteral, type Decl, type K } from "../ir.ts";
import { OPS, type OpName } from "../ops.ts";
import { inexact, stuck } from "./calls.ts";

/** Part `field` of an object or of an array. */
export const fieldOf = (of: unknown, field: string): unknown => (typeof of === "object" && of !== null ? Reflect.get(of, field) : stuck(`\`${field}\` is read from a value that isn't an object`));

/** Builds a value of declared type `decl` from its named fields, as the app spells it. A tuple and an `either` have no field names there. */
export function builderOf(decl: Decl, tag: string | undefined): (fields: readonly (readonly [string, unknown])[]) => unknown {
  switch (decl.kind) {
    case "union": {
      const literal = tagLiteral(decl, tag);
      return (fields) => Object.fromEntries([[decl.tagKey, literal], ...fields]);
    }
    case "record":
      return (fields) => Object.fromEntries(fields);
    case "tuple":
      return () => stuck(`${decl.name} is a tuple, and it is built by field names`);
    case "either":
      return () => stuck(`${decl.name} is one of several plain values, and it is built by field names`);
    case "enum":
      return () => tag;
  }
}

/** `result`, which `op` gave, where JavaScript computed it exactly. */
const exact = (result: unknown, op: OpName, at: string): unknown =>
  Number.isInteger(result) && !Number.isSafeInteger(result) ? inexact(`\`${op}\` gave ${String(result)}, past 2^53 - 1 (${at})`) : result;

/** What operation `op` gives for its arguments. JavaScript throws a `RangeError` where it has no answer, as `repeat` does for a count below zero: the run has no value there. */
export const applying = (op: OpName, at: string): ((given: readonly unknown[]) => unknown) => {
  const { js } = OPS[op];
  return (given) => {
    try {
      return exact(js(...given), op, at);
    } catch (error) {
      if (error instanceof RangeError) return stuck(`\`${op}\` has no answer in JavaScript: ${error.message} (${at})`);
      throw error;
    }
  };
};

/** `list` as an array; `what` names it when it isn't one. */
export const itemsOf = (list: unknown, what: string, at: string): readonly unknown[] => (Array.isArray(list) ? list : stuck(`${what} isn't an array (${at})`));

const notAMap = (at: string): string => `the value read as a map isn't one (${at})`;

/** What `map`, an object or a `Map`, holds by key, as a `Map` of its own. An object has only its own keys: `toString` isn't in `{}`. */
export const entriesOf = (map: unknown, at: string): Map<string, unknown> => {
  if (map instanceof Map) return new Map<string, unknown>(map);
  return typeof map === "object" && map !== null ? new Map<string, unknown>(Object.entries(map)) : stuck(notAMap(at));
};

/** What `map`, an object or a `Map`, has at `key`: absent where it has no such key of its own, whatever an object inherits. */
export const heldAt = (map: unknown, key: string, at: string): unknown => {
  if (map instanceof Map) {
    const held: ReadonlyMap<unknown, unknown> = map;
    return held.get(key);
  }
  if (typeof map !== "object" || map === null) return stuck(notAMap(at));
  return Object.hasOwn(map, key) ? Reflect.get(map, key) : undefined;
};

/** Whether an optional value is absent. Either spelling is, whatever the type's `style`. */
export const isAbsent = (value: unknown): boolean => value === undefined || value === null;

/** The absent value of type `k`. */
export const absentOf = (k: K): null | undefined => (k.k === "maybe" && k.style === "null" ? null : undefined);

/** Reads the tag that says which case a value of type `k` is: whether an optional is there, a union's tag key, the `typeof` of an `either`'s plain value, else (an enum or a bool) the value itself. */
export const tagReader = (k: K | undefined, decls: ReadonlyMap<string, Decl>): ((on: unknown) => string) => {
  if (k?.k === "maybe") return (on) => (isAbsent(on) ? "none" : "some");
  const decl = declOf(k, decls);
  if (decl?.kind === "either") return (on) => typeof on;
  return decl?.kind === "union" ? (on) => String(fieldOf(on, decl.tagKey)) : String;
};
