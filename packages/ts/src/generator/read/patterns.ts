/**
 * What a value is taken apart as where it arrives: one name, or each name of an object or array pattern, as a local of its own or as the part it takes.
 *
 * @module
 */
import type { ArrayBindingPattern, BindingElement, BindingName, Identifier, ObjectBindingPattern } from "typescript/ast";
import { isArrayBindingPattern, isIdentifier, isStringLiteral } from "typescript/ast/is";
import type { K, Stmt, Value } from "@bend-bridge/core";
import { bind, type Context, declOf, fieldsOfCase, hold, kindName, type Local, nameFor, NAT, type Operand, type Refusal, refuseForm, type Run, type Scope } from "./context.ts";
import { itemAt, itemNamed } from "./items.ts";
import { orElse } from "./operators.ts";
import { isOpenable } from "./optional.ts";
import { tupleIn, tupleItem } from "./tuples.ts";

/** How to write a pattern bend-ts refuses. */
const NAME_THE_VALUE = "name the value and read its fields";

/** What one element of a pattern takes, before any default it has, and the name or the object pattern it takes it `to`. */
type Part = Operand & { readonly to: Identifier | ObjectBindingPattern };

/** What `element`, at position `i` of a pattern, takes; undefined when it was refused. */
type Take = (element: BindingElement, i: number) => Part | undefined | Promise<Part | undefined>;

/** The field one element of an object pattern takes, and what it takes it `to`; or what the element is called, when it does more than that. */
const fieldNamed = ({ name, propertyName, dotDotDotToken }: BindingElement): (Pick<Part, "to"> & { readonly field: string }) | string => {
  if (dotDotDotToken) return "a rest pattern (`...others`)";
  if (!name || isArrayBindingPattern(name)) return "an array pattern inside an object pattern";
  const key = propertyName ?? name;
  return (isIdentifier(key) || isStringLiteral(key)) ? { to: name, field: key.text } : "a computed name in a pattern";
};

/** How an object pattern takes `of` apart: a field of a record for each element. */
const takeFields = (cx: Context, pattern: ObjectBindingPattern, { value: of, k: whole }: Operand): Take | undefined => {
  if (declOf(cx, whole)?.kind !== "record") return cx.refuse(pattern, `a pattern takes apart a ${kindName(whole)} here, and only a record can be`, NAME_THE_VALUE);
  const fields = fieldsOfCase(cx, whole, undefined);
  return (element) => {
    const taken = fieldNamed(element);
    if (typeof taken === "string") return cx.refuse(element, `${taken} isn't translated yet`, NAME_THE_VALUE);
    const { to, field } = taken;
    const k = fields.get(field);
    return k ? { to, k, value: { v: "field", of, field, at: cx.where(element) } } : cx.refuse(element, `${kindName(whole)} has no field ${field}`, "take a field the type declares");
  };
};

/** The name one element of an array pattern binds; or why the element is refused, when it does more than take an item or the rest of them. */
const itemNameIn = ({ name }: BindingElement): Identifier | Refusal => {
  if (!name) return { what: "a hole in an array pattern (`[, b]`)", fix: "read the item by its position, e.g. `const b = xs[1]`" };
  return isIdentifier(name) ? name : { what: "a nested pattern", fix: "name the item, test it for undefined if it can be that, and then read it" };
};

/** What the element of an array pattern that binds `name` at position `i` takes of `of`: a tuple's item there, or an array's, or every item of an array from there on (`...rest`). */
const itemTaken = (cx: Context, element: BindingElement, name: Identifier, { value: of, k }: Operand, i: number): Operand | undefined | Promise<Operand | undefined> => {
  const tuple = tupleIn(cx, k);
  if (tuple) return element.dotDotDotToken ? refuseForm(cx, element, { what: "a rest in a tuple pattern (`[a, ...rest]`)", fix: "name each item of the tuple" }) : tupleItem(cx, name, of, tuple, i);
  if (k.k !== "array") return undefined;
  const at = cx.where(element);
  const from: Value = { v: "lit", k: NAT, value: i, at };
  if (element.dotDotDotToken) return { value: { v: "slice", list: of, from, at }, k };
  const items = { list: of, item: k.item };
  // JavaScript puts the default there whether or not TypeScript says the item can be undefined.
  return element.initializer ? itemAt(cx, name, items, from) : itemNamed(cx, name, items, from);
};

