/**
 * An array's methods, its items by position (and a tuple's), and the arrays a loop goes over.
 *
 * @module
 */
import type { CallExpression, ElementAccessExpression, Expression, Node, PropertyAccessExpression } from "typescript/ast";
import { SyntaxKind } from "typescript/ast";
import { isArrayLiteralExpression, isIdentifier, isNumericLiteral, isObjectLiteralExpression, isPrefixUnaryExpression, isSpreadElement } from "typescript/ast/is";
import { innerOf } from "@bend-bridge/core";
import type { K, Value, Where } from "@bend-bridge/core";
import { type CallbackForm, callbackIn, givenAs, NO_ITEM, passing, withIndex } from "./callbacks.ts";
import { textOf } from "./constants.ts";
import { type Advice, type Context, declOf, hold, kindName, nameFor, nameIn, NAT, type Operand, PASS_RESULT, presentTypeAt, refuseForm, type Refusal, sameKind, type Scope } from "./context.ts";
import { arrayReordered, type Reordering, reorderingSeen } from "./fresh.ts";
import { itemAt, type Items, saidAbsent } from "./items.ts";
import { valueAt } from "./maps.ts";
import { BOOL, equality, INT, noComparison, pickedBy, related, STRING, unlike } from "./operators.ts";
import { readOnce, sameRead, usedIn, whenPresent } from "./narrowing.ts";
import { forPlace, isOpenable, lifted, natIn, noneOf, plainOnly, widened } from "./optional.ts";
import { ordered } from "./sorting.ts";
import { charactersOf, refuseByUnits, textsJoined } from "./strings.ts";
import { bare, methodIn, negativeIn, objectIn } from "./syntax.ts";
import { isInside } from "./tested.ts";
import { tupleIn, tupleIndexed } from "./tuples.ts";

/** The array methods that read as an `over` of the same name. */
type CallbackMethod = "some" | "every" | "filter" | "find" | "findIndex" | "map";

/** The array methods that take positions. */
type PositionMethod = "at" | "slice";

const ITEM_CALLBACK: CallbackForm = { takes: ["item", "index"], fix: "write the callback as (x) => <expression>" };

const REDUCER: CallbackForm = { takes: ["running", "item", "index"], fix: "write the callback as (acc, x) => <expression>" };

const WHOLE_POSITIONS = "pass whole-number positions that are not negative";

/** JavaScript appends an argument of `concat` that isn't an array as one item. */
const SINGLE_ITEM: Refusal = { what: "concat with a single item", fix: "wrap it: a.concat([x])" };

/** Whether `method` is one of an array's, which may be absent. */
export const isOnArray = async (cx: Context, method: PropertyAccessExpression): Promise<boolean> => cx.checker.isArrayType(await presentTypeAt(cx, method.expression));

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

/** Reads what `...e` spreads: its items as an array, with the type of that. `hint` is the type of the array it goes into, where that is known. */
export type SpreadReader = (cx: Context, e: Expression, hint: ArrayKind | undefined, scope: Scope) => Promise<{ readonly value: Value; readonly k: ArrayKind } | undefined>;

/** The array that `...e` spreads, or the characters of the string it does. */
export const arraySpread: SpreadReader = async (cx, e, hint, scope) => {
  const read = plainOnly(cx, e, await cx.read.operand(cx, e, hint, scope), scope);
  if (!read) return undefined;
  const { value, k } = read;
  if (k.k === "string") return { value: charactersOf(cx, e, value), k: { k: "array", item: STRING } };
  return k.k === "array" ? { value, k } : cx.refuse(e, `\`${e.getText()}\` is a ${kindName(k)}, and only an array or a string can be spread into an array`, "spread an array, or build one in TypeScript and pass it in");
};

/** The one item that `e` writes into an array of `k`s. TypeScript takes a union's value for one of its cases where it knows which it is, and Bend doesn't. */
const itemIn = async (cx: Context, e: Expression, k: K, scope: Scope): Promise<Value | undefined> => {
  const item = await cx.read.value(cx, e, k, scope);
  const own = item && (await cx.read.kindOf(cx, item, e, scope));
  if (!own || sameKind(cx, own, k)) return own && item;
  return cx.refuse(e, `\`${e.getText()}\` is a ${kindName(own)}, and it is put in a ${kindName({ k: "array", item: k })}`, `give the array the type of its items, e.g. a typed local: \`const held: ${kindName({ k: "array", item: own })} = [...]\``);
};

