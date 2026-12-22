/**
 * What gives a local a new value: `x = value`, `x.f = value`, `x += value`, `x++` and their like, and `xs.push(value)`, `xs.unshift(value)`, `xs.reverse()` and `xs.sort(by)` on a local's own array, and `seen.add(value)` on a local `Set`. Any other target is refused, with why.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { CallExpression, Expression, Identifier, PropertyAccessExpression } from "typescript/ast";
import { isBinaryExpression, isCallExpression, isElementAccessExpression, isIdentifier, isPropertyAccessExpression, isVariableDeclaration } from "typescript/ast/is";
import { innerOf } from "@bend-bridge/core";
import type { K, Value } from "@bend-bridge/core";
import { itemsOf } from "./arrays.ts";
import { type Advice, type Context, kindName, nameIn, type Run, type Scope, symbolRead } from "./context.ts";
import { arrayChanged, arrayReordered, type Change, fieldSet, refused, type Reordering, seenElsewhere } from "./fresh.ts";
import type { Items } from "./items.ts";
import { withField, withItems } from "./literals.ts";
import { ARITHMETIC, calculating, COMPOUND, noArithmetic } from "./operators.ts";
import { belowNat, forPlace, lifted, refuseOptional } from "./optional.ts";
import { setAfterAdd, type SetLocal } from "./sets.ts";
import { ordered } from "./sorting.ts";
import { bare, fieldPathIn, methodIn, stepIn } from "./syntax.ts";
import { unknownName } from "./values.ts";

/** Why `target`, which is no field, can't be assigned to: only a `let` local can. */
const unassignable = async (cx: Context, target: Expression, scope: Scope): Promise<undefined> => {
  const text = target.getText();
  if (isElementAccessExpression(target)) return cx.refuse(target, `\`${text}\` is an item of an array or object, and it is assigned here`, "build a new array with the changed item");
  if (!isIdentifier(target)) return cx.refuse(target, "destructuring isn't translated yet", "assign one local at a time");
  const name = await nameIn(cx, target, scope);
  const local = name === undefined ? undefined : scope.locals.get(name);
  if (local?.by === "index") return cx.refuse(target, `the loop's own update is the only place \`${text}\` changes`, "copy it into a let local first");
  return local ? cx.refuse(target, `\`${text}\` is a ${local.by}, and it is assigned here`, "copy it into a let local first") : unknownName(cx, target);
};

/** An assignment: what it assigns to, the expression its value comes from, and that value, for a target declared as a `k`. */
type Assignment = { readonly to: Expression; readonly from: Expression; readonly valueFor: (k: K) => Promise<Value | undefined> };

/** What the step `e` gives `target`: 1 more or 1 less than it has. */
const stepped = async (cx: Context, e: Expression, { target, by }: { readonly target: Expression; readonly by: "+" | "-" }, scope: Scope): Promise<Value | undefined> => {
  const now = await cx.read.operand(cx, target, undefined, scope);
  if (!now) return undefined;
  const { value, k } = now;
  if (k.k === "maybe") return refuseOptional(cx, target, k, scope);
  const op = calculating(k, by === "+" ? "add" : "sub");
  if (!op) return cx.refuse(e, ...noArithmetic(`${by}${by}`, k));
  const at = cx.where(e);
  return { v: "op", op, args: [value, { v: "lit", k, value: 1, at }], at };
};

/** The assignment `e` makes: `x = value`, `x += value` and its like, or `x++` and its like. Undefined when it makes none. */
export const assignmentIn = (cx: Context, e: Expression, scope: Scope): Assignment | undefined => {
  const step = stepIn(e);
  if (step) return { to: step.target, from: e, valueFor: () => stepped(cx, e, step, scope) };
  if (!isBinaryExpression(e)) return undefined;
  if (e.operatorToken.kind === SyntaxKind.EqualsToken) return { to: e.left, from: e.right, valueFor: async (k) => forPlace(cx, e.right, await cx.read.operand(cx, e.right, k, scope), k, scope)?.value };
  const compound = COMPOUND.get(e.operatorToken.kind);
  return compound === undefined ? undefined : { to: e.left, from: e, valueFor: (k) => cx.read.calculated(cx, e, ARITHMETIC.get(compound), k, scope) };
};

