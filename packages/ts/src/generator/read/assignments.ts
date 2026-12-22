/**
 * What gives a local a new value, or stands for the one it has yet to be given (`let x: T;`): `x = value`, `x.f = value`, `x += value`, `x++` and their like, and `xs.push(value)`, `xs.pop()`, `xs.splice(i, 1)`, `xs.length = 0` and their like on a local's own array, `stock.set(key, value)` on its own `Map`, and `seen.add(value)` on a local `Set`. Any other target is refused, with why.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { BinaryExpression, CallExpression, Expression, Identifier, Node, PropertyAccessExpression, Statement, VariableDeclaration } from "typescript/ast";
import { isArrayLiteralExpression, isArrowFunction, isBinaryExpression, isBlock, isBreakStatement, isCallExpression, isContinueStatement, isDefaultClause, isElementAccessExpression, isExpressionStatement, isIdentifier, isIfStatement, isNumericLiteral, isOptionalChain, isPropertyAccessExpression, isReturnStatement, isSwitchStatement, isThrowStatement, isVariableDeclaration } from "typescript/ast/is";
import { innerOf, tagName } from "@bend-bridge/core";
import type { Field, K, Stmt, Value, Where } from "@bend-bridge/core";
import { type End, filledBy, isOnArray, itemsOf, itemTaken, splicedBy, withoutEnd } from "./arrays.ts";
import { type Advice, type Context, declOf, hold, kindName, nameFor, nameIn, NAT, type Operand, type Run, type Scope, symbolRead } from "./context.ts";
import { arrayChanged, arrayReordered, type Change, changesInPlace, fieldSet, type InPlace, lengthSet, mapChanged, refused, type Reordering, seenElsewhere } from "./fresh.ts";
import type { Items } from "./items.ts";
import { spreadOf, withField, withItems } from "./literals.ts";
import { mapAfterSet } from "./maps.ts";
import { ARITHMETIC, calculating, COMPOUND, negatedIf, noArithmetic, orElse } from "./operators.ts";
import { belowNat, forPlace, isOpenable, lifted, type Openable, refuseOptional, whereKnown } from "./optional.ts";
import { setAfterAdd, type SetLocal } from "./sets.ts";
import { ordered } from "./sorting.ts";
import { bare, fieldPathIn, mentions, methodIn, stepIn } from "./syntax.ts";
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

/** The assignment of what `from` writes to `to`. */
const plainly = (cx: Context, to: Expression, from: Expression, scope: Scope): Assignment => ({ to, from, valueFor: async (k) => forPlace(cx, from, await cx.read.operand(cx, from, k, scope), k, scope)?.value });

/** The assignment `e` makes: `x = value`, `x += value` and its like, or `x++` and its like. Undefined when it makes none. */
export const assignmentIn = (cx: Context, e: Expression, scope: Scope): Assignment | undefined => {
  const step = stepIn(e);
  if (step) return { to: step.target, from: e, valueFor: () => stepped(cx, e, step, scope) };
  if (!isBinaryExpression(e)) return undefined;
  if (e.operatorToken.kind === SyntaxKind.EqualsToken) return plainly(cx, e.left, e.right, scope);
  const compound = COMPOUND.get(e.operatorToken.kind);
  return compound === undefined ? undefined : { to: e.left, from: e, valueFor: (k) => cx.read.calculated(cx, e, ARITHMETIC.get(compound), k, scope) };
};

/** How a method changes what it is called on in place: the change that the call `whole` makes to `held`, and what is there after it. */
type Rearranging = {
  readonly change: (whole: Expression, held: Expression) => Change;
  readonly after: (cx: Context, whole: CallExpression, method: PropertyAccessExpression, scope: Scope) => Promise<Operand | undefined>;
};

/** What an array's method leaves, where `items` gives the array that its items are after it. */
const ofItems = (items: (cx: Context, before: Items, whole: CallExpression, scope: Scope) => Promise<Value | undefined>): Rearranging["after"] => async (cx, whole, method, scope) => {
  const before = await itemsOf(cx, bare(method.expression), scope);
  const value = before && (await items(cx, before, whole, scope));
  return value && { value, k: { k: "array", item: before.item } };
};

