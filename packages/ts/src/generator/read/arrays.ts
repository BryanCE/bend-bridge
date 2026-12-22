/**
 * An array's methods, its items by position (and a tuple's), and the arrays a loop goes over.
 *
 * @module
 */
import { TypeFlags } from "typescript/async";
import type { CallExpression, ElementAccessExpression, Expression, Identifier, Node, PropertyAccessExpression } from "typescript/ast";
import { isArrayLiteralExpression, isElementAccessExpression, isIdentifier, isNumericLiteral, isObjectLiteralExpression, isSourceFile } from "typescript/ast/is";
import { innerOf, optionalOf } from "@bend-bridge/core";
import type { K, Value, Where } from "@bend-bridge/core";
import { bindParameter, type CallbackForm, callbackIn, NO_ITEM, withIndex } from "./callbacks.ts";
import { textOf } from "./constants.ts";
import { type Advice, type Context, declOf, hold, kindName, membersAt, nameFor, nameIn, NAT, type Operand, PASS_RESULT, presentTypeAt, refuseForm, type Refusal, sameKind, type Scope } from "./context.ts";
import { arrayReordered, type Reordering, reorderingSeen } from "./fresh.ts";
import { valueAt } from "./maps.ts";
import { comparing, equality, noComparison, pickedBy, related, unlike } from "./operators.ts";
import { sameRead, usedIn } from "./narrowing.ts";
import { forPlace, lifted, natIn, noneOf, plainOnly, widened } from "./optional.ts";
import { ordered } from "./sorting.ts";
import { refuseByUnits, textsJoined } from "./strings.ts";
import { bare, methodIn, negativeIn, objectIn } from "./syntax.ts";
import { tupleIn, tupleIndexed } from "./tuples.ts";

/** The array methods that read as an `over` of the same name. */
type CallbackMethod = "some" | "every" | "filter" | "find" | "findIndex" | "map";

/** The array methods that take positions. */
type PositionMethod = "at" | "slice";

const ITEM_CALLBACK: CallbackForm = { most: 2, fix: "write the callback as (x) => <expression>" };

const REDUCER: CallbackForm = { most: 3, fix: "write the callback as (acc, x) => <expression>" };

const WHOLE_POSITIONS = "pass whole-number positions that are not negative";

/** JavaScript appends an argument of `concat` that isn't an array as one item. */
const SINGLE_ITEM: Refusal = { what: "concat with a single item", fix: "wrap it: a.concat([x])" };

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
export const itemAt = (cx: Context, read: Node, { list, item }: Items, index: Value): Operand | undefined =>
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

/** The item that `name`, in an array pattern, takes at position `index`, with no default for one that is absent. */
export const itemNamed = async (cx: Context, name: Identifier, items: Items, index: Value): Promise<Operand | undefined> => {
  const read = itemAt(cx, name, items, index);
  return read && saidAbsent(cx, name, read);
};

/** What `e` reads of `of`, the value before its brackets: an array's or a tuple's item by position, or a `Record`'s value by key. */
const partAt = async (cx: Context, e: ElementAccessExpression, { value: of, k }: Operand, scope: Scope): Promise<Operand | undefined> => {
  if (k.k === "map" && k.style === "record") return valueAt(cx, e, of, k, e.argumentExpression, scope);
  const tuple = tupleIn(cx, k);
  if (tuple) return tupleIndexed(cx, e, of, tuple);
  if (k.k === "string" || declOf(cx, k)?.kind === "enum") return refuseByUnits(cx, e);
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
  const known = usedIn(cx, scope, read.value);
  return known !== read.value || known.v === "item" ? known : (await saidAbsent(cx, e, read))?.value;
};

/** `xs.at(-back)`, which `e` writes. The array is read more than once, so it has to be one that a name or a path of fields reads. */
const atBack = (cx: Context, e: CallExpression, items: Items, back: number): Value | undefined =>
  sameRead(items.list, items.list)
    ? fromEnd(cx, e, items, back)?.value
    : cx.refuse(e, "`at` counts back from the end only of an array that a variable or a field holds", `hold the array in a const first, and write \`xs.at(-${back})\` on that`);

