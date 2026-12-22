/**
 * An array's methods, its items by position (and a tuple's), and the arrays a loop goes over.
 *
 * @module
 */
import { TypeFlags } from "typescript/async";
import { ModifierFlags, getCombinedModifierFlags } from "typescript/ast";
import type { ArrowFunction, BindingName, CallExpression, ElementAccessExpression,Expression, Identifier, Node, PropertyAccessExpression } from "typescript/ast";
import { isArrayLiteralExpression, isArrowFunction, isElementAccessExpression, isIdentifier, isNumericLiteral, isObjectLiteralExpression, isPropertyAccessExpression, isSourceFile } from "typescript/ast/is";
import { innerOf, optionalOf } from "@bend-bridge/core";
import type { K, Stmt, Value, Where } from "@bend-bridge/core";
import { textOf } from "./constants.ts";
import { type Advice, bind, type Context, declOf, hold, kindName, type Local, membersAt, nameFor, nameIn, NAT, type Operand, presentTypeAt, refuseForm, type Refusal, sameKind, type Scope } from "./context.ts";
import { reversalSeen } from "./fresh.ts";
import { valueAt } from "./maps.ts";
import { comparing, noComparison, noLiteral, pickedBy, related, unlike } from "./operators.ts";
import { openedIn, sameRead } from "./narrowing.ts";
import { forPlace, lifted, natIn, noneOf, plainOnly, widened } from "./optional.ts";
import { textsJoined } from "./strings.ts";
import { bare, methodIn, negativeIn, objectIn, returnedBy } from "./syntax.ts";
import { tupleIn, tupleIndexed } from "./tuples.ts";

/** The array methods that read as an `over` of the same name. */
type CallbackMethod = "some" | "every" | "filter" | "find" | "findIndex" | "map";

/** The array methods that take positions. */
type PositionMethod = "at" | "slice";

/** How a method's callback is written: the `most` parameters it can take before the array itself, and the fix for one that is written any other way. */
type CallbackForm = { readonly most: number; readonly fix: string };

const ITEM_CALLBACK: CallbackForm = { most: 2, fix: "write the callback as (x) => <expression>" };

const REDUCER: CallbackForm = { most: 3, fix: "write the callback as (acc, x) => <expression>" };

export const ROUND: CallbackForm = { most: 2, fix: "write a for...of loop" };

const WHOLE_POSITIONS = "pass whole-number positions that are not negative";

export const PASS_RESULT = "compute it outside the proven function and pass the result in";

/** JavaScript appends an argument of `concat` that isn't an array as one item. */
const SINGLE_ITEM: Refusal = { what: "concat with a single item", fix: "wrap it: a.concat([x])" };

const NO_ITEM = "a callback that doesn't take the item";

const NO_PLAIN_NAME = "a callback parameter that isn't a plain name";

/** The arrow function that `e`, an array method's callback, writes; or why the callback is refused, when it isn't one of the `form` its method takes. */
const arrowIn = (e: Expression, { most, fix }: CallbackForm): ArrowFunction | Refusal => {
  const written = bare(e);
  if (isIdentifier(written) || isPropertyAccessExpression(written)) return { what: `a function passed by name (\`${written.getText()}\`)`, fix };
  if (!isArrowFunction(written)) return { what: "a callback that isn't an arrow function", fix };
  if ((getCombinedModifierFlags(written) & ModifierFlags.Async) !== 0) return { what: "an async callback", fix };
  return written.parameters.length > most ? { what: "a callback that takes the array itself", fix: "read the array by its own name" } : written;
};