/** `method`, which adds items at one `end` of an array. `anew` writes the array with an item `x` added instead. */
const adding = (method: InPlace, end: End, anew: (array: string) => string): Rearranging => ({
  change: (whole, array) => arrayChanged(whole, method, array, anew(array.getText())),
  after: ofItems((cx, items, whole, scope) => withItems(cx, items, [...whole.arguments], end, cx.where(whole), scope)),
});

/** `method`, which takes out the item at one `end` of an array. `anew` writes the array without it instead. */
const taking = (method: InPlace, end: End, anew: (array: string) => string): Rearranging => ({
  change: (whole, array) => arrayChanged(whole, method, array, anew(array.getText())),
  after: ofItems((cx, items, whole) => Promise.resolve(withoutEnd(cx, whole, items, end))),
});

/** The method `how`, which puts an array's items in another order, or others in their stead. */
const reordering = (how: Reordering["how"], items: Parameters<typeof ofItems>[0]): Rearranging => ({ change: (whole, array) => arrayReordered(whole, how, array), after: ofItems(items) });

/** Each method of an array or a `Map` that is translated as a change in place, by its name. */
const REARRANGES: Readonly<Record<InPlace, Rearranging>> = {
  push: adding("push", "last", (array) => `[...${array}, x]`),
  unshift: adding("unshift", "first", (array) => `[x, ...${array}]`),
  pop: taking("pop", "last", (array) => `${array}.slice(0, -1)`),
  shift: taking("shift", "first", (array) => `${array}.slice(1)`),
  splice: {
    change: (whole, array) => arrayChanged(whole, "splice", array, `${array.getText()}.toSpliced(...)`),
    after: ofItems((cx, items, whole, scope) => splicedBy(cx, whole, items, scope, spreadOf)),
  },
  fill: reordering("fill", (cx, items, whole, scope) => filledBy(cx, whole, items, scope)),
  reverse: reordering("reverse", (cx, { list }, whole) => Promise.resolve({ v: "reverse", list, at: cx.where(whole) })),
  sort: reordering("sort", (cx, items, whole, scope) => ordered(cx, whole, items, scope)),
  set: { change: (whole, map) => mapChanged(whole, "set", map), after: mapAfterSet },
};

/** A change to an array or a `Map` in place, what it changes, and what is there `after` it. */
type Rearrangement = { readonly change: Change; readonly held: Expression; readonly after: (cx: Context, scope: Scope) => Promise<Operand | undefined> };

/** The change that the call `e` makes to an array or a `Map` in place; undefined when it is no call of a method that is translated as one. */
export const rearrangementIn = (e: Expression): Rearrangement | undefined => {
  const method = methodIn(e);
  const name = method?.name.text;
  if (!method || name === undefined || !isCallExpression(e) || !changesInPlace(name)) return undefined;
  const held = bare(method.expression);
  const how = REARRANGES[name];
  return { change: how.change(e, held), held, after: (cx, scope) => how.after(cx, e, method, scope) };
};

/** What the call `e` of `add` adds to; undefined for any other expression. */
const addedTo = (e: Expression): Expression | undefined => {
  const method = methodIn(e);
  return method?.name.text === "add" ? bare(method.expression) : undefined;
};

/** An assignment that a condition decides: by whether its target is absent, false or true. */
type Conditional = BinaryExpression & { readonly left: Expression; readonly right: Expression };

/** The operators of those, each with how a message writes the `if` it means. */
const CONDITIONAL: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.QuestionQuestionEqualsToken, SyntaxKind.BarBarEqualsToken, SyntaxKind.AmpersandAmpersandEqualsToken]);

/** The assignment `x ??= v`, `x ||= v` or `x &&= v` that `e` is; undefined for any other expression. */
export const conditionalIn = (e: Expression): Conditional | undefined => (isBinaryExpression(e) && CONDITIONAL.has(e.operatorToken.kind) ? e : undefined);

/** One name of `[a, b] = [x, y]`, and what it is given. */
type Pair = { readonly to: Identifier; readonly from: Expression };

