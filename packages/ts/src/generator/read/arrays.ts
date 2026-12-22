/**
 * An array's methods, its items by position, and the arrays a loop goes over.
 *
 * @module
 */
import { TypeFlags } from "typescript/async";
import { ModifierFlags, getCombinedModifierFlags } from "typescript/ast";
import type { CallExpression, ElementAccessExpression, Expression, Identifier, Node, PropertyAccessExpression } from "typescript/ast";
import { isArrowFunction, isElementAccessExpression, isIdentifier, isPropertyAccessExpression, isSourceFile } from "typescript/ast/is";
import type { K, Value } from "@bend-bridge/core";
import { textOf } from "./constants.ts";
import { type Advice, bind, type Context, declOf, hold, kindName, membersAt, nameFor, type Operand, refuseForm, type Scope } from "./context.ts";
import { comparing, noComparison, noLiteral, unlike } from "./operators.ts";
import { natIn, openedIn, orUndefined, plainOnly, widened } from "./optional.ts";
import { bare, negativeIn, returnedBy } from "./syntax.ts";

/** The array methods that read as an `over` of the same name. */
type CallbackMethod = "some" | "every" | "filter" | "map";

const isCallbackMethod = (name: string): name is CallbackMethod => name === "some" || name === "every" || name === "filter" || name === "map";

/** The array methods that take positions. */
type PositionMethod = "at" | "slice";

const isPositionMethod = (name: string): name is PositionMethod => name === "at" || name === "slice";

const WRITE_CALLBACK = "write the callback as (x) => <expression>";

const WHOLE_POSITIONS = "pass whole-number positions that are not negative";

export const PASS_RESULT = "compute it outside the proven function and pass the result in";

/** The array methods a loop does the work of. */
const LOOPED: ReadonlySet<string> = new Set(["reduce", "find", "forEach"]);

/** Why array method `name` is refused; undefined for one that is translated. */
export const noMethod = (name: string): Advice | undefined => name === "includes" || isCallbackMethod(name) || isPositionMethod(name) ? undefined : [`\`${name}\` on an array isn't translated yet`, LOOPED.has(name) ? "write a for...of loop" : PASS_RESULT];

/** What an array method's callback names its item, and the expression it gives for it; or what the callback is called, when it is any other kind. */
const callbackIn = (e: Expression): { readonly item: Identifier; readonly gives: Expression } | string => {
  const written = bare(e);
  if (isIdentifier(written) || isPropertyAccessExpression(written)) return `a function passed by name (\`${written.getText()}\`)`;
  if (!isArrowFunction(written)) return "a callback that isn't an arrow function";
  if ((getCombinedModifierFlags(written) & ModifierFlags.Async) !== 0) return "an async callback";
  const [param, ...more] = written.parameters;
  if (!param) return "a callback that doesn't take the item";
  if (more.length) return "a callback with an index parameter";
  if (!isIdentifier(param.name) || param.dotDotDotToken || param.questionToken || param.initializer) return "a callback parameter that isn't a plain name";
  const gives = returnedBy(written);
  return gives ? { item: param.name, gives } : "a callback with more than a `return` in its body";
};

/** Whether `method` is one of an array's, which may be absent. */
export const isOnArray = async (cx: Context, method: PropertyAccessExpression): Promise<boolean> => cx.checker.isArrayType(await cx.checker.getNonNullableType(await cx.checker.getTypeAtLocation(method.expression)));

/** An array, and the type of its items. */
type Items = { readonly list: Value; readonly item: K };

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
    : { value: { v: "at", list, index, at: cx.where(read) }, k: orUndefined(item) };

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

/** Refuse `read`, an `xs[i]` or a name a pattern gives an item, unless TypeScript says it can be undefined: there, or at the test that narrows it there. */
const saidAbsent = async (cx: Context, read: Node, of: Operand): Promise<Operand | undefined> => {
  for (const n of sameReads(read)) if ((await membersAt(cx, n)).some((t) => (t.flags & TypeFlags.Undefined) !== 0)) return of;
  return cx.refuse(read, `\`${read.getText()}\` can be undefined, and TypeScript doesn't say so here`, "turn on noUncheckedIndexedAccess in your tsconfig, or loop over the array with for...of");
};

/** The item that `name`, in an array pattern, takes at position `index`. */
export const itemNamed = async (cx: Context, name: Identifier, items: Items, index: Value): Promise<Operand | undefined> => {
  const read = itemAt(cx, name, items, index);
  return read && saidAbsent(cx, name, read);
};

/** `xs[i]`. */
export const indexed = async (cx: Context, e: ElementAccessExpression, scope: Scope): Promise<Value | undefined> => {
  const of = plainOnly(cx, e.expression, await cx.read.operand(cx, e.expression, undefined, scope), scope);
  if (!of) return undefined;
  if (of.k.k !== "array") return refuseForm(cx, e, { what: `indexing a ${kindName(of.k)} (\`${e.getText()}\`)`, fix: `index an array, or ${PASS_RESULT}` });
  const index = await positionIn(cx, e.argumentExpression, scope);
  const read = index && itemAt(cx, e, { list: of.value, item: of.k.item }, index);
  if (!read) return undefined;
  const known = openedIn(scope, read.value);
  return known === read.value ? (await saidAbsent(cx, e, read))?.value : known;
};

