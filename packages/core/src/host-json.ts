/**
 * Host functions as JSON text and back, so another process can run them: the build writes the text
 * into the script that compares a function with its reading, and that script reads it back.
 *
 * JSON alone loses two things the IR has, and both are restored: a `Map` (written as its entries under
 * {@link MAP}), and a `make`'s `tag` that is there and `undefined` (JSON leaves the key out). Nothing
 * here lists the IR's other kinds, so a new kind of value or statement needs no change.
 *
 * @module
 */
import type { HostFn } from "./host-ir.ts";

/** The key a `Map`'s entries are written under. No IR object has it: names from the host source are values and Map keys, never object keys. */
const MAP = "$map";

const isRecord = (x: unknown): x is Readonly<Record<string, unknown>> => typeof x === "object" && x !== null && !Array.isArray(x);

const isEntry = (x: unknown): x is readonly [string, unknown] => Array.isArray(x) && x.length === 2 && typeof x[0] === "string";

const isHostFn = (x: unknown): x is HostFn => isRecord(x) && typeof x.id === "string" && Array.isArray(x.params) && Array.isArray(x.body);

const write = (_key: string, x: unknown): unknown => (x instanceof Map ? { [MAP]: [...x.entries()] } : x);

const read = (_key: string, x: unknown): unknown => {
  if (!isRecord(x)) return x;
  const entries = x[MAP];
  if (Array.isArray(entries) && entries.every(isEntry)) return new Map(entries);
  return x.v === "make" && !("tag" in x) ? { ...x, tag: undefined } : x;
};

/** `fns` as JSON text, for {@link hostFromJson}. */
export const hostToJson = (fns: readonly HostFn[]): string => JSON.stringify(fns, write);

/** The functions {@link hostToJson} wrote as `text`, equal to the ones it was given. Throws when `text` isn't a list of host functions. */
export function hostFromJson(text: string): readonly HostFn[] {
  const fns: unknown = JSON.parse(text, read);
  if (!Array.isArray(fns) || !fns.every(isHostFn)) throw new Error("this text isn't host functions written by hostToJson");
  return fns;
}