/** Each name that `e` gives an item of an array literal, where it is `[a, b] = [x, y]` with as many items on both sides; undefined for any other expression. */
export const pairsIn = (e: Expression): readonly Pair[] | undefined => {
  if (!isBinaryExpression(e) || e.operatorToken.kind !== SyntaxKind.EqualsToken) return undefined;
  const [names, items] = [bare(e.left), bare(e.right)];
  if (!isArrayLiteralExpression(names) || !isArrayLiteralExpression(items) || names.elements.length !== items.elements.length) return undefined;
  const pairs = names.elements.flatMap((to, i): Pair[] => {
    const from = items.elements[i];
    return isIdentifier(to) && from ? [{ to, from }] : [];
  });
  return pairs.length === names.elements.length ? pairs : undefined;
};

/** What `e` gives a new value, by an assignment, by changing an array or a `Map` in place or by adding to a `Set`; none when it does none of those. */
export const changedBy = (cx: Context, e: Expression, scope: Scope): readonly Expression[] => {
  const pairs = pairsIn(e);
  if (pairs) return pairs.map(({ to }) => to);
  const changed = conditionalIn(e)?.left ?? assignmentIn(cx, e, scope)?.to ?? rearrangementIn(e)?.held ?? addedTo(e);
  return changed ? [changed] : [];
};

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

