/**
 * The callbacks that array methods take: how one is written, or named, what it names its parameters, and those names as variables. And the arrow functions that locals hold, which a call or a method uses by name.
 *
 * @module
 */
import { ModifierFlags, getCombinedModifierFlags } from "typescript/ast";
import { SyntaxKind } from "typescript/ast";
import type { ArrowFunction, BindingName, CallExpression, Expression, Identifier, Node } from "typescript/ast";
import { isArrayLiteralExpression, isArrowFunction, isBinaryExpression, isBindingElement, isCallExpression, isIdentifier, isParenthesizedExpression, isPostfixUnaryExpression, isPrefixUnaryExpression, isPropertyAccessExpression, isPropertyAssignment, isReturnStatement, isShorthandPropertyAssignment, isVariableDeclaration } from "typescript/ast/is";
import type { K, Stmt } from "@bend-bridge/core";
import { bind, type Context, type Held, hold, type Local, NAT, type Refusal, refuseForm, type Scope, symbolRead } from "./context.ts";
import { reachOf } from "./fresh.ts";
import { COMPOUND } from "./operators.ts";
import { receivedInPlace } from "./patterns.ts";
import { bare, methodIn, returnedBy, stepIn } from "./syntax.ts";

/** What a callback is given: an item of the array, the item's position, or the value a `reduce` has so far. */
type Given = "item" | "index" | "running";

/** How a method's callback is written: what it `takes` before the array itself, in order, and the fix for one that is written any other way. `named` is the fix for a top-level function passed by its name, where the method can't take one. */
export type CallbackForm = { readonly takes: readonly Given[]; readonly fix: string; readonly named?: string };

export const ROUND: CallbackForm = { takes: ["item", "index"], fix: "write a for...of loop" };

export const NO_ITEM = "a callback that doesn't take the item";

/** Why `written`, a function that is read in place, which a message calls `called`, is refused as async; undefined when it isn't. */
const asyncIn = (written: ArrowFunction, called: string, fix: string): Refusal | undefined => ((getCombinedModifierFlags(written) & ModifierFlags.Async) !== 0 ? { what: `an async ${called}`, fix } : undefined);

/** Why a parameter of `written`, which a message calls `called`, is refused; undefined when each takes just what it is given. */
const parameterRefused = (written: ArrowFunction, called: string, fix: string): Refusal | undefined =>
  written.parameters.every((p) => !p.dotDotDotToken && !p.questionToken && !p.initializer) ? undefined : { what: `a ${called} parameter that is optional, or takes the rest of them,`, fix };

/** The expression that `written`, a function which a local holds, gives where it is called; or why it can't be read in place there. */
export const calledInPlace = (written: ArrowFunction): { readonly gives: Expression } | Refusal => {
  const called = "local function";
  const fix = "write it as a function at the top level of one of your files";
  const gives = returnedBy(written);
  return asyncIn(written, called, fix) ?? parameterRefused(written, called, fix) ?? (gives ? { gives } : { what: `a ${called} with more than a \`return\` in its body`, fix });
};

/** What a callback names what it is given. An item can be taken apart by a pattern. */
type Parameters = { readonly items: readonly BindingName[]; readonly index: Identifier | undefined; readonly running: Identifier | undefined };

