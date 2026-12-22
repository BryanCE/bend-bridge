/**
 * A `Set` that a local of the function holds, read as a list with no repeats, in the order its items were added: how one starts, what it holds, and what is refused of it.
 *
 * @module
 */
import { SymbolFlags } from "typescript/async";
import type { Type } from "typescript/async";
import type { CallExpression, Expression, NewExpression, Node, PropertyAccessExpression, VariableDeclaration } from "typescript/ast";
import { isForOfStatement, isIdentifier, isNewExpression } from "typescript/ast/is";
import type { K, Value } from "@bend-bridge/core";
import { itemWhere, onlyArgument } from "./arrays.ts";
import { type Advice, type Context, declOf, hold, isGlobal, kindName, nameFor, nameIn, type Operand, PASS_RESULT, presentTypeAt, refuseForm, type Refusal, sameKind, type Scope } from "./context.ts";
import type { Items } from "./items.ts";
import { equality, unlike } from "./operators.ts";
import { plainOnly, widened } from "./optional.ts";
import { bare } from "./syntax.ts";

/** A local that holds a `Set`: its name in the IR, and its items. */
export type SetLocal = Items & { readonly name: string };

const LEAVES = "a Set crosses out of the function here";

/** Why the `Set` that `text` names is refused where it is used whole. */
export const setLeaves = (text: string): Advice => [LEAVES, `read its items as an array: \`[...${text}]\``];

/** Why a parameter that is a `Set` is refused. */
export const SET_PARAMETER: Advice = [LEAVES, "take an array, and start a local Set from it: `const seen = new Set(xs)`"];

/** Why a result that is a `Set` is refused. */
export const SET_RESULT: Advice = [LEAVES, "return an array of its items: `[...seen]`"];

/** Why the `Set` that `e` writes is refused, where no local of the function holds it. */
export const setUnheld = (e: Expression): Advice => [`\`${e.getText()}\` is a Set that no local of this function holds`, "hold it in a const of the function first, e.g. `const seen = new Set(xs)`"];

/** The refusal of each method of a `Set` that has a fix of its own, by its name. `add` is translated on a line of its own, and is refused here as a value. */
const REFUSED_METHODS: ReadonlyMap<string, Refusal> = new Map([
  ["add", { what: "`add` used as a value", fix: "put each `add` on a line of its own, and use the Set after it" }],
  ["delete", { what: "`delete`, which takes an item out of a Set,", fix: "build an array without the item: `[...seen].filter((x) => x !== item)`" }],
  ["clear", { what: "`clear`, which empties a Set,", fix: "start a new one: `const next = new Set<string>()`" }],
  ["forEach", { what: "`forEach` on a Set", fix: "write `for (const x of seen)`" }],
  ...["values", "keys", "entries"].map((name) => [name, { what: `\`${name}\` on a Set`, fix: "go over the Set itself: `for (const x of seen)`, or `[...seen]`" }] as const),
]);

/** Why method `name` of a `Set` is refused; undefined for `has`, the one that gives a value. */
const noSetMethod = (name: string): Refusal | undefined => (name === "has" ? undefined : (REFUSED_METHODS.get(name) ?? { what: `\`${name}\` on a Set`, fix: PASS_RESULT }));

/** Whether `type` is JavaScript's own `Set`, or a `ReadonlySet`. */
export const isSetType = async (cx: Context, type: Type): Promise<boolean> => {
  const id = (await type.getSymbol())?.id;
  if (id === undefined) return false;
  for (const name of ["Set", "ReadonlySet"]) if ((await cx.checker.resolveName(name, SymbolFlags.Type))?.id === id) return true;
  return false;
};

/** Whether `method` is one of a `Set`'s, which may be absent. */
export const isOnSet = async (cx: Context, method: PropertyAccessExpression): Promise<boolean> => isSetType(cx, await presentTypeAt(cx, method.expression));

/** Why `method`, called on a line of its own, is refused; undefined when it isn't a method of a `Set`, or is one that is translated. */
export const setMethodRefusal = async (cx: Context, method: PropertyAccessExpression): Promise<Refusal | undefined> => ((await isOnSet(cx, method)) ? noSetMethod(method.name.text) : undefined);