/** What a change to an array or a `Map` in place does. Nothing but its local holds that, so the local is given what it is after the change, `const` or not. */
export const rearrange = async (cx: Context, { change, held, after }: Rearrangement, scope: Scope): Promise<Run | undefined> => {
  const { whole: e } = change;
  const { root } = fieldPathIn(held);
  const name = isIdentifier(root) ? await nameIn(cx, root, scope) : undefined;
  if (isIdentifier(root) && name === undefined) return unknownName(cx, root);
  const local = name === undefined ? undefined : scope.locals.get(name);
  if (!isIdentifier(held) && local?.by !== "parameter") return cx.refuse(e, ...refused(change, `only ${change.of === "Map" ? "a" : "an"} ${change.of} that a local holds can be changed`, change.caller));
  const why = await seenElsewhere(cx, change, held, [], local?.by);
  if (why) return cx.refuse(e, ...why);
  const left = await after(cx, scope);
  return local && name !== undefined && left ? setTo(cx, e, name, lifted(cx, left, local.k).value, scope) : undefined;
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

/** What `e` does, which sets the `length` that `target` reads of an array by `assignment`: 0 takes every item out, and any other is refused. */
const setLength = async (cx: Context, e: Expression, target: PropertyAccessExpression, { from }: Assignment, scope: Scope): Promise<Run | undefined> => {
  const held = bare(target.expression);
  const length = bare(from);
  const text = held.getText();
  if (!isNumericLiteral(length) || Number(length.text) !== 0) return cx.refuse(e, `\`${target.getText()}\` is assigned here, and only \`${text}.length = 0\` is translated`, `build a new array of its first items: \`${text}.slice(0, n)\``);
  const after: Rearrangement["after"] = async (inside, here) => {
    const items = await itemsOf(inside, held, here);
    return items && { value: { v: "list", k: items.item, items: [], at: inside.where(e) }, k: { k: "array", item: items.item } };
  };
  return rearrange(cx, { change: lengthSet(e, held), held, after }, scope);
};

/** What `e` does, which makes `assignment`: it sets a `let` local, a field of a local's own object or the length of its own array, or is refused. */
export const setBy = async (cx: Context, e: Expression, assignment: Assignment, scope: Scope): Promise<Run | undefined> => {
  const target = bare(assignment.to);
  if (isPropertyAccessExpression(target)) return (await isOnArray(cx, target)) ? setLength(cx, e, target, assignment, scope) : setField(cx, e, target, assignment, scope);
  if (!isIdentifier(target)) return unassignable(cx, target, scope);
  const name = await nameIn(cx, target, scope);
  const local = name === undefined ? undefined : scope.locals.get(name);
  if (name === undefined || local?.by !== "let") return unassignable(cx, target, scope);
  const value = await given(cx, e, assignment, local.k, (k) => localMisfit(cx, target, local.k, k), scope);
  return value && setTo(cx, e, name, value, scope);
};

/** What each of `x ||= v` and `x &&= v` is refused for where `x`, of type `k`, is no boolean. */
const byTruthiness = (e: Conditional, k: K): Advice => {
  const [text, token] = [bare(e.left).getText(), e.operatorToken.getText()];
  return [
    `\`${text}\` is a ${kindName(k)}, and \`${token}\` goes by truthiness, where JavaScript also takes 0, "" and absent as false`,
    k.k === "maybe" && token === "||=" ? `write \`${text} ??= ...\` where only an absent value is replaced` : "write an `if` with the comparison, and a plain assignment inside it",
  ];
};

/** Whether `e` is a statement of the block that declares the variable `target`, so that everything that reads the variable after `e` runs after it. */
const inOwnBlock = async (cx: Context, e: Expression, target: Identifier): Promise<boolean> => {
  const declared = await (await symbolRead(cx, target))?.declarations[0]?.resolve();
  const { parent: line } = e;
  return declared !== undefined && isVariableDeclaration(declared) && isExpressionStatement(line) && line.parent === declared.parent.parent.parent;
};

/** `x ??= v`, where `x`, which `read` reads, is never absent after it: a local with no absent value, `x ?? v`, that `x` names from there on; "absent" where `v` may be absent too. */
const filled = async (cx: Context, e: Conditional, target: Identifier, read: Openable, scope: Scope): Promise<Run | "absent" | undefined> => {
  const symbol = await symbolRead(cx, target);
  const value = symbol && (await orElse(cx, e, "??=", read, e.right, scope));
  const k = value && (await cx.read.kindOf(cx, value, e, scope));
  if (!symbol || !k) return undefined;
  if (k.k === "maybe") return "absent";
  const held = hold(scope, target.text, { k, by: "let" });
  return { stmts: [{ s: "let", name: held.name, k, value, at: cx.where(e) }], scope: { ...held.scope, names: new Map(held.scope.names).set(symbol.id, held.name) } };
};

/** What `e` does, an assignment that a condition decides: the `if` it means, `if (x === undefined || x === null) x = v` for `x ??= v`, or what {@link filled} makes of that. */
export const setWhere = async (cx: Context, e: Conditional, scope: Scope): Promise<Run | undefined> => {
  const target = bare(e.left);
  const read = await cx.read.operand(cx, target, undefined, scope);
  if (!read) return undefined;
  const at = cx.where(e);
  const set = (inside: Scope): Promise<Run | undefined> => setBy(cx, e, plainly(cx, e.left, e.right, inside), inside);
  const where = async (cond: Value): Promise<Run | undefined> => {
    const run = await set(scope);
    return run && { stmts: [{ s: "if", cond, yes: run.stmts, no: [], at }], scope };
  };
  if (e.operatorToken.kind !== SyntaxKind.QuestionQuestionEqualsToken) {
    return read.k.k === "bool" ? where(negatedIf(e.operatorToken.kind === SyntaxKind.BarBarEqualsToken, read.value, at)) : cx.refuse(e, ...byTruthiness(e, read.k));
  }
  if (!isOpenable(read)) return cx.refuse(e, `\`${target.getText()}\` is a ${kindName(read.k)} here, which is never absent`, "remove the assignment");
  const on = isIdentifier(target) ? await nameIn(cx, target, scope) : undefined;
  if (!isIdentifier(target) || on === undefined) return where({ v: "is", of: read.value, type: read.k, tags: ["none"], at });
  if (scope.locals.get(on)?.by !== "let") return unassignable(cx, target, scope);
  const plain = (await inOwnBlock(cx, e, target)) ? await filled(cx, e, target, read, scope) : "absent";
  if (plain !== "absent") return plain;
  // A branch on the variable says that it is present after this.
  scope.tested.delete(on);
  const run = await set(whereKnown(cx, { on, tags: ["none"] }, scope));
  return run && { stmts: [{ s: "branch", on, arms: [{ tags: ["none"], body: run.stmts }], otherwise: [], at }], scope };
};

/** What `[a, b] = [x, y]` does: every item is read before any name is given its own. */
export const setTogether = async (cx: Context, pairs: readonly Pair[], scope: Scope): Promise<Run | undefined> => {
  const out: Stmt[] = [];
  const given: { readonly pair: Pair; readonly held: Operand }[] = [];
  let here = scope;
  for (const pair of pairs) {
    const name = await nameIn(cx, pair.to, here);
    const local = name === undefined ? undefined : here.locals.get(name);
    if (local?.by !== "let") return unassignable(cx, pair.to, here);
    const read = await cx.read.operand(cx, pair.from, local.k, here);
    if (!read) return undefined;
    const at = cx.where(pair.from);
    const held = hold(here, nameFor(innerOf(read.k)), { k: read.k, by: "const" });
    out.push({ s: "let", name: held.name, k: read.k, value: read.value, at });
    given.push({ pair, held: { value: { v: "var", name: held.name, at }, k: read.k } });
    here = held.scope;
  }
  for (const { pair: { to, from }, held } of given) {
    const inside = here;
    const run = await setBy(cx, to, { to, from, valueFor: (k) => Promise.resolve(forPlace(cx, from, held, k, inside)?.value) }, inside);
    if (!run) return undefined;
    out.push(...run.stmts);
    here = run.scope;
  }
  return { stmts: out, scope: here };
};

// --- a change whose value is used ------------------------------------------------

/** The end of an array that each method takes an item out at, and gives it. */
const TAKES: ReadonlyMap<string, End> = new Map([["pop", "last"], ["shift", "first"]]);

/** The method that `e` calls to take an item out of what may be an array, and the end it is at: `xs.pop()` or `xs.shift()`; undefined for any other expression. */
const takingIn = (e: Expression): { readonly method: PropertyAccessExpression; readonly end: End } | undefined => {
  const method = isOptionalChain(e) ? undefined : methodIn(e);
  const end = method && isCallExpression(e) && !e.arguments.length ? TAKES.get(method.name.text) : undefined;
  return method && end && { method, end };
};

/** Those of {@link changesIn} in an argument of the call `e`. */
const changesPassed = (e: CallExpression): readonly Expression[] => (e.questionDotToken || (isPropertyAccessExpression(e.expression) && e.expression.questionDotToken) ? [] : e.arguments.flatMap(changesIn));

/** The changes whose value is used, `x++`, `xs.pop()` and their like, that are all of `e`, the value before its `??`, or a whole argument of the call it is, at any depth of those: each is computed once wherever `e` is. */
export const changesIn = (e: Expression): readonly Expression[] => {
  const written = bare(e);
  if (stepIn(written) || takingIn(written)) return [written];
  if (isBinaryExpression(written)) return written.operatorToken.kind === SyntaxKind.QuestionQuestionToken ? changesIn(written.left) : [];
  return isCallExpression(written) ? changesPassed(written) : [];
};

/** The changes whose value `e`, an expression run for what it does, uses: in the right side of a plain assignment, or in an argument. */
export const changesUsed = (e: Expression): readonly Expression[] => {
  const written = bare(e);
  if (isBinaryExpression(written)) return written.operatorToken.kind === SyntaxKind.EqualsToken ? changesIn(written.right) : [];
  return isCallExpression(written) ? changesPassed(written) : [];
};

/** How often `n` has the name `name` in it. */
const timesNamed = (n: Node, name: string): number => {
  let times = isIdentifier(n) && n.text === name ? 1 : 0;
  n.forEachChild((part) => void (times += timesNamed(part, name)));
  return times;
};

/** A change made in a statement of its own, before or after the one that uses its value. `mustRun` is whether it is refused where it can't be made, even if nothing reads what it changes again. */
type Apart = { readonly isBefore: boolean; readonly mustRun: boolean; readonly run: (cx: Context, scope: Scope) => Promise<Run | undefined> };

/** The step `e`, in a statement of its own. */
const stepApart = (e: Expression): Apart => ({
  isBefore: e.kind !== SyntaxKind.PostfixUnaryExpression,
  mustRun: false,
  run: async (cx, scope) => {
    const assignment = assignmentIn(cx, e, scope);
    return assignment && setBy(cx, e, assignment, scope);
  },
});

/** The item that `e` takes out of an array, in a statement of its own: the item is read first. The array can be the caller's, who sees it change whatever runs next. */
const takingApart = (e: Expression): Apart => ({
  isBefore: false,
  mustRun: true,
  run: async (cx, scope) => {
    const rearrangement = rearrangementIn(e);
    return rearrangement && rearrange(cx, rearrangement, scope);
  },
});

/**
 * What `read` reads of `whole`, where each of `changes` in it is a statement of its own: `++x` before it, and `x++` and `xs.pop()` after it, where nothing `leaves` the function first. Each step then
 * reads as its target, and each item taken out of an array as the one at that end.
 * A change to a variable that `whole` names anywhere else stays in its place, and is refused there: JavaScript reads the two in turn.
 */
export const withChanges = async (cx: Context, whole: Node, changes: readonly Expression[], scope: Scope, read: (cx: Context, scope: Scope) => Promise<Run | undefined>, leaves = false): Promise<Run | undefined> => {
  const targets = new Map<Expression, Expression>();
  const taken = new Map<Expression, End>();
  const apart: Apart[] = [];
  for (const e of changes) {
    const taking = takingIn(e);
    const target = taking?.method.expression ?? stepIn(e)?.target;
    const root = target && fieldPathIn(target).root;
    if (!target || !root || !isIdentifier(root) || timesNamed(whole, root.text) !== 1) continue;
    if (!taking) targets.set(e, target);
    else if (await isOnArray(cx, taking.method)) taken.set(e, taking.end);
    else continue;
    apart.push(taking ? takingApart(e) : stepApart(e));
  }
  if (!apart.length) return read(cx, scope);
  const out: Stmt[] = [];
  let here = scope;
  const readAs = (e: Expression): Expression => targets.get(bare(e)) ?? e;
  const { read: readers } = cx;
  const changed: Context = {
    ...cx,
    read: {
      ...readers,
      value: (inside, e, want, at) => readers.value(inside, readAs(e), want, at),
      operand: (inside, e, want, at) => readers.operand(inside, readAs(e), want, at),
      kindOf: (inside, v, e, at) => readers.kindOf(inside, v, readAs(e), at),
      overArray: async (inside, e, method, want, at) => {
        const end = taken.get(e);
        if (!end) return readers.overArray(inside, e, method, want, at);
        const items = await itemsOf(inside, method.expression, at);
        return items && itemTaken(inside, e, items, end)?.value;
      },
    },
  };
  for (const { run } of apart.filter(({ isBefore }) => isBefore)) {
    const made = await run(cx, here);
    if (!made) return undefined;
    out.push(...made.stmts);
    here = made.scope;
  }
  const made = await read(changed, here);
  if (!made) return undefined;
  out.push(...made.stmts);
  here = made.scope;
  for (const { run } of apart.filter(({ isBefore, mustRun }) => !isBefore && (mustRun || !leaves))) {
    const after = await run(cx, here);
    if (!after) return undefined;
    // Nothing runs after what leaves the function.
    if (!leaves) out.push(...after.stmts);
    here = after.scope;
  }
  return { stmts: out, scope: here };
};

// --- a local with no value yet -----------------------------------------------------

/**
 * A value of type `k` to stand where a local has none yet: 0, "", `false`, an empty list or map, an absent optional, and a record, tuple or case of those. Nothing reads it, as TypeScript
 * takes no read of the local before it is given a value. Undefined for a type with none: one that holds itself in every case, and an F32, which has no literal. `within` has the types this one is inside of.
 */
const placeholderOf = (cx: Context, k: K, at: Where, within: ReadonlySet<string> = new Set()): Value | undefined => {
  switch (k.k) {
    case "bool": return { v: "lit", k, value: false, at };
    case "string": return { v: "lit", k, value: "", at };
    case "num": return k.bend === "F32" ? undefined : { v: "lit", k, value: 0, at };
    // A date is a Nat in Bend.
    case "date": return { v: "lit", k: NAT, value: 0, at };
    case "array": return { v: "list", k: k.item, items: [], at };
    case "map": return { v: "entries", k, entries: [], at };
    case "maybe": return { v: "none", k, at };
    case "ref": break;
  }
  const decl = declOf(cx, k);
  if (!decl || within.has(decl.name)) return undefined;
  const inside = new Set([...within, decl.name]);
  const make = (tag: string | undefined, fields: readonly Field[]): Value | undefined => {
    const values = fields.flatMap(({ ts, type }): [string, Value][] => {
      const value = placeholderOf(cx, type, at, inside);
      return value ? [[ts, value]] : [];
    });
    return values.length === fields.length ? { v: "make", type: k, tag, fields: new Map(values), at } : undefined;
  };
  switch (decl.kind) {
    case "enum": return make(decl.values[0]?.value, []);
    case "record": return make(undefined, decl.fields);
    case "union": return decl.cases.map((c) => make(tagName(c), c.fields)).find(Boolean);
    case "tuple": {
      const items = decl.items.flatMap((item) => placeholderOf(cx, item, at, inside) ?? []);
      return items.length === decl.items.length ? { v: "tuple", items, k, at } : undefined;
    }
    case "either": return decl.cases.flatMap((c): Value[] => {
      const value = placeholderOf(cx, c.type, at, inside);
      return value ? [{ v: "wrap", type: decl.name, is: c.is, value, at }] : [];
    })[0];
  }
};

/** Whether `st` gives the variable `name` a value on every path that goes on after it. */
const assigns = (st: Statement, name: string): boolean => {
  if (isBlock(st)) return st.statements.some((s) => assigns(s, name));
  if (isReturnStatement(st) || isThrowStatement(st) || isContinueStatement(st) || isBreakStatement(st)) return true;
  if (isIfStatement(st)) return st.elseStatement !== undefined && assigns(st.thenStatement, name) && assigns(st.elseStatement, name);
  if (isSwitchStatement(st)) {
    const { clauses } = st.caseBlock;
    return clauses.some(isDefaultClause) && clauses.every((c, i) => (c.statements.length ? c.statements.find((s) => !isBreakStatement(s) && assigns(s, name)) !== undefined : i < clauses.length - 1));
  }
  if (!isExpressionStatement(st)) return false;
  const e = bare(st.expression);
  const targets = pairsIn(e)?.map(({ to }) => to) ?? (isBinaryExpression(e) && e.operatorToken.kind === SyntaxKind.EqualsToken ? [bare(e.left)] : []);
  return targets.some((to) => isIdentifier(to) && to.text === name);
};

/** The first callback after `d`, in the block that declares it, that names its variable before every path has given that a value. TypeScript doesn't check a read in one. */
const readTooSoon = (d: VariableDeclaration, name: string): Node | undefined => {
  const naming = (n: Node): Node | undefined => (isArrowFunction(n) ? (mentions(n, name) ? n : undefined) : n.forEachChild(naming));
  const block = d.parent.parent.parent;
  const after: Statement[] = [];
  block.forEachChild((part) => { if (part.pos >= d.parent.parent.end) after.push(part as Statement); });
  for (const st of after) {
    const found = naming(st);
    if (found) return found;
    if (assigns(st, name)) return undefined;
  }
  return undefined;
};

/** What stands for the value of the local that `d` declares with none: `undefined` where its type takes that, as in JavaScript, and else a {@link placeholderOf} its type. */
export const unassigned = async (cx: Context, d: VariableDeclaration): Promise<Operand | undefined> => {
  const name = d.name.getText();
  if (d.exclamationToken) return cx.refuse(d, `\`${name}!\` tells TypeScript not to check that \`${name}\` has a value where it is read`, "remove the `!`, and give the local a value on every path that reads it");
  if (!d.type) return cx.refuse(d, `\`${name}\` has no value and no type`, `write its type, e.g. \`let ${name}: Nat;\`, or give it its value where it is declared`);
  const k = await cx.kindAt(d.name, `let ${name}`);
  if (!k) return undefined;
  const value = placeholderOf(cx, k, cx.where(d));
  if (!value) return cx.refuse(d, `\`${name}\` has no value, and nothing can stand for a ${kindName(k)} until it has one`, "give the local its value where it is declared");
  const isUndefined = k.k === "maybe" && k.style !== "null";
  const early = isUndefined ? undefined : readTooSoon(d, name);
  return early ? cx.refuse(early, `this callback names \`${name}\`, which may have no value yet: TypeScript doesn't check that in a callback`, `copy it into a const after it is assigned, and use that in the callback: \`const held = ${name};\``) : { value, k };
};