/** How an array pattern takes `of` apart. */
const takeItems = (cx: Context, pattern: ArrayBindingPattern, of: Operand): Take | undefined => {
  if (of.k.k !== "array" && !tupleIn(cx, of.k)) return cx.refuse(pattern, `an array pattern takes apart a ${kindName(of.k)} here, and only an array or a tuple can be`, NAME_THE_VALUE);
  return async (element, i) => {
    const to = itemNameIn(element);
    if ("what" in to) return refuseForm(cx, element, to);
    const taken = await itemTaken(cx, element, to, of, i);
    return taken && { to, ...taken };
  };
};

/** What `element` gives its name or pattern of the `part` it takes: that, or its default where the part is `undefined`. JavaScript leaves `null` as it is, and never uses the default of a part that is always there. */
const orDefault = async (cx: Context, element: BindingElement, part: Operand, scope: Scope): Promise<Operand | undefined> => {
  const { initializer } = element;
  if (!initializer || !isOpenable(part)) return part;
  if (part.k.style !== "undefined") return cx.refuse(element, "a default in a pattern leaves null as it is", "write const x = v.field ?? d");
  const value = await orElse(cx, element, "=", part, initializer, scope);
  const k = value && (await cx.read.kindOf(cx, value, initializer, scope));
  return k && { value, k };
};

/** Binds `name` to `of`, the part of a value that a pattern gives it. */
type Binder = (cx: Context, name: Identifier, of: Operand, scope: Scope) => Promise<Run | undefined>;

/** Each name as a local of its own, which a `let` sets to its part. */
export const asLocals = (by: Local["by"]): Binder => async (cx, name, { value, k }, scope) => {
  const symbol = await cx.checker.getSymbolAtLocation(name);
  if (!symbol) return undefined;
  const bound = bind(scope, symbol, name.text, { k, by });
  return { stmts: [{ s: "let", name: bound.name, k, value, at: value.at }], scope: bound.scope };
};

/** Each name as another way to write its part, for an expression, which has no place for a `let`. */
const asParts: Binder = async (cx, name, { value, k }, scope) => {
  const symbol = await cx.checker.getSymbolAtLocation(name);
  return symbol && { stmts: [], scope: bind(scope, symbol, name.text, { k, by: "parameter", part: value }).scope };
};

/** What a pattern binds to the parts of `of`, a name at a time, in order: a default can read the names before it. */
export const takenApart = async (cx: Context, pattern: Exclude<BindingName, Identifier>, of: Operand, binds: Binder, scope: Scope): Promise<Run | undefined> => {
  const take = isArrayBindingPattern(pattern) ? takeItems(cx, pattern, of) : takeFields(cx, pattern, of);
  if (!take) return undefined;
  const out: Stmt[] = [];
  let here = scope;
  for (const [i, element] of pattern.elements.entries()) {
    const part = await take(element, i);
    const given = part && (await orDefault(cx, element, part, here));
    const bound = given && (await (isIdentifier(part.to) ? binds(cx, part.to, given, here) : takenApart(cx, part.to, given, binds, here)));
    if (!bound) return undefined;
    out.push(...bound.stmts);
    here = bound.scope;
  }
  return { stmts: out, scope: here };
};

/** A value that arrives under one name: that name, and what a pattern written in its place binds. */
const arrived = async (cx: Context, to: BindingName, k: K, by: Local["by"], binds: Binder, scope: Scope): Promise<(Run & { readonly name: string }) | undefined> => {
  if (isIdentifier(to)) {
    const symbol = await cx.checker.getSymbolAtLocation(to);
    return symbol && { ...bind(scope, symbol, to.text, { k, by }), stmts: [] };
  }
  const held = hold(scope, nameFor(k), { k, by });
  const taken = await takenApart(cx, to, { value: { v: "var", name: held.name, at: cx.where(to) }, k }, binds, held.scope);
  return taken && { ...taken, name: held.name };
};

/** A parameter of a function or a loop's item, of type `k`: its name, and a `let` for each name of a pattern written in its place. */
export const received = (cx: Context, to: BindingName, k: K, by: Local["by"], scope: Scope): Promise<(Run & { readonly name: string }) | undefined> => arrived(cx, to, k, by, asLocals(by), scope);

/** A parameter, of type `k`, of a callback that gives an expression: its name, and the scope where each name of a pattern written in its place reads as its part. */
export const receivedInPlace = (cx: Context, to: BindingName, k: K, scope: Scope): Promise<{ readonly name: string; readonly scope: Scope } | undefined> => arrived(cx, to, k, "parameter", asParts, scope);