/** The lists that `elements` write for an array of type `want`, in order: each spread array, which `spread` reads, and each run of items between them. */
export const listsIn = async (cx: Context, elements: readonly Expression[], want: ArrayKind, scope: Scope, spread: SpreadReader): Promise<readonly Value[] | undefined> => {
  const parts: Value[] = [];
  let run: Value[] = [];
  const endRun = (): void => {
    const [first] = run;
    if (first) parts.push({ v: "list", k: want.item, items: run, at: first.at });
    run = [];
  };
  for (const element of elements) {
    if (isSpreadElement(element)) {
      const { expression: from } = element;
      const read = await spread(cx, from, want, scope);
      const part = read && sameItems(cx, from, read, want, { joins: "spread into", mark: "..." });
      if (!part) return undefined;
      endRun();
      parts.push(part);
    } else {
      const item = await itemIn(cx, element, want.item, scope);
      if (!item) return undefined;
      run.push(item);
    }
  }
  endRun();
  return parts;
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

/** How many items an array has, as `n` asks. */
export const countOf = (cx: Context, n: Node, { list, item }: Items): Value => ({ v: "over", how: "count", list, k: item, at: cx.where(n) });

/** Whether `places` is a whole number of places back from an array's end, where 1 is its last item. */
const isBack = (places: string | number | boolean): places is number => typeof places === "number" && Number.isInteger(places) && places >= 1;

/** How many places back from the end of `list` the position `index` is, where it is the `length` of that same array less a literal; undefined for any other position. */
const backIn = (list: Value, index: Value): number | undefined => {
  const [from, back] = index.v === "op" && index.op === "nat.sub" ? index.args : [];
  return from?.v === "over" && from.how === "count" && sameRead(from.list, list) && back?.v === "lit" && isBack(back.value) ? back.value : undefined;
};

/** The position `back` places from the end of `items`, which `read` writes, and whether the array `reaches` that far: `xs.length - back`, and `xs.length >= back`. */
const placeBack = (cx: Context, read: Expression, items: Items, back: number): { readonly place: Value; readonly reaches: Value | undefined } => {
  const at = cx.where(read);
  const count: Operand = { value: countOf(cx, read, items), k: NAT };
  const places: Operand = { value: { v: "lit", k: NAT, value: back, at }, k: NAT };
  return { place: { v: "op", op: "nat.sub", args: [count.value, places.value], at }, reaches: related(cx, read, ">=", "ge", [count, places]) };
};

/** The item `back` places from the end, which `read` writes: `xs.length >= back ? <the item at xs.length - back> : undefined`. JavaScript finds nothing before an array's start, and Bend's subtraction would stop at its first item. */
const fromEnd = (cx: Context, read: Expression, items: Items, back: number): Operand | undefined => {
  const { place, reaches } = placeBack(cx, read, items, back);
  const there = itemAt(cx, read, items, place);
  const none = there && reaches && noneOf(cx, read, "undefined", there.k);
  return none && { value: pickedBy(cx, read, reaches, [there, { value: none, k: there.k }]), k: there.k };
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

/** The position `back` places from the end of `items`, or their start where they don't reach that far: `xs.length >= back ? xs.length - back : 0`. */
const cutBack = (cx: Context, e: CallExpression, items: Items, back: number): Value | undefined => {
  const { place, reaches } = placeBack(cx, e, items, back);
  const start: Value = { v: "lit", k: NAT, value: 0, at: cx.where(e) };
  return reaches && pickedBy(cx, e, reaches, [{ value: place, k: NAT }, { value: start, k: NAT }]);
};

/** `position`, one that `e`, a call of `slice` on `items`, takes. JavaScript counts a negative one back from the end ({@link cutBack}). */
const cutAt = (cx: Context, e: CallExpression, items: Items, position: Expression, scope: Scope): Promise<Value | undefined> => {
  const written = bare(position);
  const known = negativeIn(position);
  if (known === undefined && isPrefixUnaryExpression(written) && written.operator === SyntaxKind.MinusToken) {
    const places = written.operand.getText();
    return Promise.resolve(cx.refuse(position, `\`${written.getText()}\` counts back from the end by a number that isn't written out`, `write a literal, e.g. \`xs.slice(0, -1)\`, or a guarded subtraction: \`xs.length >= ${places} ? xs.length - ${places} : 0\``));
  }
  const back = placesBack(position);
  return isBack(back) ? Promise.resolve(cutBack(cx, e, items, back)) : positionIn(cx, position, scope);
};

/** How many places back from the end the position `e` is, where it is a negative literal; 0 for any other. */
const placesBack = (e: Expression): number => -(negativeIn(e) ?? 0);

/** `xs.at(i)`, or `xs.slice()`, which has all the items of `xs`, `xs.slice(from)` and `xs.slice(from, to)`. TypeScript always says that `at` can give undefined. One that counts back from the end reads the array's length too, so that is read once. */
const byPosition = (how: PositionMethod): MethodReader => async (cx, { e, of, scope }) => {
  const items = await of();
  if (!items) return undefined;
  const [first, second, ...more] = e.arguments;
  if (how === "slice" && !first) return items.list;
  if (!first || more.length || (how === "at" && second)) return cx.refuse(e, `\`${how}\` takes ${how === "at" ? "one position" : "at most two positions"}, and it is given ${e.arguments.length}`, WHOLE_POSITIONS);
  const at = cx.where(e);
  const back = placesBack(first);
  const placed = async (on: Items, inside: Scope): Promise<Value | undefined> => {
    if (how === "at" && isBack(back)) return fromEnd(cx, e, on, back)?.value;
    const from = await (how === "at" ? positionIn(cx, first, inside) : cutAt(cx, e, on, first, inside));
    if (!from) return undefined;
    if (how === "at") return itemAt(cx, e, on, from)?.value;
    const to = second && (await cutAt(cx, e, on, second, inside));
    return second && !to ? undefined : { v: "slice", list: on.list, from, ...(to && { to }), at };
  };
  if (!e.arguments.some((x) => isBack(placesBack(x)))) return placed(items, scope);
  return readOnce(at, { value: items.list, k: { k: "array", item: items.item } }, scope, ({ value: list }, inside) => placed({ list, item: items.item }, inside));
};

/** The one argument that `e`, a call of a method or of a function by its name, takes. */
export const onlyArgument = (cx: Context, e: CallExpression, fix: string): Expression | undefined => {
  const [only, ...more] = e.arguments;
  return only && !more.length ? only : cx.refuse(e, `\`${(methodIn(e)?.name ?? e.expression).getText()}\` is translated only with one argument, and it is given ${e.arguments.length}`, fix);
};

/** An end of an array. */
export type End = "first" | "last";

/** The item at one `end` of `items`, which `e` takes out of them, as it is before that; absent where they are empty. */
export const itemTaken = (cx: Context, e: CallExpression, items: Items, end: End): Operand | undefined =>
  end === "last" ? fromEnd(cx, e, items, 1) : itemAt(cx, e, items, { v: "lit", k: NAT, value: 0, at: cx.where(e) });

/** `items` without the one at that `end`, which `e` takes out of them. */
export const withoutEnd = (cx: Context, e: CallExpression, { list, item }: Items, end: End): Value | undefined => {
  const at = cx.where(e);
  if (end === "first") return { v: "slice", list, from: { v: "lit", k: NAT, value: 1, at }, at };
  const to = cutBack(cx, e, { list, item }, 1);
  return to && { v: "slice", list, from: { v: "lit", k: NAT, value: 0, at }, to, at };
};

/** What takes the place of a part of an array: that starts at `from` and has `count` items, or all from there on where that isn't given, and `added` goes in there. */
type Cut = { readonly from: Value; readonly count: Value | undefined; readonly added: readonly Value[] };

/** The number `v` writes out; undefined for any other value. */
const numberIn = (v: Value): number | undefined => (v.v === "lit" && typeof v.value === "number" ? v.value : undefined);

/** `items` with a part of them replaced, as `e` asks: those before `from`, what is `added`, and those from `from + count` on. */
const withCut = (cx: Context, e: CallExpression, items: Items, { from, count, added }: Cut, scope: Scope): Promise<Value | undefined> => {
  const at = cx.where(e);
  const { item: k } = items;
  return readOnce(at, { value: items.list, k: { k: "array", item: k } }, scope, ({ value: list }, inside) => readOnce(at, { value: from, k: NAT }, inside, ({ value: start }) => {
    const [first, many] = [numberIn(start), count && numberIn(count)];
    const next: Value | undefined = count && (first !== undefined && many !== undefined ? { v: "lit", k: NAT, value: first + many, at } : { v: "op", op: "nat.add", args: [start, count], at });
    const before: readonly Value[] = first === 0 ? [] : [{ v: "slice", list, from: { v: "lit", k: NAT, value: 0, at }, to: start, at }];
    return { v: "join", k, parts: [...before, ...added, ...(next ? [{ v: "slice", list, from: next, at } as const] : [])], at };
  }));
};

/** What `e`, a call of `splice` or `toSpliced`, makes of `items`: `count` of them from a position on taken out, or all from there on where it gives no count, with the items it writes after that in their place. */
export const splicedBy = async (cx: Context, e: CallExpression, items: Items, scope: Scope, spread: SpreadReader): Promise<Value | undefined> => {
  const [position, count, ...written] = e.arguments;
  if (!position) return cx.refuse(e, `\`${methodIn(e)?.name.text}\` is given no position`, "pass the position to start at, and how many items to take out");
  const from = await positionIn(cx, position, scope);
  const taken = from && count && (await positionIn(cx, count, scope));
  if (!from || (count && !taken)) return undefined;
  const added = await listsIn(cx, written, { k: "array", item: items.item }, scope, spread);
  return added && withCut(cx, e, items, { from, count: taken, added }, scope);
};

/** `xs.toSpliced(i, count, a, b)`: {@link splicedBy}, as an array of its own. */
const spliced: MethodReader = async (cx, { e, of, scope }) => {
  const items = await of();
  return items && splicedBy(cx, e, { ...items, list: uncopied(items.list) }, scope, arraySpread);
};

/** `xs.with(i, x)`: the items with the one at `i` replaced. JavaScript throws where the array has no such position, so a test has to say that it has. */
const replaced: MethodReader = async (cx, { e, of, scope }) => {
  const [position, written, ...more] = e.arguments;
  if (!position || !written || more.length) return cx.refuse(e, `\`with\` takes a position and an item, and it is given ${e.arguments.length} argument(s)`, "write `xs.with(i, x)`");
  const items = await of();
  const from = items && (await positionIn(cx, position, scope));
  const item = from && (await itemIn(cx, written, items.item, scope));
  if (!item) return undefined;
  const array = objectIn(e);
  const test = `${bare(position).getText()} < ${array.getText()}.length`;
  if (!(await isInside(cx, e, array, position, scope))) return cx.refuse(e, `\`${e.getText()}\` throws where the array has no such position, and no test here says that it has`, scope.law === undefined ? `test it first: \`if (${test}) { ... }\`` : `say it in the law: \`implies(${test}, () => eq(...))\``);
  const at = cx.where(e);
  return withCut(cx, e, { ...items, list: uncopied(items.list) }, { from, count: { v: "lit", k: NAT, value: 1, at }, added: [{ v: "list", k: items.item, items: [item], at }] }, scope);
};

/** `items`, each replaced by the one item that `e`, a call of `fill`, is given. */
export const filledBy = async (cx: Context, e: CallExpression, { list, item: k }: Items, scope: Scope): Promise<Value | undefined> => {
  const given = onlyArgument(cx, e, "write `xs.fill(x)`, or build the array from its parts to fill only some of it");
  const read = given && (await itemIn(cx, given, k, scope));
  const at = cx.where(e);
  return read && readOnce(at, { value: read, k }, scope, ({ value: body }, inside) => ({ v: "over", how: "map", list, item: itemHeld(k, at, inside).name, k, to: k, body, at }), "filled");
};

/** `xs.fill(x)` as a value: {@link filledBy}. */
const filled: MethodReader = async (cx, { e, of, scope }) => {
  const items = await of();
  return items && filledBy(cx, e, { ...items, list: uncopied(items.list) }, scope);
};

/** `xs.some((x) => cond)`, `xs.some((x, i) => cond)` and their like: the callback's expression, with its parameters as the item and its position. */
const overEach = (how: CallbackMethod): MethodReader => async (cx, { e, of, want, scope }) => {
  const callback = onlyArgument(cx, e, ITEM_CALLBACK.fix);
  const items = callback && (await of());
  if (!items) return undefined;
  const { list, item: k } = items;
  const read = await callbackIn(cx, e, callback, ITEM_CALLBACK, scope);
  if (!read) return undefined;
  const [named] = read.items;
  if (!named) return refuseForm(cx, callback, { what: NO_ITEM, fix: ITEM_CALLBACK.fix });
  const item = await givenAs(cx, named, k, read.within);
  const bound = item && (await withIndex(cx, item, k, read.index, "parameter"));
  if (!bound) return undefined;
  const { names } = bound;
  const inside = passing(read, [names.item], bound.scope);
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

/** Whether some value of type `k` is an array in JavaScript that Bend has as no list there: a tuple, or an array that may be absent. */
const mayBeArray = (cx: Context, k: K): boolean => (k.k === "maybe" ? k.inner.k === "array" || mayBeArray(cx, k.inner) : tupleIn(cx, k) !== undefined);

/** `list`, whose items are of type `k`, flattened that many `levels`, or as many as it has: JavaScript leaves an item that is no array as it is. */
const flattenedBy = (cx: Context, e: CallExpression, list: Value, k: K, levels: number): Value | undefined => {
  const once = levels > 0 ? flattened(cx, e, list, k) : undefined;
  if (once && k.k === "array") return flattenedBy(cx, e, once, k.item, levels - 1);
  return levels > 0 && mayBeArray(cx, k) ? refuseForm(cx, e, { what: `\`flat\` on a ${kindName({ k: "array", item: k })}`, fix: "call it on an array of arrays" }) : list;
};

/** `xs.flat()`, or `xs.flat(2)` with any depth that is written out: the items of each array in `xs`, in order, and of each array in those as deep as that says. */
const flat: MethodReader = async (cx, { e, of }) => {
  const [depth, ...more] = e.arguments;
  const written = depth && bare(depth);
  const levels = written ? (isNumericLiteral(written) ? Number(written.text) : 0) : 1;
  if (more.length || !Number.isInteger(levels) || levels < 1) return refuseForm(cx, e, { what: "`flat` with a depth that isn't a whole number from 1 written out", fix: "write the depth as a literal, e.g. `xs.flat(2)`" });
  const items = await of();
  if (!items) return undefined;
  const { list, item: k } = items;
  return k.k === "array" ? flattenedBy(cx, e, list, k, levels) : refuseForm(cx, e, { what: `\`flat\` on a ${kindName({ k: "array", item: k })}`, fix: "call it on an array of arrays" });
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
  const read = await callbackIn(cx, e, callback, REDUCER, scope);
  if (!read) return undefined;
  const { running, items: [named], index } = read;
  if (!running || !named) return refuseForm(cx, callback, { what: "a callback that doesn't take the running value and the item", fix: REDUCER.fix });
  const items = await of();
  const from = items && (await cx.read.operand(cx, start, want, scope));
  if (!from) return undefined;
  const { list, item: k } = items;
  const { value: init, k: to } = from;
  const acc = await givenAs(cx, running, to, read.within);
  const item = acc && (await givenAs(cx, named, k, acc.scope));
  const bound = item && (await withIndex(cx, item, k, index, "parameter"));
  const body = bound && (await nextIn(cx, read.gives, to, passing(read, [acc.name, item.name], bound.scope)));
  return body && { v: "over", how: "fold", list, ...bound.names, acc: acc.name, init, to, body, at: cx.where(e) };
};

/** The tags that `list` writes out, each once; undefined when it is any list but one of string literals of a union. */
const tagsListed = (list: Value): readonly string[] | undefined => {
  if (list.v !== "list" || !list.items.length) return undefined;
  const tags = list.items.map((item) => (item.v === "make" ? item.tag : undefined));
  return tags.every((tag) => tag !== undefined) ? [...new Set(tags)] : undefined;
};

/** What each array method that looks for an item equal to its argument gives: whether there is one, or the position of the first it comes to. */
const SEEKING = { includes: "some", indexOf: "findIndex", lastIndexOf: "findIndex" } as const;

/** What tells whether an array has some item (`some`), or the position of the first (`findIndex`). */
type Seek = (typeof SEEKING)[keyof typeof SEEKING];

/** A variable for each item, of type `k`, of an array that is looked through at `at`. */
const itemHeld = (k: K, at: Where, scope: Scope): Extract<Value, { v: "var" }> => ({ v: "var", name: hold(scope, nameFor(innerOf(k)), { k, by: "const" }).name, at });

/** Whether an array has an item that `test` is true of (`some`), or the position of the first (`findIndex`). */
export const itemWhere = (how: Seek, { list, item: k }: Items, test: (item: Value) => Value | undefined, at: Where, scope: Scope): Value | undefined => {
  const item = itemHeld(k, at, scope);
  const body = test(item);
  return body && { v: "over", how, list, item: item.name, k, body, at };
};

/** Whether `item`, one of an array's, is the value `sought`, as the method `token` that `e` calls asks: `===` between the two. An item that is absent is no value that is there. */
const isSought = async (cx: Context, e: CallExpression, token: string, item: Operand, sought: Operand, scope: Scope): Promise<Value | undefined> => {
  if (isOpenable(item)) {
    return whenPresent(cx, e, item, scope, async (inner, inside) => {
      const some = await isSought(cx, e, token, inner, sought, inside);
      return some && { some, none: { v: "lit", k: BOOL, value: false, at: cx.where(e) } };
    });
  }
  const wanted = widened(cx, sought, item.k);
  const { value, k } = widened(cx, item, wanted.k);
  const same = equality(cx, k);
  if (!same) return cx.refuse(e, ...noComparison(token, item.k));
  const why = unlike(token, k, wanted.k);
  return why ? cx.refuse(e, ...why) : same(value, wanted.value, e, scope);
};

/** `xs.includes(sought)`, `xs.indexOf(sought)`, or the position `xs.lastIndexOf(sought)` has in the items last first. */
const seeking = (name: keyof typeof SEEKING): MethodReader => async (cx, { e, of: from, scope }) => {
  const token = `\`${name}\``;
  const argument = onlyArgument(cx, e, `write \`xs.${name}(x)\``);
  const items = argument && (await from());
  if (!items) return undefined;
  const { list, item: k } = items;
  const at = cx.where(e);
  const read = await cx.read.operand(cx, argument, innerOf(k), scope);
  if (!read) return undefined;
  if (k.k === "maybe" && isOpenable(read)) return cx.refuse(e, `\`${e.getText()}\` compares two values that may both be absent`, "look for a value that is never absent, or test the items with `some` or `findIndex`");
  const sought = plainOnly(cx, argument, read, scope);
  if (!sought) return undefined;
  const tags = name === "includes" && declOf(cx, k)?.kind === "enum" && (await textOf(cx, argument)) === undefined ? tagsListed(list) : undefined;
  if (tags) {
    const why = unlike(token, k, sought.k);
    return why ? cx.refuse(e, ...why) : { v: "is", of: sought.value, type: k, tags, at };
  }
  const item = itemHeld(k, at, scope);
  const body = await isSought(cx, e, token, { value: item, k }, sought, scope);
  return body && { v: "over", how: SEEKING[name], list, item: item.name, k, body, at };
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

/** The items of `list` last first, as `e` reads them. */
const lastFirst = (cx: Context, e: CallExpression, list: Value): Value => ({ v: "reverse", list: uncopied(list), at: cx.where(e) });

/** `xs.toReversed()`: the items last first, as an array of their own. */
const reversed: MethodReader = async (cx, { e, of }) => {
  const items = await of();
  return items && lastFirst(cx, e, items.list);
};

/** The position in `items` of what is at `found` in them last first, where -1 is nowhere in both: `found === -1 ? -1 : xs.length - 1 - found`. */
const fromStart = (cx: Context, e: CallExpression, items: Items, found: Value, scope: Scope): Promise<Value | undefined> => {
  const at = cx.where(e);
  const int = (value: number): Value => ({ v: "lit", k: INT, value, at });
  const less = (from: Value, by: Value): Value => ({ v: "op", op: "int.sub", args: [from, by], at });
  const length = widened(cx, { value: countOf(cx, e, items), k: NAT }, INT).value;
  return readOnce(at, { value: found, k: INT }, scope, ({ value: place }) => {
    const nowhere: Value = { v: "op", op: "int.eq", args: [place, int(-1)], at };
    return pickedBy(cx, e, nowhere, [{ value: int(-1), k: INT }, { value: less(less(length, int(1)), place), k: INT }]);
  }, "place");
};

/** A method that looks from an array's end: `look` in its items last first, and `placed`, where it finds a position, turns that into one from the start. */
const fromLast = (look: MethodReader, placed?: typeof fromStart): MethodReader => async (cx, call) => {
  const { e } = call;
  const read = await call.of();
  if (!read) return undefined;
  const items: Items = { ...read, list: uncopied(read.list) };
  const found = await look(cx, { ...call, of: () => Promise.resolve({ ...items, list: lastFirst(cx, e, items.list) }) });
  return found && placed ? placed(cx, e, items, found, call.scope) : found;
};

/** `look`, whose callback can't take the item's position: that counts from the start, and in the items last first it would count from the end. */
const withoutIndex = (look: MethodReader): MethodReader => async (cx, call) => {
  const [callback] = call.e.arguments;
  const read = callback && (await callbackIn(cx, call.e, callback, ITEM_CALLBACK, call.scope));
  if (callback && !read) return undefined;
  return callback && read?.index
    ? cx.refuse(callback, "the index here counts from the start, and this reads the list from the end", "use findIndex on a reversed copy, or a loop")
    : look(cx, call);
};

/** `xs.toSorted((a, b) => a.n - b.n)`: the items in the order the comparator says, as an array of their own. */
const sorted: MethodReader = async (cx, { e, of, scope }) => {
  const items = await of();
  return items && ordered(cx, e, { ...items, list: uncopied(items.list) }, scope);
};

/** The methods whose resulting array nothing else holds, those that aren't translated included: a call of one is refused for itself. `reverse`, `sort` and `fill` give the array they are called on, and are read only where nothing else holds that. */
const GIVES_NEW: ReadonlySet<string> = new Set(["filter", "map", "flat", "flatMap", "slice", "concat", "toReversed", "toSorted", "toSpliced", "with", "reverse", "sort", "fill", "split"]);

/** Whether `e` writes an array that nothing else can hold: a literal, or what a method just built. */
const isNew = (e: Expression): boolean => {
  const written = bare(e);
  const method = methodIn(written);
  return isArrayLiteralExpression(written) || (method !== undefined && GIVES_NEW.has(method.name.text));
};

/** `xs.reverse()`, `xs.sort(by)` or `xs.fill(x)` used as a value, which `anew` reads. It changes `xs` in place, so `xs` is an array just made, or a local's own that isn't read after it. */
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
  ["findLast", withoutIndex(fromLast(overEach("find")))],
  ["findLastIndex", withoutIndex(fromLast(overEach("findIndex"), fromStart))],
  ["map", overEach("map")],
  ["flat", flat],
  ["flatMap", flatMapped],
  ["reduce", folded],
  ["includes", seeking("includes")],
  ["indexOf", seeking("indexOf")],
  ["lastIndexOf", fromLast(seeking("lastIndexOf"), fromStart)],
  ["at", byPosition("at")],
  ["slice", byPosition("slice")],
  ["concat", concatenated],
  ["join", joined],
  ["toReversed", reversed],
  ["reverse", inPlace("reverse", reversed)],
  ["toSorted", sorted],
  ["sort", inPlace("sort", sorted)],
  ["toSpliced", spliced],
  ["with", replaced],
  ["fill", inPlace("fill", filled)],
]);

/** The refusal of each array method that has a fix of its own, by its name. Those that are translated on a line of their own, or as what a loop goes over, are refused here as values. */
const REFUSED_METHODS: ReadonlyMap<string, Refusal> = new Map([
  ["push", { what: "`push` used as a value", fix: "put the `push` on a line of its own, and read the array's `length` after it" }],
  ["unshift", { what: "`unshift` used as a value", fix: "put the `unshift` on a line of its own, and read the array's `length` after it" }],
  ["forEach", { what: "`forEach` used as a value", fix: "put the `forEach` on a line of its own: it gives no result" }],
  ["entries", { what: "`entries` on an array", fix: "write `for (const [i, x] of xs.entries())`" }],
  ["keys", { what: "`keys` on an array", fix: "write `for (const i of xs.keys())`" }],
  ["pop", { what: "`pop` inside an expression, or beside another use of its array,", fix: "hold the item in a const of its own first: `const last = xs.pop()`" }],
  ["shift", { what: "`shift` inside an expression, or beside another use of its array,", fix: "hold the item in a const of its own first: `const first = xs.shift()`" }],
  ["splice", { what: "`splice`'s result", fix: "read the items with `slice` first, and put the `splice` on a line of its own" }],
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