/** What `e`, the callback of a `forEach`, names or takes apart as its item, what it names the item's position, if it takes that, and the body it runs for each; or why the callback is refused. */
export const roundIn = (e: Expression): { readonly item: BindingName; readonly index: Identifier | undefined; readonly body: ArrowFunction["body"] } | Refusal => {
  const { fix } = ROUND;
  const written = arrowIn(e, ROUND);
  if ("what" in written) return written;
  if (written.parameters.some((p) => p.dotDotDotToken !== undefined || p.questionToken !== undefined || p.initializer !== undefined)) return { what: "a callback parameter that is optional, or takes the rest of them,", fix };
  const [item, index] = written.parameters.map((p) => p.name);
  if (!item) return { what: NO_ITEM, fix };
  return index && !isIdentifier(index) ? { what: NO_PLAIN_NAME, fix } : { item, index, body: written.body };
};

/** What an array method's callback names its parameters, and the expression it gives for them; or why the callback is refused, when it isn't one of the `form` the method takes. */
const callbackIn = (e: Expression, form: CallbackForm): { readonly names: readonly Identifier[]; readonly gives: Expression } | Refusal => {
  const { fix } = form;
  const written = arrowIn(e, form);
  if ("what" in written) return written;
  const names: Identifier[] = [];
  for (const { name, dotDotDotToken, questionToken, initializer } of written.parameters) {
    if (!isIdentifier(name) || dotDotDotToken || questionToken || initializer) return { what: NO_PLAIN_NAME, fix };
    names.push(name);
  }
  const gives = returnedBy(written);
  return gives ? { names, gives } : { what: "a callback with more than a `return` in its body", fix };
};

/** Callback parameter `name`, of type `k`, as a variable of its own. */
const bindParameter = async (cx: Context, name: Identifier, k: K, scope: Scope): Promise<ReturnType<typeof bind> | undefined> => {
  const symbol = await cx.checker.getSymbolAtLocation(name);
  return symbol && bind(scope, symbol, name.text, { k, by: "parameter" });
};

/** The names what is run for each item of a list has for one: for the item, of type `k`, and for its position, where that has a name. */
type ItemNames = Pick<Extract<Stmt, { s: "each" }>, "item" | "index" | "k">;

/** `item`, a list's item of type `k` that was just bound, with its position as a variable of its own where `index` names that. */
export const withIndex = async (cx: Context, item: ReturnType<typeof bind>, k: K, index: Identifier | undefined, by: Local["by"]): Promise<{ readonly names: ItemNames; readonly scope: Scope } | undefined> => {
  const { name, scope } = item;
  if (!index) return { names: { item: name, k }, scope };
  const symbol = await cx.checker.getSymbolAtLocation(index);
  const bound = symbol && bind(scope, symbol, index.text, { k: NAT, by });
  return bound && { names: { item: name, index: bound.name, k }, scope: bound.scope };
};

/** Whether `method` is one of an array's, which may be absent. */
export const isOnArray = async (cx: Context, method: PropertyAccessExpression): Promise<boolean> => cx.checker.isArrayType(await presentTypeAt(cx, method.expression));

/** An array, and the type of its items. */
export type Items = { readonly list: Value; readonly item: K };

/** A call of an array's method: the call, the array it is of, which is read when it is asked for, and the type its place expects. */
type MethodCall = { readonly e: CallExpression; readonly of: () => Promise<Items | undefined>; readonly want: K | undefined; readonly scope: Scope };

type MethodReader = (cx: Context, call: MethodCall) => Promise<Value | undefined>;

/** The type of an array. */
export type ArrayKind = Extract<K, { k: "array" }>;

/** `read`, an array that `e` writes, as part of one of type `want`. `joins` is what a message says is done with it, and `mark` is written before it to do that. */
export const sameItems = (cx: Context, e: Expression, { value, k }: Operand, want: ArrayKind, { joins, mark }: { readonly joins: string; readonly mark: string }): Value | undefined => {
  const text = e.getText();
  return sameKind(cx, k, want) ? value : cx.refuse(e, `\`${text}\` is a ${kindName(k)}, and it is ${joins} a ${kindName(want)}`, `make each item a ${kindName(want.item)} first, e.g. \`${mark}${text}.map((x) => x)\``);
};