/** The arrow function that `e`, an array method's callback, writes; or why the callback is refused, when it isn't one of the `form` its method takes. */
const arrowIn = (e: Expression, { takes, fix }: CallbackForm): ArrowFunction | Refusal => {
  const written = bare(e);
  if (isIdentifier(written) || isPropertyAccessExpression(written)) return { what: `a function passed by name (\`${written.getText()}\`)`, fix };
  if (!isArrowFunction(written)) return { what: "a callback that isn't an arrow function", fix };
  const isAsync = asyncIn(written, "callback", fix);
  if (isAsync) return isAsync;
  if (written.parameters.length > takes.length) return { what: "a callback that takes the array itself", fix: "read the array by its own name" };
  return parameterRefused(written, "callback", fix) ?? written;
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

/** What the use of a function as a value does with it, for a message. */
const usedAs = (e: Expression): string => {
  const { parent } = e;
  if (isParenthesizedExpression(parent)) return usedAs(parent);
  if (isReturnStatement(parent) || isArrowFunction(parent)) return "returned";
  if (isPropertyAssignment(parent) || isShorthandPropertyAssignment(parent) || isArrayLiteralExpression(parent)) return "put in an object or an array";
  if (isCallExpression(parent)) return `passed to \`${parent.expression.getText()}\``;
  return isVariableDeclaration(parent) ? "given a second name" : "used as a value";
};

/** Why the use at `e` of a function, an arrow or a local that holds one, as a value is refused. */
export const functionValue = (e: Expression): Refusal => ({
  what: "a function value",
  fix: `${isIdentifier(e) ? `\`${e.text}\`` : "the function"} is ${usedAs(e)} here, and it can only be called, or passed to a method of an array: use what a call of it gives`,
});

/** The function that the local which `e` names holds; undefined when `e` names none that does. */
export const heldBy = async (cx: Context, e: Expression, scope: Scope): Promise<Held | undefined> => {
  const named = bare(e);
  const symbol = scope.functions.size && isIdentifier(named) ? await symbolRead(cx, named) : undefined;
  return symbol && scope.functions.get(symbol.id);
};

/** The first of `parts` that is a function: an arrow, or a local that holds one. */
export const functionAmong = async (cx: Context, parts: readonly Expression[], scope: Scope): Promise<Expression | undefined> => {
  for (const part of parts) if (isArrowFunction(bare(part)) || (await heldBy(cx, part, scope))) return bare(part);
  return undefined;
};

/** The variable that `n` gives a new value, whole. */
const assignedBy = (n: Node): Identifier | undefined => {
  const isSet = isBinaryExpression(n) && (n.operatorToken.kind === SyntaxKind.EqualsToken || COMPOUND.has(n.operatorToken.kind));
  const target = isSet ? n.left : isPostfixUnaryExpression(n) || isPrefixUnaryExpression(n) ? stepIn(n)?.target : undefined;
  const to = target && bare(target);
  return to && isIdentifier(to) ? to : undefined;
};

/** Each identifier in `n` that `picks` finds in one of its nodes. */
const identifiersIn = (n: Node, picks: (n: Node) => Identifier | undefined): readonly Identifier[] => {
  const found: Identifier[] = [];
  const visit = (part: Node): void => {
    const id = picks(part);
    if (id) found.push(id);
    part.forEachChild(visit);
  };
  visit(n);
  return found;
};

/** The names that `to` binds. */
const namesIn = (to: BindingName): readonly Identifier[] => (isIdentifier(to) ? [to] : [...to.elements].flatMap((element) => (isBindingElement(element) && element.name ? namesIn(element.name) : [])));

/** How many times `body`, that of a function, reads the names that its parameter `to` binds. */
export const timesRead = async (cx: Context, body: Node, to: BindingName): Promise<number> => {
  const names = new Map<string, number | undefined>();
  for (const id of namesIn(to)) names.set(id.text, (await cx.checker.getSymbolAtLocation(id))?.id);
  let times = 0;
  for (const id of identifiersIn(body, (n) => (isIdentifier(n) && names.has(n.text) ? n : undefined))) if ((await symbolRead(cx, id))?.id === names.get(id.text)) times++;
  return times;
};

/** A variable that the function `held` reads and that can be set between where that is declared and its use at `e`; undefined when there is none. */
const setBefore = async (cx: Context, { arrow, declared }: Held, e: Expression): Promise<Identifier | undefined> => {
  const reach = reachOf(e, declared);
  const read = new Map(identifiersIn(arrow.body, (n) => (isIdentifier(n) ? n : undefined)).map((id) => [id.text, id]));
  for (const target of identifiersIn(declared.parent.parent.parent, assignedBy)) {
    const id = target.pos >= declared.end && target.pos < reach ? read.get(target.text) : undefined;
    if (id && (await symbolRead(cx, id))?.id === (await symbolRead(cx, target))?.id) return target;
  }
  return undefined;
};

/** The scope that the function `held` is read in where `e` uses it, or why that use is refused. */
export const scopeOfHeld = async (cx: Context, held: Held, e: Expression, scope: Scope): Promise<Scope | Refusal> => {
  const text = held.declared.name.getText();
  if (held.isRunning) return { what: "a function value", fix: `\`${text}\` calls itself: write it as a function at the top level of one of your files` };
  const set = await setBefore(cx, held, e);
  if (set) return { what: `a local function that reads \`${set.text}\`, which is set after \`${text}\` is declared,`, fix: `pass \`${set.text}\` to \`${text}\` as a parameter` };
  const functions = new Map([...scope.functions].map(([id, other]) => [id, other.declared === held.declared ? { ...other, isRunning: true } : other]));
  return { ...scope, given: new Map(held.given), functions };
};