/** How an array method changes an array in place: the change that the call `whole` makes to `array`, and the array that `items` are after it. */
type Rearranging = {
  readonly change: (whole: Expression, array: Expression) => Change;
  readonly after: (cx: Context, items: Items, whole: CallExpression, scope: Scope) => Promise<Value | undefined>;
};

/** `method`, which adds items at one `end` of an array. `anew` writes the array with an item `x` added instead. */
const adding = (method: string, end: "first" | "last", anew: (array: string) => string): Rearranging => ({
  change: (whole, array) => arrayChanged(whole, method, array, anew(array.getText())),
  after: (cx, items, whole, scope) => withItems(cx, items, [...whole.arguments], end, cx.where(whole), scope),
});

/** The method `how`, which puts an array's items in another order. */
const reordering = (how: Reordering["how"], after: Rearranging["after"]): Rearranging => ({ change: (whole, array) => arrayReordered(whole, how, array), after });

/** Each array method that is translated as a change in place, by its name. */
const REARRANGES: ReadonlyMap<string, Rearranging> = new Map([
  ["push", adding("push", "last", (array) => `[...${array}, x]`)],
  ["unshift", adding("unshift", "first", (array) => `[x, ...${array}]`)],
  ["reverse", reordering("reverse", (cx, { list }, whole) => Promise.resolve({ v: "reverse", list, at: cx.where(whole) }))],
  ["sort", reordering("sort", (cx, items, whole, scope) => ordered(cx, whole, items, scope))],
]);

/** A change to an array in place: the call that makes it, the array, and how its method changes it. */
type Rearrangement = { readonly whole: CallExpression; readonly array: Expression; readonly how: Rearranging };

/** The change that the call `e` makes to an array in place; undefined when it is no call of a method that is translated as one. */
export const rearrangementIn = (e: Expression): Rearrangement | undefined => {
  const access = methodIn(e);
  const how = access && REARRANGES.get(access.name.text);
  return how && isCallExpression(e) ? { whole: e, array: bare(access.expression), how } : undefined;
};

/** What the call `e` of `add` adds to; undefined for any other expression. */
const addedTo = (e: Expression): Expression | undefined => {
  const method = methodIn(e);
  return method?.name.text === "add" ? bare(method.expression) : undefined;
};

/** What `e` gives a new value, by an assignment, by changing an array in place or by adding to a `Set`; undefined when it does none of those. */
export const changedBy = (cx: Context, e: Expression, scope: Scope): Expression | undefined => assignmentIn(cx, e, scope)?.to ?? rearrangementIn(e)?.array ?? addedTo(e);

/** What `assignment`, which `e` makes, gives a target of type `held`. TypeScript takes any number for any other, so `misfit` says why one of another type `k` is refused. */
const given = async (cx: Context, e: Expression, assignment: Assignment, held: K, misfit: (k: K) => Advice | Promise<Advice>, scope: Scope): Promise<Value | undefined> => {
  const v = await assignment.valueFor(held);
  const k = v && (await cx.read.kindOf(cx, v, assignment.from, scope));
  if (!k) return undefined;
  const read = lifted(cx, { value: v, k }, held);
  const inner = innerOf(read.k);
  return inner.k !== "num" || kindName(inner) === kindName(innerOf(held)) ? read.value : cx.refuse(e, ...(await misfit(read.k)));
};

/** Why `target`, a `let` local of type `held`, can't be given a number of type `k`. With no type written, its first value gave it one: `let n = 0` is a Nat here. */
const localMisfit = async (cx: Context, target: Identifier, held: K, k: K): Promise<Advice> => {
  const declared = await (await symbolRead(cx, target))?.declarations[0]?.resolve();
  const below = declared && isVariableDeclaration(declared) && declared.type ? belowNat(target.text, k, held) : undefined;
  return below ?? [`\`${target.text}\` is a ${kindName(held)}, and it is assigned a ${kindName(k)}`, `declare it with its type, e.g. \`let ${target.text}: ${kindName(k)} = ...\``];
};