/** `read`, which `e` writes, as an array to go over. */
const itemsIn = (cx: Context, e: Expression, { k, value: list }: Operand): Items | undefined =>
  k.k === "array" ? { list, item: k.item } : cx.refuse(e, `\`${e.getText()}\` is a ${kindName(k)}, and only an array can be looped over`, "loop over an array, or build one in TypeScript and pass it in");

/** `e` read as an array to go over. */
export const itemsOf = async (cx: Context, e: Expression, scope: Scope): Promise<Items | undefined> => {
  const read = plainOnly(cx, e, await cx.read.operand(cx, e, undefined, scope), scope);
  return read && itemsIn(cx, e, read);
};

/** `e` read as a position in an array. JavaScript counts a negative one from the end in a method, and finds nothing at it in `xs[i]`. */
const positionIn = async (cx: Context, e: Expression, scope: Scope): Promise<Value | undefined> =>
  negativeIn(e) === undefined
    ? natIn(cx, e, scope, (text, k) => [`\`${text}\` is a ${kindName(k)}, and a position in an array is a Nat`, WHOLE_POSITIONS])
    : cx.refuse(e, `\`${bare(e).getText()}\` is a negative position`, WHOLE_POSITIONS);

/** The item at position `index`, which `read` writes: absent past the array's end. */
const itemAt = (cx: Context, read: Node, { list, item }: Items, index: Value): Operand | undefined =>
  item.k === "maybe"
    ? cx.refuse(read, `\`${read.getText()}\` reads an item that may itself be absent, so an absent item and a position past the end look the same`, "put the optional value in a record, and make a list of those")
    : { value: { v: "at", list, index, at: cx.where(read) }, k: optionalOf(item) };

/** How many items an array has, as `n` asks. */
export const countOf = (cx: Context, n: Node, { list, item }: Items): Value => ({ v: "over", how: "count", list, k: item, at: cx.where(n) });

/** Whether `places` is a whole number of places back from an array's end, where 1 is its last item. */
const isBack = (places: string | number | boolean): places is number => typeof places === "number" && Number.isInteger(places) && places >= 1;

/** How many places back from the end of `list` the position `index` is, where it is the `length` of that same array less a literal; undefined for any other position. */
const backIn = (list: Value, index: Value): number | undefined => {
  const [from, back] = index.v === "op" && index.op === "nat.sub" ? index.args : [];
  return from?.v === "over" && from.how === "count" && sameRead(from.list, list) && back?.v === "lit" && isBack(back.value) ? back.value : undefined;
};

/** The item `back` places from the end, which `read` writes: `xs.length >= back ? <the item at xs.length - back> : undefined`. JavaScript finds nothing before an array's start, and Bend's subtraction would stop at its first item. */
const fromEnd = (cx: Context, read: Expression, items: Items, back: number): Operand | undefined => {
  const at = cx.where(read);
  const count: Operand = { value: countOf(cx, read, items), k: NAT };
  const places: Operand = { value: { v: "lit", k: NAT, value: back, at }, k: NAT };
  const there = itemAt(cx, read, items, { v: "op", op: "nat.sub", args: [count.value, places.value], at });
  const reaches = there && related(cx, read, ">=", "ge", [count, places]);
  const none = reaches && noneOf(cx, read, "undefined", there.k);
  return none && { value: pickedBy(cx, read, reaches, [there, { value: none, k: there.k }]), k: there.k };
};

/** Every place in the top-level statement around `read` that reads by the same text as it does. */
const sameReads = (read: Node): readonly Node[] => {
  let top = read;
  while (top.parent && !isSourceFile(top.parent)) top = top.parent;
  const text = read.getText();
  const found: Node[] = [read];
  const visit = (n: Node): void => {
    if (isElementAccessExpression(n) && n !== read && n.getText() === text) found.push(n);
    n.forEachChild(visit);
  };
  visit(top);
  return found;
};