/** A callback of an array's method: what it names its parameters, by a name of the reader's where a function passed by its name has no pattern to keep, the expression it gives for them, and the scope that is read in. `passes` is how many of them such a function takes. */
export type Callback = {
  readonly items: readonly (BindingName | string)[];
  readonly index: Identifier | undefined;
  readonly running: Identifier | string | undefined;
  readonly gives: Expression;
  readonly within: Scope;
  readonly passes: number | undefined;
};

/** The top-level function that `e` passes to the method `call` calls, as the callback `(x) => f(x)`; undefined when `e` names none, or its call is refused. */
const passedByName = async (cx: Context, call: CallExpression, e: Identifier, { takes, fix, named }: CallbackForm, scope: Scope): Promise<Callback | undefined> => {
  const parameters = await cx.read.declaredBy(cx, e);
  if (!parameters || named !== undefined) return refuseForm(cx, e, { what: `a function passed by name (\`${e.text}\`)`, fix: (parameters && named) ?? fix });
  const given = takes.filter((one) => one !== "index");
  if (parameters.length > given.length) {
    const written = given.map((one) => (one === "running" ? "acc" : "x")).join(", ");
    return cx.refuse(e, `${methodIn(call)?.name.text ?? "this"} passes the index as a ${given.length === 1 ? "second" : "third"} argument, and \`${e.text}\` would take it`, `write (${written}) => ${e.text}(${written})`);
  }
  const names = given.map((_, i) => { const to = parameters[i]?.name; return to && isIdentifier(to) ? to.text : "item"; });
  const at = takes.indexOf("running");
  return { items: names.filter((_, i) => i !== at), running: names[at], index: undefined, gives: e, within: scope, passes: parameters.length };
};

/** The callback `e` of the method `call` calls: an arrow written there, one that a local holds, or a top-level function's name. Undefined when it is refused, as it is where it isn't one of the `form` the method takes. */
export const callbackIn = async (cx: Context, call: CallExpression, e: Expression, form: CallbackForm, scope: Scope): Promise<Callback | undefined> => {
  const named = bare(e);
  const held = await heldBy(cx, named, scope);
  if (!held && isIdentifier(named)) return passedByName(cx, call, named, form, scope);
  const within = held ? await scopeOfHeld(cx, held, named, scope) : scope;
  if ("what" in within) return refuseForm(cx, e, within);
  const written = arrowIn(held?.arrow ?? e, form);
  if ("what" in written) return refuseForm(cx, e, written);
  const parameters = parametersOf(written, form);
  if ("what" in parameters) return refuseForm(cx, e, parameters);
  const gives = returnedBy(written);
  return gives ? { ...parameters, gives, within, passes: undefined } : refuseForm(cx, e, { what: "a callback with more than a `return` in its body", fix: form.fix });
};

/** A variable for what a callback is given, of type `k`, named `to` or taken apart as that. */
export const givenAs = async (cx: Context, to: BindingName | string, k: K, scope: Scope): ReturnType<typeof receivedInPlace> => (typeof to === "string" ? hold(scope, to, { k, by: "parameter" }) : receivedInPlace(cx, to, k, scope));

/** `scope` where what `callback` gives is read, with its parameters as the variables `names`. */
export const passing = ({ gives, passes }: Callback, names: readonly string[], scope: Scope): Scope => (passes === undefined ? scope : { ...scope, passed: { e: gives, args: names.slice(0, passes) } });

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