/** The local `Set` that `e` names; undefined for any other expression. */
export const setNamed = async (cx: Context, e: Expression, scope: Scope): Promise<SetLocal | undefined> => {
  const id = bare(e);
  const name = isIdentifier(id) ? await nameIn(cx, id, scope) : undefined;
  const item = name === undefined ? undefined : scope.locals.get(name)?.setOf;
  return name !== undefined && item ? { name, item, list: { v: "var", name, at: cx.where(id) } } : undefined;
};

/** The `new Set` that `e` writes; undefined for any other expression. */
export const newSetIn = async (cx: Context, e: Expression): Promise<NewExpression | undefined> => {
  const written = bare(e);
  return isNewExpression(written) && isIdentifier(written.expression) && (await isGlobal(cx, written.expression, "Set")) ? written : undefined;
};

/** What the items of a `Set` that JavaScript tells apart by identity are called; undefined for items it compares by value. */
const heldByIdentity = (cx: Context, k: K): string | undefined => {
  switch (k.k) {
    case "array": return "arrays";
    case "map": return "maps";
    case "date": return "dates";
    case "ref": {
      const kind = declOf(cx, k)?.kind;
      return kind === "enum" || kind === "either" ? undefined : kind === "tuple" ? "arrays" : "records";
    }
    case "maybe": return heldByIdentity(cx, k.inner);
    case "string":
    case "bool":
    case "num": return undefined;
  }
};

/** Why a `Set` of `k`s is refused; undefined when bend-ts can tell two of them apart as JavaScript does. */
const noSetOf = (cx: Context, k: K): Advice | undefined => {
  const items = heldByIdentity(cx, k);
  if (items) return [`a Set of ${items} compares by identity`, "hold a string or a number that tells them apart, such as an id"];
  return equality(cx, k) ? undefined : [`a Set of ${kindName(k)} values isn't translated yet`, "hold strings, booleans, or Nat, U32 or Int values"];
};

/** Whether `set` holds `sought`, a value of its items' type, as `e` asks. */
const holding = (cx: Context, e: Node, set: Items, sought: Value, scope: Scope): Value | undefined => {
  const same = equality(cx, set.item);
  return same && itemWhere("some", set, (item) => same(item, sought, e, scope), cx.where(e), scope);
};

/** The items of `set` once `e` adds `added`: as they are where it has that, and else with it as the last. */
const withAdded = (cx: Context, e: Node, set: Items, added: Value, scope: Scope): Value | undefined => {
  const { list, item: k } = set;
  const at = cx.where(e);
  const cond = holding(cx, e, set, added, scope);
  return cond && { v: "pick", cond, yes: list, no: { v: "join", k, parts: [list, { v: "list", k, items: [added], at }], at }, at };
};

/** The one argument that `e`, a call of a `Set`'s method, is given, as a value of the type `k` of the items. */
const itemGiven = async (cx: Context, e: CallExpression, method: string, k: K, scope: Scope): Promise<Value | undefined> => {
  const only = onlyArgument(cx, e, `write \`seen.${method}(x)\``);
  const read = only && plainOnly(cx, only, await cx.read.operand(cx, only, k, scope), scope);
  if (!read) return undefined;
  const given = widened(cx, read, k);
  const why = unlike(`\`${method}\``, k, given.k);
  return why ? cx.refuse(e, ...why) : given.value;
};

/** A call of a `Set`'s `method` whose result is used. */
export const setCall = async (cx: Context, e: CallExpression, method: PropertyAccessExpression, scope: Scope): Promise<Value | undefined> => {
  const refused = noSetMethod(method.name.text);
  if (refused) return refuseForm(cx, e, refused);
  const set = await setNamed(cx, method.expression, scope);
  if (!set) return cx.refuse(e, ...setUnheld(method.expression));
  const sought = await itemGiven(cx, e, "has", set.item, scope);
  return sought && holding(cx, e, set, sought, scope);
};