/** Refuse `read`, an `xs[i]`, a `stock[key]` or a name a pattern gives an item, unless TypeScript says it can be undefined: there, or at the test that narrows it there. */
const saidAbsent = async (cx: Context, read: Node, of: Operand): Promise<Operand | undefined> => {
  for (const n of sameReads(read)) if ((await membersAt(cx, n)).some((t) => (t.flags & TypeFlags.Undefined) !== 0)) return of;
  return cx.refuse(read, `\`${read.getText()}\` can be undefined, and TypeScript doesn't say so here`, `turn on noUncheckedIndexedAccess in your tsconfig${of.value.v === "lookup" ? "" : ", or loop over the array with for...of"}`);
};

/** The item that `name`, in an array pattern, takes at position `index`. */
export const itemNamed = async (cx: Context, name: Identifier, items: Items, index: Value): Promise<Operand | undefined> => {
  const read = itemAt(cx, name, items, index);
  return read && saidAbsent(cx, name, read);
};

/** What `e` reads of `of`, the value before its brackets: an array's or a tuple's item by position, or a `Record`'s value by key. */
const partAt = async (cx: Context, e: ElementAccessExpression, { value: of, k }: Operand, scope: Scope): Promise<Operand | undefined> => {
  if (k.k === "map" && k.style === "record") return valueAt(cx, e, of, k, e.argumentExpression, scope);
  const tuple = tupleIn(cx, k);
  if (tuple) return tupleIndexed(cx, e, of, tuple);
  if (k.k !== "array") return refuseForm(cx, e, { what: `indexing a ${kindName(k)} (\`${e.getText()}\`)`, fix: `index an array, or ${PASS_RESULT}` });
  const index = await positionIn(cx, e.argumentExpression, scope);
  if (!index) return undefined;
  const items: Items = { list: of, item: k.item };
  const back = backIn(of, index);
  return back === undefined ? itemAt(cx, e, items, index) : fromEnd(cx, e, items, back);
};

/** `xs[i]`, `pair[0]` or `stock[key]`. */
export const indexed = async (cx: Context, e: ElementAccessExpression, scope: Scope): Promise<Value | undefined> => {
  const of = plainOnly(cx, e.expression, await cx.read.operand(cx, e.expression, undefined, scope), scope);
  const read = of && (await partAt(cx, e, of, scope));
  if (!read) return undefined;
  const known = openedIn(scope, read.value);
  return known !== read.value || known.v === "item" ? known : (await saidAbsent(cx, e, read))?.value;
};

/** `xs.at(-back)`, which `e` writes. The array is read more than once, so it has to be one that a name or a path of fields reads. */
const atBack = (cx: Context, e: CallExpression, items: Items, back: number): Value | undefined =>
  sameRead(items.list, items.list)
    ? fromEnd(cx, e, items, back)?.value
    : cx.refuse(e, "`at` counts back from the end only of an array that a variable or a field holds", `hold the array in a const first, and write \`xs.at(-${back})\` on that`);

/** `xs.at(i)`, or `xs.slice(from)` and `xs.slice(from, to)`. TypeScript always says that `at` can give undefined. */
const byPosition = (how: PositionMethod): MethodReader => async (cx, { e, of, scope }) => {
  const items = await of();
  if (!items) return undefined;
  const [first, second, ...more] = e.arguments;
  if (!first || more.length || (how === "at" && second)) return cx.refuse(e, `\`${how}\` takes ${how === "at" ? "one position" : "one or two positions"}, and it is given ${e.arguments.length}`, WHOLE_POSITIONS);
  const back = -(negativeIn(first) ?? 0);
  if (how === "at" && isBack(back)) return atBack(cx, e, items, back);
  const from = await positionIn(cx, first, scope);
  if (!from) return undefined;
  if (how === "at") return itemAt(cx, e, items, from)?.value;
  const to = second && (await positionIn(cx, second, scope));
  return second && !to ? undefined : { v: "slice", list: items.list, from, ...(to && { to }), at: cx.where(e) };
};

