/**
 * What a record has at a key. JavaScript also finds there what every object inherits, `toString` and the rest, and Bend's map has only the record's own keys. So a key that
 * isn't one of a set of literals is looked up only where `Object.hasOwn(record, key)` says that the record has it.
 *
 * @module
 */
import type { CallExpression, Expression } from "typescript/ast";
import type { Value } from "@bend-bridge/core";
import { INHERITED, tagOfType } from "../read-types.ts";
import { type Context, kindName, type KeyOf, membersAt, type Operand, ownAskedIn, type Scope } from "./context.ts";
import { hasKey, type MapKind, valueAt } from "./maps.ts";
import { plainOnly } from "./optional.ts";
import { bare } from "./syntax.ts";
import { isOwned } from "./tested.ts";

/** A record's value and its type. */
type RecordRead = { readonly value: Value; readonly k: MapKind };

/** The names `key` can be that every object inherits: those among the literals it is one of, or one of them all where it can be any string. */
const inheritedBy = async (cx: Context, key: Expression): Promise<readonly string[]> => {
  const names = (await membersAt(cx, key)).map(tagOfType);
  return names.every((name) => typeof name === "string") ? names.filter((name) => INHERITED.has(name)) : ["toString"];
};

/** Whether what `e` finds in a record at a key can only be the record's own; refused where it can be what every object inherits. */
const findsOwn = async (cx: Context, e: Expression, at: KeyOf, scope: Scope): Promise<boolean> => {
  const inherited = await inheritedBy(cx, at.key);
  if (!inherited.length || (await isOwned(cx, e, at, scope))) return true;
  const [record, key] = [at.record, at.key].map((part) => bare(part).getText());
  cx.refuse(e, `\`${bare(e).getText()}\` also finds what every object inherits, such as ${inherited.map((name) => JSON.stringify(name)).join(" and ")}`, `test with \`Object.hasOwn(${record}, ${key})\`, or use a Map`);
  return false;
};

/** The value that `e`, a `record[key]`, reads of `record`: absent where that has no such key. */
export const ownValueAt = async (cx: Context, e: Expression, record: RecordRead, at: KeyOf, scope: Scope): Promise<Operand | undefined> => {
  const read = await valueAt(cx, e, record.value, record.k, at.key, scope);
  return read && (await findsOwn(cx, e, at, scope)) ? read : undefined;
};

/** Whether `record` has a key, as `test`, a `key in record`, asks. */
export const ownKeyIn = async (cx: Context, test: Expression, record: RecordRead, at: KeyOf, scope: Scope): Promise<Value | undefined> => {
  const has = await hasKey(cx, test, record.value, record.k, at.key, scope);
  return has && (await findsOwn(cx, test, at, scope)) ? has : undefined;
};

/** `Object.hasOwn(record, key)`, as a boolean value. */
export const hasOwn = async (cx: Context, e: CallExpression, scope: Scope): Promise<Value | undefined> => {
  const asked = await ownAskedIn(cx, e);
  if (!asked) return cx.refuse(e, `\`Object.hasOwn\` takes a record and a key, and it is given ${e.arguments.length} argument(s)`, "write `Object.hasOwn(stock, key)`");
  const of = plainOnly(cx, asked.record, await cx.read.operand(cx, asked.record, undefined, scope), scope);
  if (!of) return undefined;
  const { value, k } = of;
  if (k.k === "map" && k.style === "record") return hasKey(cx, e, value, k, asked.key, scope);
  const text = bare(asked.record).getText();
  return cx.refuse(e, `\`${text}\` is a ${kindName(k)}, and \`Object.hasOwn\` is translated only of a Record<string, T>`, k.k === "map" ? `write \`${text}.has(${bare(asked.key).getText()})\`` : "test a union's tag, or a field against undefined");
};