/** `xs.at(i)`, or `xs.slice()`, which has all the items of `xs`, `xs.slice(from)` and `xs.slice(from, to)`. TypeScript always says that `at` can give undefined. */
const byPosition = (how: PositionMethod): MethodReader => async (cx, { e, of, scope }) => {
  const items = await of();
  if (!items) return undefined;
  const [first, second, ...more] = e.arguments;
  if (how === "slice" && !first) return items.list;
  if (!first || more.length || (how === "at" && second)) return cx.refuse(e, `\`${how}\` takes ${how === "at" ? "one position" : "at most two positions"}, and it is given ${e.arguments.length}`, WHOLE_POSITIONS);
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
  const { value, k } = lifted(cx, read, to);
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

/** The tag that the method `token`, which `e` calls, looks for among `k`s: `sought`, one of the same set of string literals. */
const tagGiven = async (cx: Context, e: CallExpression, token: string, sought: Expression, k: K, scope: Scope): Promise<Value | undefined> => {
  const read = plainOnly(cx, sought, await cx.read.operand(cx, sought, k, scope), scope);
  if (!read) return undefined;
  const why = unlike(token, k, read.k);
  return why ? cx.refuse(e, ...why) : read.value;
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
    const tags = name === "includes" && (await textOf(cx, sought)) === undefined ? tagsListed(list) : undefined;
    const tag = await tagGiven(cx, e, token, sought, k, scope);
    const same = equality(cx, k);
    if (!tag || !same) return undefined;
    return tags ? { v: "is", of: tag, type: k, tags, at } : where((of) => same(of, tag, e, scope));
  }
  const read = await cx.read.operand(cx, sought, k, scope);
  if (!read) return undefined;
  const wanted = widened(cx, read, k);
  return where((value) => {
    const item = widened(cx, { value, k }, wanted.k);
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

/** The list that `list` copies, where it is a copy, `[...xs]`, whose items are those of `xs`; else `list` itself. */
const uncopied = (list: Value): Value => {
  const [copied, ...more] = list.v === "join" ? list.parts : [];
  return copied && !more.length ? copied : list;
};

/** `xs.toReversed()`: the items last first, as an array of their own. */
const reversed: MethodReader = async (cx, { e, of }) => {
  const items = await of();
  return items && { v: "reverse", list: uncopied(items.list), at: cx.where(e) };
};

/** `xs.toSorted((a, b) => a.n - b.n)`: the items in the order the comparator says, as an array of their own. */
const sorted: MethodReader = async (cx, { e, of, scope }) => {
  const items = await of();
  return items && ordered(cx, e, { ...items, list: uncopied(items.list) }, scope);
};

/** The methods whose resulting array nothing else holds, those that aren't translated included: a call of one is refused for itself. `reverse` and `sort` give the array they are called on, and are read only where nothing else holds that. */
const GIVES_NEW: ReadonlySet<string> = new Set(["filter", "map", "flat", "flatMap", "slice", "concat", "toReversed", "toSorted", "toSpliced", "with", "reverse", "sort", "split"]);

/** Whether `e` writes an array that nothing else can hold: a literal, or what a method just built. */
const isNew = (e: Expression): boolean => {
  const written = bare(e);
  const method = methodIn(written);
  return isArrayLiteralExpression(written) || (method !== undefined && GIVES_NEW.has(method.name.text));
};

/** `xs.reverse()` or `xs.sort(by)` used as a value, which `anew` reads. It changes `xs` in place, so `xs` is an array just made, or a local's own that isn't read after it. */
const inPlace = (how: Reordering["how"], anew: MethodReader): MethodReader => async (cx, call) => {
  const { e, scope } = call;
  const on = bare(objectIn(e));
  if (isNew(on)) return anew(cx, call);
  const name = isIdentifier(on) ? await nameIn(cx, on, scope) : undefined;
  const why = await reorderingSeen(cx, arrayReordered(e, how, on), on, name === undefined ? undefined : scope.locals.get(name)?.by);
  return why ? cx.refuse(e, ...why) : anew(cx, call);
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
  ["reverse", inPlace("reverse", reversed)],
  ["toSorted", sorted],
  ["sort", inPlace("sort", sorted)],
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