/** The one argument that `e`, a call of a method or of a function by its name, takes. */
export const onlyArgument = (cx: Context, e: CallExpression, fix: string): Expression | undefined => {
  const [only, ...more] = e.arguments;
  return only && !more.length ? only : cx.refuse(e, `\`${(methodIn(e)?.name ?? e.expression).getText()}\` is translated only with one argument, and it is given ${e.arguments.length}`, fix);
};

/** `xs.some((x) => cond)`, `xs.some((x, i) => cond)` and their like: the callback's expression, with its parameters as the item and its position. */
const overEach = (how: CallbackMethod): MethodReader => async (cx, { e, of, want, scope }) => {
  const callback = onlyArgument(cx, e, ITEM_CALLBACK.fix);
  const items = callback && (await of());
  if (!items) return undefined;
  const { list, item: k } = items;
  const read = callbackIn(callback, ITEM_CALLBACK);
  if ("what" in read) return refuseForm(cx, callback, read);
  const [named, index] = read.names;
  if (!named) return refuseForm(cx, callback, { what: NO_ITEM, fix: ITEM_CALLBACK.fix });
  const item = await bindParameter(cx, named, k, scope);
  const bound = item && (await withIndex(cx, item, k, index, "parameter"));
  if (!bound) return undefined;
  const { names, scope: inside } = bound;
  const at = cx.where(e);
  if (how === "map") {
    const body = await cx.read.value(cx, read.gives, want?.k === "array" ? want.item : undefined, inside);
    const to = body && (await cx.read.kindOf(cx, body, read.gives, inside));
    return to && { v: "over", how, list, ...names, to, body, at };
  }
  const body = await cx.read.condition(cx, read.gives, inside);
  return body && { v: "over", how, list, ...names, body, at };
};

/** `list`, whose items are of type `k`, as the one list its items make, which `e` gives; undefined when they are no lists. */
const flattened = (cx: Context, e: CallExpression, list: Value, k: K): Value | undefined => (k.k === "array" ? { v: "flat", list, at: cx.where(e) } : undefined);

/** `xs.flat()` or `xs.flat(1)`: the items of each array in `xs`, in order. */
const flat: MethodReader = async (cx, { e, of }) => {
  const [depth, ...more] = e.arguments;
  const levels = depth && bare(depth);
  if (more.length || (levels && !(isNumericLiteral(levels) && Number(levels.text) === 1))) return refuseForm(cx, e, { what: "`flat` with a depth other than 1", fix: "flatten one level at a time, e.g. `xs.flat().flat()`" });
  const items = await of();
  return items && (flattened(cx, e, items.list, items.item) ?? refuseForm(cx, e, { what: `\`flat\` on a ${kindName({ k: "array", item: items.item })}`, fix: "call it on an array of arrays" }));
};

/** `xs.flatMap((x) => ys)`: `xs.map((x) => ys).flat()`. Each `ys` goes in a place of the type the whole does. */
const flatMapped: MethodReader = async (cx, call) => {
  const { e, want, scope } = call;
  const lists = await overEach("map")(cx, { ...call, want: want?.k === "array" ? { k: "array", item: want } : undefined });
  const k = lists && (await cx.read.kindOf(cx, lists, e, scope));
  if (!lists || k?.k !== "array") return undefined;
  return flattened(cx, e, lists, k.item) ?? refuseForm(cx, e, { what: `a \`flatMap\` callback that gives a ${kindName(k.item)}`, fix: "give an array from it, e.g. `(x) => [x]`, or use `map`" });
};