/** The run of `e`, which gives variable `name` a new value: a tag tested before it says nothing of that. */
const setTo = (cx: Context, e: Expression, name: string, value: Value, scope: Scope): Run => {
  scope.tested.delete(name);
  return { stmts: [{ s: "set", name, value, at: cx.where(e) }], scope };
};

/** What `e` does, a `seen.add(x)` on a line of its own. Nothing but its local holds the `Set`, so the local is given the items it has after that, `const` or not. */
export const addToSet = async (cx: Context, e: CallExpression, on: Expression, set: SetLocal, scope: Scope): Promise<Run | undefined> => {
  const value = await setAfterAdd(cx, e, on, set, scope);
  return value && setTo(cx, e, set.name, value, scope);
};

/** What a call does that changes an array in place. Nothing but its local holds the array, so the local is given the array it is after that, `const` or not. */
export const rearrange = async (cx: Context, { whole: e, array, how }: Rearrangement, scope: Scope): Promise<Run | undefined> => {
  const { root } = fieldPathIn(array);
  const name = isIdentifier(root) ? await nameIn(cx, root, scope) : undefined;
  if (isIdentifier(root) && name === undefined) return unknownName(cx, root);
  const local = name === undefined ? undefined : scope.locals.get(name);
  const change = how.change(e, array);
  if (!isIdentifier(array) && local?.by !== "parameter") return cx.refuse(e, ...refused(change, "only an array that a local holds can be changed", change.caller));
  const why = await seenElsewhere(cx, change, array, [], local?.by);
  if (why) return cx.refuse(e, ...why);
  const items = await itemsOf(cx, array, scope);
  const value = items && (await how.after(cx, items, e, scope));
  return local && name !== undefined && value ? setTo(cx, e, name, lifted(cx, { value, k: { k: "array", item: items.item } }, local.k).value, scope) : undefined;
};

/** What `e` does, which sets the field `target` by `assignment`. Nothing but its local holds the object, so the local is given a new one with the field in it, `const` or not. */
const setField = async (cx: Context, e: Expression, target: PropertyAccessExpression, assignment: Assignment, scope: Scope): Promise<Run | undefined> => {
  const { root, fields } = fieldPathIn(target);
  const name = isIdentifier(root) ? await nameIn(cx, root, scope) : undefined;
  if (isIdentifier(root) && name === undefined) return unknownName(cx, root);
  const local = name === undefined ? undefined : scope.locals.get(name);
  const { from } = assignment;
  const why = await seenElsewhere(cx, fieldSet(e, target, from), root, fields.slice(0, -1), local?.by);
  if (why) return cx.refuse(target, ...why);
  const misfit = (held: K, k: K): Advice => belowNat(from.getText(), k, held) ?? [`\`${target.getText()}\` is a ${kindName(held)}, and it is assigned a ${kindName(k)}`, `assign it a ${kindName(held)}`];
  /** What a place of type `want` holds once the rest of the path is set in it: the value itself, when there is none. */
  const within = (want: K, [access, ...deeper]: readonly PropertyAccessExpression[]): Promise<Value | undefined> =>
    access ? withField(cx, access, from, want, (k) => within(k, deeper), scope) : given(cx, e, assignment, want, (k) => misfit(want, k), scope);
  const value = local && (await within(local.k, fields));
  return name !== undefined && value ? setTo(cx, e, name, value, scope) : undefined;
};

/** What `e` does, which makes `assignment`: it sets a `let` local or a field of a local's own object, or is refused. */
export const setBy = async (cx: Context, e: Expression, assignment: Assignment, scope: Scope): Promise<Run | undefined> => {
  const target = bare(assignment.to);
  if (isPropertyAccessExpression(target)) return setField(cx, e, target, assignment, scope);
  if (!isIdentifier(target)) return unassignable(cx, target, scope);
  const name = await nameIn(cx, target, scope);
  const local = name === undefined ? undefined : scope.locals.get(name);
  if (name === undefined || local?.by !== "let") return unassignable(cx, target, scope);
  const value = await given(cx, e, assignment, local.k, (k) => localMisfit(cx, target, local.k, k), scope);
  return value && setTo(cx, e, name, value, scope);
};
