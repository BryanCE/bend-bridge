/**
 * The callbacks that array methods take: how one is written, what it names its parameters, and those names as variables.
 *
 * @module
 */
import { ModifierFlags, getCombinedModifierFlags } from "typescript/ast";
import type { ArrowFunction, BindingName, Expression, Identifier } from "typescript/ast";
import { isArrowFunction, isIdentifier, isPropertyAccessExpression } from "typescript/ast/is";
import type { K, Stmt } from "@bend-bridge/core";
import { bind, type Context, type Local, NAT, type Refusal, type Scope } from "./context.ts";
import { bare, returnedBy } from "./syntax.ts";

/** What a callback is given: an item of the array, the item's position, or the value a `reduce` has so far. */
type Given = "item" | "index" | "running";

/** How a method's callback is written: what it `takes` before the array itself, in order, and the fix for one that is written any other way. */
export type CallbackForm = { readonly takes: readonly Given[]; readonly fix: string };

export const ROUND: CallbackForm = { takes: ["item", "index"], fix: "write a for...of loop" };

export const NO_ITEM = "a callback that doesn't take the item";

/** What a callback names what it is given. An item can be taken apart by a pattern. */
type Parameters = { readonly items: readonly BindingName[]; readonly index: Identifier | undefined; readonly running: Identifier | undefined };

/** The arrow function that `e`, an array method's callback, writes; or why the callback is refused, when it isn't one of the `form` its method takes. */
const arrowIn = (e: Expression, { takes, fix }: CallbackForm): ArrowFunction | Refusal => {
  const written = bare(e);
  if (isIdentifier(written) || isPropertyAccessExpression(written)) return { what: `a function passed by name (\`${written.getText()}\`)`, fix };
  if (!isArrowFunction(written)) return { what: "a callback that isn't an arrow function", fix };
  if ((getCombinedModifierFlags(written) & ModifierFlags.Async) !== 0) return { what: "an async callback", fix };
  if (written.parameters.length > takes.length) return { what: "a callback that takes the array itself", fix: "read the array by its own name" };
  const isPlain = written.parameters.every((p) => !p.dotDotDotToken && !p.questionToken && !p.initializer);
  return isPlain ? written : { what: "a callback parameter that is optional, or takes the rest of them,", fix };
};

/** What `written`, a callback of this form, names its parameters; or why one is refused. */
const parametersOf = (written: ArrowFunction, { takes, fix }: CallbackForm): Parameters | Refusal => {
  const items: BindingName[] = [];
  const named: { index?: Identifier; running?: Identifier } = {};
  for (const [i, { name }] of written.parameters.entries()) {
    const given = takes[i];
    if (given === undefined || given === "item") items.push(name);
    else if (isIdentifier(name)) named[given] = name;
    else return given === "index" ? { what: "a callback parameter that isn't a plain name", fix } : { what: "a pattern in place of `reduce`'s running value", fix: "name the running value, and read its parts from that" };
  }
  return { items, index: named.index, running: named.running };
};

/** What `e`, the callback of a `forEach`, names or takes apart as its item, what it names the item's position, if it takes that, and the body it runs for each; or why the callback is refused. */
export const roundIn = (e: Expression): { readonly item: BindingName; readonly index: Identifier | undefined; readonly body: ArrowFunction["body"] } | Refusal => {
  const written = arrowIn(e, ROUND);
  if ("what" in written) return written;
  const named = parametersOf(written, ROUND);
  if ("what" in named) return named;
  const [item] = named.items;
  return item ? { item, index: named.index, body: written.body } : { what: NO_ITEM, fix: ROUND.fix };
};

/** What an array method's callback names its parameters, and the expression it gives for them; or why the callback is refused, when it isn't one of the `form` the method takes. */
export const callbackIn = (e: Expression, form: CallbackForm): (Parameters & { readonly gives: Expression }) | Refusal => {
  const written = arrowIn(e, form);
  if ("what" in written) return written;
  const named = parametersOf(written, form);
  if ("what" in named) return named;
  const gives = returnedBy(written);
  return gives ? { ...named, gives } : { what: "a callback with more than a `return` in its body", fix: form.fix };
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