/** What `gives`, a `reduce` callback's expression, makes of the running value, which has the type `to` of the start value. TypeScript takes any number for a running value that starts as one. */
const nextIn = async (cx: Context, gives: Expression, to: K, inside: Scope): Promise<Value | undefined> => {
  const read = forPlace(cx, gives, await cx.read.operand(cx, gives, to, inside), to, inside);
  if (!read) return undefined;
  const { value, k } = lifted(read, to);
  const given = innerOf(k);
  return given.k === "num" && kindName(given) !== kindName(innerOf(to))
    ? cx.refuse(gives, `\`reduce\` starts from a ${kindName(to)}, and its callback gives a ${kindName(k)}`, `hold the start value in a const with its type, e.g. \`const start: ${kindName(k)} = ...\``)
    : value;
};

/** `xs.reduce((acc, x) => next, start)`, or with `(acc, x, i)`: the last value of `acc`, which has the type of `start`. */
const folded: MethodReader = async (cx, { e, of, want, scope }) => {
  const [callback, start, ...more] = e.arguments;
  if (!callback || more.length) return cx.refuse(e, `\`reduce\` is translated only with a callback and a start value, and it is given ${e.arguments.length} argument(s)`, "write `xs.reduce((acc, x) => <expression>, start)`");
  if (!start) return cx.refuse(e, "reduce without a start value throws on an empty array", "pass the start value as the second argument");
  const read = callbackIn(callback, REDUCER);
  if ("what" in read) return refuseForm(cx, callback, read);
  const [running, named, index] = read.names;
  if (!running || !named) return refuseForm(cx, callback, { what: "a callback that doesn't take the running value and the item", fix: REDUCER.fix });
  const items = await of();
  const from = items && (await cx.read.operand(cx, start, want, scope));
  if (!from) return undefined;
  const { list, item: k } = items;
  const { value: init, k: to } = from;
  const acc = await bindParameter(cx, running, to, scope);
  const item = acc && (await bindParameter(cx, named, k, acc.scope));
  const bound = item && (await withIndex(cx, item, k, index, "parameter"));
  const body = bound && (await nextIn(cx, read.gives, to, bound.scope));
  return body && { v: "over", how: "fold", list, ...bound.names, acc: acc.name, init, to, body, at: cx.where(e) };
};

/** The tags that `list` writes out, each once; undefined when it is any list but one of string literals of a union. */
const tagsListed = (list: Value): readonly string[] | undefined => {
  if (list.v !== "list" || !list.items.length) return undefined;
  const tags = list.items.map((item) => (item.v === "make" ? item.tag : undefined));
  return tags.every((tag) => tag !== undefined) ? [...new Set(tags)] : undefined;
};

/** Whether `sought` is one of `tags`, which the array that `e` calls `includes` of writes out as `k`s. */
const isListed = async (cx: Context, e: CallExpression, sought: Expression, k: K, tags: readonly string[], scope: Scope): Promise<Value | undefined> => {
  const read = plainOnly(cx, sought, await cx.read.operand(cx, sought, k, scope), scope);
  if (!read) return undefined;
  const why = unlike("`includes`", k, read.k);
  return why ? cx.refuse(e, ...why) : { v: "is", of: read.value, type: k, tags, at: cx.where(e) };
};

/** What each array method that looks for an item equal to its argument gives: whether there is one, or the position of the first. */
const SEEKING = { includes: "some", indexOf: "findIndex" } as const;

/** Whether an array has an item that `test` is true of (`some`), or the position of the first (`findIndex`). */
export const itemWhere = (how: (typeof SEEKING)[keyof typeof SEEKING], { list, item: k }: Items, test: (item: Value) => Value | undefined, at: Where, scope: Scope): Value | undefined => {
  const { name: item } = hold(scope, nameFor(k), { k, by: "const" });
  const body = test({ v: "var", name: item, at });
  return body && { v: "over", how, list, item, k, body, at };
};