/** `xs.at(i)`, or `xs.slice(from)` and `xs.slice(from, to)`. TypeScript always says that `at` can give undefined. */
const byPosition = async (cx: Context, e: CallExpression, how: PositionMethod, items: Items, scope: Scope): Promise<Value | undefined> => {
  const [first, second, ...more] = e.arguments;
  if (!first || more.length || (how === "at" && second)) return cx.refuse(e, `\`${how}\` takes ${how === "at" ? "one position" : "one or two positions"}, and it is given ${e.arguments.length}`, WHOLE_POSITIONS);
  const from = await positionIn(cx, first, scope);
  if (!from) return undefined;
  if (how === "at") return itemAt(cx, e, items, from)?.value;
  const to = second && (await positionIn(cx, second, scope));
  return second && !to ? undefined : { v: "slice", list: items.list, from, ...(to && { to }), at: cx.where(e) };
};

/** `xs.some((x) => cond)` and its like: `callback`'s expression, with its parameter as the item. */
const overEach = async (cx: Context, e: CallExpression, how: CallbackMethod, callback: Expression, { list, item: k }: Items, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const read = callbackIn(callback);
  if (typeof read === "string") return cx.refuse(callback, `${read} isn't translated yet`, WRITE_CALLBACK);
  const symbol = await cx.checker.getSymbolAtLocation(read.item);
  if (!symbol) return undefined;
  const { name: item, scope: inside } = bind(scope, symbol, read.item.text, { k, by: "parameter" });
  const at = cx.where(e);
  if (how === "map") {
    const body = await cx.read.value(cx, read.gives, want?.k === "array" ? want.item : undefined, inside);
    const to = body && (await cx.read.kindOf(cx, body, read.gives, inside));
    return to && { v: "over", how, list, item, k, to, body, at };
  }
  const body = await cx.read.condition(cx, read.gives, inside);
  return body && { v: "over", how, list, item, k, body, at };
};

/** `xs.includes(sought)`: whether some item equals it. */
const included = async (cx: Context, e: CallExpression, sought: Expression, { list, item: k }: Items, scope: Scope): Promise<Value | undefined> => {
  const at = cx.where(e);
  const someItem = (test: (item: Value) => Value | undefined): Value | undefined => {
    const { name } = hold(scope, nameFor(k), { k, by: "const" });
    const body = test({ v: "var", name, at });
    return body && { v: "over", how: "some", list, item: name, k, body, at };
  };
  if (declOf(cx, k)?.kind === "enum") {
    const tag = await textOf(cx, sought);
    return tag === undefined ? cx.refuse(e, ...noLiteral("`includes`", k)) : someItem((of) => ({ v: "is", of, type: k, tags: [tag], at }));
  }
  const read = await cx.read.operand(cx, sought, k, scope);
  if (!read) return undefined;
  const wanted = widened(read, k);
  return someItem((value) => {
    const item = widened({ value, k }, wanted.k);
    const how = comparing(item.k, "eq");
    if (!how) return cx.refuse(e, ...noComparison("`includes`", k));
    const why = unlike("`includes`", item.k, wanted.k);
    return why ? cx.refuse(e, ...why) : { v: "op", op: how.op, args: [item.value, wanted.value], at };
  });
};

/** A call of an array's `method`, on the array `of` gives. */
const overItems = async (cx: Context, e: CallExpression, method: PropertyAccessExpression, of: () => Promise<Items | undefined>, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const name = method.name.text;
  const why = noMethod(name);
  if (why) return cx.refuse(e, ...why);
  if (isPositionMethod(name)) {
    const items = await of();
    return items && byPosition(cx, e, name, items, scope);
  }
  const [only, ...more] = e.arguments;
  if (!only || more.length) return cx.refuse(e, `\`${name}\` is translated only with one argument, and it is given ${e.arguments.length}`, name === "includes" ? "write `xs.includes(x)`" : WRITE_CALLBACK);
  const items = await of();
  if (!items) return undefined;
  return isCallbackMethod(name) ? overEach(cx, e, name, only, items, want, scope) : included(cx, e, only, items, scope);
};

/** A call of an array's `method`. */
export const overArray = (cx: Context, e: CallExpression, method: PropertyAccessExpression, want: K | undefined, scope: Scope): Promise<Value | undefined> =>
  overItems(cx, e, method, () => itemsOf(cx, method.expression, scope), want, scope);

/** A call of an array's `method`, on `of`, which was read before it. */
export const overRead = (cx: Context, e: CallExpression, method: PropertyAccessExpression, of: Operand, want: K | undefined, scope: Scope): Promise<Value | undefined> =>
  overItems(cx, e, method, () => Promise.resolve(itemsIn(cx, method.expression, of)), want, scope);