/** Whether a loop around `whole` goes over `set` itself: JavaScript goes on to what the loop adds to it, and Bend goes over the items it started with. */
const isLoopedOver = async (cx: Context, whole: Node, { name }: SetLocal, scope: Scope): Promise<boolean> => {
  for (let n: Node | undefined = whole.parent; n; n = n.parent) if (isForOfStatement(n) && (await setNamed(cx, n.expression, scope))?.name === name) return true;
  return false;
};

/** The items of `set` after `e`, a `seen.add(x)` on a line of its own. */
export const setAfterAdd = async (cx: Context, e: CallExpression, on: Expression, set: SetLocal, scope: Scope): Promise<Value | undefined> => {
  const text = bare(on).getText();
  if (await isLoopedOver(cx, e, set, scope)) return cx.refuse(e, `\`add\` changes \`${text}\` here, and the loop around it goes over \`${text}\``, `loop over a copy: [...${text}]`);
  const added = await itemGiven(cx, e, "add", set.item, scope);
  return added && withAdded(cx, e, set, added, scope);
};

/** The type of the items of the `Set` that `d` declares, or that is written with no local to hold it, or undefined where bend-ts has no such `Set`. */
const itemsDeclared = async (cx: Context, d: VariableDeclaration | NewExpression): Promise<K | undefined> => {
  const named = isNewExpression(d) ? d : d.name;
  const type = await cx.checker.getTypeAtLocation(named);
  const written = named.getText();
  const [item] = (await isSetType(cx, type)) && type.isTypeReference() ? await cx.checker.getTypeArguments(type) : [];
  if (!item) return cx.refuse(d, `\`${written}\` is given a new Set, and its type isn't one`, "leave its type out, or write `Set<...>`");
  const k = await cx.kindOfType(item, `${cx.where(d)} items of ${written}`, written);
  const why = k && noSetOf(cx, k);
  return why ? cx.refuse(d, ...why) : k;
};

/** `from`, the array of `k`s that `made` starts a `Set` from, with each repeat after the first left out. */
const distinct = (cx: Context, made: NewExpression, from: Value, k: K, scope: Scope): Value | undefined => {
  const at = cx.where(made);
  const to: K = { k: "array", item: k };
  const kept = hold(scope, "kept", { k: to, by: "const" });
  const next = hold(kept.scope, nameFor(k), { k, by: "const" });
  const body = withAdded(cx, made, { list: { v: "var", name: kept.name, at }, item: k }, { v: "var", name: next.name, at }, next.scope);
  return body && { v: "over", how: "fold", list: from, item: next.name, k, acc: kept.name, init: { v: "list", k, items: [], at }, to, body, at };
};

/** The items that the `Set` which `d` declares as the `made` one, or which is `made` with no local to hold it, starts with. */
export const setStarted = async (cx: Context, d: VariableDeclaration | NewExpression, made: NewExpression, scope: Scope): Promise<(Operand & { readonly setOf: K }) | undefined> => {
  const setOf = await itemsDeclared(cx, d);
  if (!setOf) return undefined;
  const k: K = { k: "array", item: setOf };
  const at = cx.where(made);
  const from = made.arguments?.[0];
  if (!from) return { k, setOf, value: { v: "list", k: setOf, items: [], at } };
  const read = plainOnly(cx, from, await cx.read.operand(cx, from, k, scope), scope);
  if (!read) return undefined;
  if (!sameKind(cx, read.k, k)) return cx.refuse(from, `\`${from.getText()}\` is a ${kindName(read.k)}, and this Set starts from a ${kindName(k)}`, `pass it a ${kindName(k)}`);
  const value = distinct(cx, made, read.value, setOf, scope);
  return value && { k, setOf, value };
};

/** The items of the `Set` that `made` writes where they are read and the `Set` itself goes: `[...new Set(xs)]` and `Array.from(new Set(xs))`. */
export const setItems = async (cx: Context, made: NewExpression, scope: Scope): Promise<Items | undefined> => {
  const started = await setStarted(cx, made, made, scope);
  return started && { list: started.value, item: started.setOf };
};