/** `xs.includes(sought)` or `xs.indexOf(sought)`. */
const seeking = (name: keyof typeof SEEKING): MethodReader => async (cx, { e, of: from, scope }) => {
  const token = `\`${name}\``;
  const sought = onlyArgument(cx, e, `write \`xs.${name}(x)\``);
  const items = sought && (await from());
  if (!items) return undefined;
  const { list, item: k } = items;
  const at = cx.where(e);
  const where = (test: (item: Value) => Value | undefined): Value | undefined => itemWhere(SEEKING[name], items, test, at, scope);
  if (declOf(cx, k)?.kind === "enum") {
    const tag = await textOf(cx, sought);
    if (tag !== undefined) return where((of) => ({ v: "is", of, type: k, tags: [tag], at }));
    const tags = name === "includes" ? tagsListed(list) : undefined;
    return tags ? isListed(cx, e, sought, k, tags, scope) : cx.refuse(e, ...noLiteral(token, k));
  }
  const read = await cx.read.operand(cx, sought, k, scope);
  if (!read) return undefined;
  const wanted = widened(read, k);
  return where((value) => {
    const item = widened({ value, k }, wanted.k);
    const how = comparing(item.k, "eq");
    if (!how) return cx.refuse(e, ...noComparison(token, k));
    const why = unlike(token, item.k, wanted.k);
    return why ? cx.refuse(e, ...why) : { v: "op", op: how.op, args: [item.value, wanted.value], at };
  });
};

/** The list that `argument` of a `concat` adds to an array of type `want`. */
const added = async (cx: Context, argument: Expression, want: ArrayKind, scope: Scope): Promise<Value | undefined> => {
  // An object literal takes its type from its place, and an array's is no type for one.
  if (isObjectLiteralExpression(bare(argument))) return refuseForm(cx, argument, SINGLE_ITEM);
  const read = plainOnly(cx, argument, await cx.read.operand(cx, argument, want, scope), scope);
  if (!read) return undefined;
  return read.k.k === "array" ? sameItems(cx, argument, read, want, { joins: "joined to", mark: "" }) : refuseForm(cx, argument, SINGLE_ITEM);
};

/** `a.concat(b, c)`: the lists, joined in order. */
const concatenated: MethodReader = async (cx, { e, of, scope }) => {
  const items = await of();
  if (!items) return undefined;
  const { list, item: k } = items;
  const parts = [list];
  for (const argument of e.arguments) {
    const part = await added(cx, argument, { k: "array", item: k }, scope);
    if (!part) return undefined;
    parts.push(part);
  }
  return { v: "join", k, parts, at: cx.where(e) };
};

/** `xs.join(between)`. */
const joined: MethodReader = async (cx, { e, of, scope }) => {
  const items = await of();
  return items && textsJoined(cx, e, items.list, items.item, scope);
};

/** `xs.toReversed()`: the items last first, as an array of their own. A copy, `[...xs]`, has the items of `xs`. */
const reversed: MethodReader = async (cx, { e, of }) => {
  const items = await of();
  if (!items) return undefined;
  const { list } = items;
  const [copied, ...more] = list.v === "join" ? list.parts : [];
  return { v: "reverse", list: copied && !more.length ? copied : list, at: cx.where(e) };
};

/** The array methods whose result nothing else holds, those that aren't translated included: a call of one is refused for itself. `reverse` gives the array it is called on, and is read only where nothing else holds that. */
const GIVES_NEW: ReadonlySet<string> = new Set(["filter", "map", "flat", "flatMap", "slice", "concat", "toReversed", "toSorted", "toSpliced", "with", "reverse"]);

/** Whether `e` writes an array that nothing else can hold: a literal, or what a method just built. */
const isNew = (e: Expression): boolean => {
  const written = bare(e);
  const method = methodIn(written);
  return isArrayLiteralExpression(written) || (method !== undefined && GIVES_NEW.has(method.name.text));
};

/** `xs.reverse()` used as a value. It changes `xs` in place, so `xs` is an array just made, or a local's own that isn't read after it. */
const reversedInPlace: MethodReader = async (cx, call) => {
  const { e, scope } = call;
  const on = bare(objectIn(e));
  if (isNew(on)) return reversed(cx, call);
  const name = isIdentifier(on) ? await nameIn(cx, on, scope) : undefined;
  const why = await reversalSeen(cx, e, on, name === undefined ? undefined : scope.locals.get(name)?.by);
  return why ? cx.refuse(e, ...why) : reversed(cx, call);
};

/** How each translated method of an array is read, by its name. A new method adds a row. */
const METHODS: ReadonlyMap<string, MethodReader> = new Map<string, MethodReader>([
  ["some", overEach("some")],
  ["every", overEach("every")],
  ["filter", overEach("filter")],
  ["find", overEach("find")],
  ["findIndex", overEach("findIndex")],
  ["map", overEach("map")],
  ["flat", flat],
  ["flatMap", flatMapped],
  ["reduce", folded],
  ["includes", seeking("includes")],
  ["indexOf", seeking("indexOf")],
  ["at", byPosition("at")],
  ["slice", byPosition("slice")],
  ["concat", concatenated],
  ["join", joined],
  ["toReversed", reversed],
  ["reverse", reversedInPlace],
]);

/** The refusal of each array method that has a fix of its own, by its name. Those that are translated on a line of their own, or as what a loop goes over, are refused here as values. */
const REFUSED_METHODS: ReadonlyMap<string, Refusal> = new Map([
  ["push", { what: "`push` used as a value", fix: "put the `push` on a line of its own, and read the array's `length` after it" }],
  ["unshift", { what: "`unshift` used as a value", fix: "put the `unshift` on a line of its own, and read the array's `length` after it" }],
  ["forEach", { what: "`forEach` used as a value", fix: "put the `forEach` on a line of its own: it gives no result" }],
  ["entries", { what: "`entries` on an array", fix: "write `for (const [i, x] of xs.entries())`" }],
  ["keys", { what: "`keys` on an array", fix: "write `for (const i of xs.keys())`" }],
  ["pop", { what: "`pop`, which changes an array in place,", fix: "read the last item with `xs.at(-1)`" }],
  ["shift", { what: "`shift`, which changes an array in place,", fix: "take the array apart: `const [first, ...rest] = xs`" }],
  ["splice", { what: "`splice`, which changes an array in place,", fix: "build a new array from its parts, e.g. `[...xs.slice(0, i), ...xs.slice(i + 1)]`" }],
  ["sort", { what: "`sort`, which changes an array in place,", fix: "sort it outside the proven function and pass the result in" }],
]);

/** Why array method `name` is refused, when no reader has it. */
const untranslated = (name: string): Advice => {
  const { what, fix } = REFUSED_METHODS.get(name) ?? { what: `\`${name}\` on an array`, fix: PASS_RESULT };
  return [`${what} isn't translated yet`, fix];
};

/** Why array method `name` is refused; undefined for one that is translated. */
export const noMethod = (name: string): Advice | undefined => (METHODS.has(name) ? undefined : untranslated(name));

/** A call of an array's `method`, on the array `of` gives. */
const overItems = async (cx: Context, method: PropertyAccessExpression, call: MethodCall): Promise<Value | undefined> => {
  const name = method.name.text;
  const reader = METHODS.get(name);
  return reader ? reader(cx, call) : cx.refuse(call.e, ...untranslated(name));
};

/** A call of an array's `method`. */
export const overArray = (cx: Context, e: CallExpression, method: PropertyAccessExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> =>
  overItems(cx, method, { e, of: () => itemsOf(cx, method.expression, scope), want, scope });

/** A call of an array's `method`, on `of`, which was read before it. */
export const overRead = (cx: Context, e: CallExpression, method: PropertyAccessExpression, of: Operand, want: K | undefined, scope: Scope): Promise<Value | undefined> =>
  overItems(cx, method, { e, of: () => Promise.resolve(itemsIn(cx, method.expression, of)), want, scope });
