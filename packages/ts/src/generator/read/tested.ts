/**
 * What the code around an expression has tested before it runs, told from its syntax: the conditions that hold there, by an `if`, a `?:`, `&&`, `||`, a loop, an early return or, in a law, `implies`, and whether one of them says that
 * an array has an item at a position, that a record has a key of its own, or that an optional value is present.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { Expression, Identifier, Node, Statement } from "typescript/ast";
import { isArrowFunction, isBinaryExpression, isBlock, isBreakStatement, isCallExpression, isCaseClause, isConditionalExpression, isContinueStatement, isDefaultClause, isElementAccessExpression, isForStatement, isFunctionDeclaration, isIdentifier, isIfStatement, isNonNullExpression, isPrefixUnaryExpression, isPropertyAccessExpression, isReturnStatement, isTemplateExpression, isThrowStatement, isWhileStatement } from "typescript/ast/is";
import { type Context, type KeyOf, ownAskedIn, type Scope, symbolRead } from "./context.ts";
import { COMPARISONS, type Comparison } from "./emptiness.ts";
import { changedBy, reachOf } from "./fresh.ts";
import { absenceTest, type Optional, tellsApart } from "./optional.ts";
import { type Alternative, alternativesIn, bare, booleanIn, methodIn, negativeIn, numberIn, onlyArgumentIn, textIn } from "./syntax.ts";
import { assignedBy, usesIn } from "./uses.ts";

/** Whether `st` always ends its function's run, its round or its loop, so nothing after it runs. */
export const isLast = (st: Statement | undefined): boolean => {
  if (!st) return false;
  if (isBlock(st)) return isLast(st.statements.at(-1));
  return isReturnStatement(st) || isThrowStatement(st) || isContinueStatement(st) || isBreakStatement(st) || (isIfStatement(st) && isLast(st.thenStatement) && isLast(st.elseStatement));
};

/** A condition that was true, or with `holds` false was false, when what runs from the position `since` on began to. */
type Holding = Alternative & { readonly since: number };

/** What the `if`s before `n` in the block, or the clause of a `switch`, that it is a statement of say: one whose `then` always leaves was false, and one whose `else` does was true. */
const saidBefore = (n: Node): readonly Holding[] => {
  const { parent } = n;
  if (!isBlock(parent) && !isCaseClause(parent) && !isDefaultClause(parent)) return [];
  return parent.statements.filter((st) => st.end <= n.pos).filter(isIfStatement).flatMap(({ expression: e, thenStatement, elseStatement }): Holding[] => {
    const since = e.end;
    return [...(isLast(thenStatement) ? [{ e, holds: false, since }] : []), ...(isLast(elseStatement) ? [{ e, holds: true, since }] : [])];
  });
};

/** What the node around `n` tests before `n` runs. In a law, the arrow that a call takes second is that of `implies`, and the first is what it claims under. */
const saidAround = (n: Node, inLaw: boolean): Holding | undefined => {
  const { parent } = n;
  if (isConditionalExpression(parent) && n !== parent.condition) return { e: parent.condition, holds: n === parent.whenTrue, since: parent.condition.end };
  if (isIfStatement(parent) && n !== parent.expression) return { e: parent.expression, holds: n === parent.thenStatement, since: parent.expression.end };
  if (isForStatement(parent) && n === parent.statement) return parent.condition && { e: parent.condition, holds: true, since: n.pos };
  if (isWhileStatement(parent) && n === parent.statement) return { e: parent.expression, holds: true, since: n.pos };
  if (isBinaryExpression(parent) && n === parent.right) {
    const { kind } = parent.operatorToken;
    if (kind === SyntaxKind.AmpersandAmpersandToken || kind === SyntaxKind.BarBarToken) return { e: parent.left, holds: kind === SyntaxKind.AmpersandAmpersandToken, since: parent.left.end };
  }
  const [when, claim] = inLaw && isCallExpression(parent) && isIdentifier(parent.expression) ? parent.arguments : [];
  return when && n === claim && isArrowFunction(n) ? { e: when, holds: true, since: when.end } : undefined;
};

/** Every condition that holds where `n` begins to run, the nearest first, each taken apart into those that all have to hold for it. A local function runs where it is called, so nothing around it is said of its body. */
const holdingAt = (n: Node, inLaw: boolean): readonly Holding[] => {
  if (!n.parent || isFunctionDeclaration(n) || (isArrowFunction(n) && !isCallExpression(n.parent))) return [];
  const around = saidAround(n, inLaw);
  const own = [...(around ? [around] : []), ...saidBefore(n)];
  // All of `a && b` hold where it does, as either of the two makes it false.
  const parts = own.flatMap(({ e, holds, since }) => alternativesIn(e, !holds).map((part): Holding => ({ e: part.e, holds: !part.holds, since })));
  return [...parts, ...holdingAt(n.parent, inLaw)];
};

/** What an expression is made of: how it is written around its `parts`, and those. */
type Made = { readonly as: string; readonly parts: readonly Expression[] };

/** What `e` is made of where it gives the same value for the same parts each time it runs, as fields, items, literals, operators, templates and calls do; undefined for any other expression, such as one that sets something. A name is no such: {@link isSame} asks what it names. */
const madeOf = (written: Expression): Made | undefined => {
  const e = bare(written);
  const text = textIn(e) ?? numberIn(e) ?? booleanIn(e);
  if (text !== undefined || e.kind === SyntaxKind.NullKeyword) return { as: `literal ${JSON.stringify(text ?? null)}`, parts: [] };
  if (isNonNullExpression(e)) return { as: "!", parts: [e.expression] };
  if (isPropertyAccessExpression(e)) return { as: `.${e.name.text}`, parts: [e.expression] };
  if (isElementAccessExpression(e)) return { as: "[]", parts: [e.expression, e.argumentExpression] };
  if (isCallExpression(e)) return { as: "()", parts: [e.expression, ...e.arguments] };
  if (isConditionalExpression(e)) return { as: "?:", parts: [e.condition, e.whenTrue, e.whenFalse] };
  if (isTemplateExpression(e)) return { as: `template ${JSON.stringify([e.head.text, ...e.templateSpans.map(({ literal }) => literal.text)])}`, parts: e.templateSpans.map(({ expression }) => expression) };
  if (assignedBy(e).length) return undefined;
  if (isPrefixUnaryExpression(e)) return { as: `prefix ${e.operator}`, parts: [e.operand] };
  return isBinaryExpression(e) ? { as: `operator ${e.operatorToken.kind}`, parts: [e.left, e.right] } : undefined;
};

/** Whether `a` and `b` write one expression, of the same variables, that gives the same for the same ({@link madeOf}). */
const isSame = async (cx: Context, a: Expression, b: Expression): Promise<boolean> => {
  const [left, right] = [bare(a), bare(b)];
  if (isIdentifier(left) && isIdentifier(right)) return left.text === right.text && (await symbolRead(cx, left))?.id === (await symbolRead(cx, right))?.id;
  const [one, other] = [madeOf(left), madeOf(right)];
  return one !== undefined && one.as === other?.as && areSame(cx, one.parts, other.parts);
};

/** Whether `one` and `other` write the same expressions, in order. */
const areSame = async (cx: Context, one: readonly Expression[], other: readonly Expression[]): Promise<boolean> => {
  if (one.length !== other.length) return false;
  for (const [i, e] of one.entries()) {
    const beside = other[i];
    if (!beside || !(await isSame(cx, e, beside))) return false;
  }
  return true;
};

/** What a comparison says of a count: that it is more than the number it is compared with, at least that, or not that. */
type Said = "more" | "least" | "other";

/** What each comparison says of the count on its left, where it is true and where it is false. */
const ON_LEFT: ReadonlyMap<string, Said> = new Map([["gt true", "more"], ["le false", "more"], ["ge true", "least"], ["lt false", "least"], ["eq true", "least"], ["ne false", "least"], ["ne true", "other"], ["eq false", "other"]]);

/** {@link ON_LEFT}, of the count on its right. */
const ON_RIGHT: ReadonlyMap<string, Said> = new Map([["lt true", "more"], ["ge false", "more"], ["le true", "least"], ["gt false", "least"], ["eq true", "least"], ["ne false", "least"], ["ne true", "other"], ["eq false", "other"]]);

/** Whether `e` writes the `length` of `array`. */
const isLengthOf = async (cx: Context, e: Expression, array: Expression): Promise<boolean> => {
  const read = bare(e);
  return isPropertyAccessExpression(read) && read.name.text === "length" && isSame(cx, read.expression, array);
};

/** What `position` takes off the `length` of `array`: the `1` of `xs.length - 1`. Undefined for any other position. */
const takenOff = async (cx: Context, array: Expression, position: Expression): Promise<Expression | undefined> => {
  const e = bare(position);
  return isBinaryExpression(e) && e.operatorToken.kind === SyntaxKind.MinusToken && (await isLengthOf(cx, e.left, array)) ? e.right : undefined;
};

/** How many items `array` has to have for `position` to be one of an item, where that is written out: 1 for `0`, and for `xs.length - 1` and `-1`, which are the last item's. Undefined for any other position, and 0 for one no item is at. */
const neededFor = async (cx: Context, array: Expression, position: Expression): Promise<number | undefined> => {
  const back = await takenOff(cx, array, position);
  if (back) return numberIn(back) ?? 0;
  const [at, last] = [numberIn(position), negativeIn(position)];
  return at !== undefined ? at + 1 : last === undefined ? undefined : 0 - last;
};

/** Whether `e`, where it `holds`, compares the `length` of `array` with what says that the array has an item at `position`. */
const saysInside = async (cx: Context, { e, holds }: Alternative, array: Expression, position: Expression): Promise<boolean> => {
  const test = bare(e);
  const by: Comparison | undefined = isBinaryExpression(test) ? COMPARISONS.get(test.operatorToken.kind) : undefined;
  if (!by || !isBinaryExpression(test)) return false;
  const onLeft = await isLengthOf(cx, test.left, array);
  if (!onLeft && !(await isLengthOf(cx, test.right, array))) return false;
  const other = onLeft ? test.right : test.left;
  const said = (onLeft ? ON_LEFT : ON_RIGHT).get(`${by} ${holds}`);
  const needed = await neededFor(cx, array, position);
  // `xs.length - 1 < xs.length` is true of an empty array too, and there the position is before its start.
  if (needed === undefined) return said === "more" && isSame(cx, other, position);
  const least = numberIn(other);
  if (least === undefined || needed < 1) return false;
  return said === "more" ? least + 1 >= needed : said === "least" ? least >= needed : said === "other" && least === 0 && needed === 1;
};

/** The test that says `array` has an item at `position`, as a message writes it. */
export const insideTest = async (cx: Context, array: Expression, position: Expression): Promise<string> => {
  const text = bare(array).getText();
  const back = await takenOff(cx, array, position);
  if (!back) return `${bare(position).getText()} < ${text}.length`;
  return numberIn(back) === 1 ? `${text}.length > 0` : `${text}.length >= ${bare(back).getText()}`;
};

/** The variable of each change that can run from `since` on, before `to` ends. */
const changedIn = (whole: Node, since: number, to: number): readonly Identifier[] => {
  const changed = whole.pos >= since && whole.pos < to ? [...changedBy(whole)] : [];
  whole.forEachChild((part) => { if (part.end > since && part.pos < to) changed.push(...changedIn(part, since, to)); });
  return changed;
};

/** Whether anything that can run from `since` on, before `to` ends, may change what one of `of` gives: a variable that it uses, itself or by a local function. */
const mayChange = async (cx: Context, whole: Node, of: readonly Expression[], since: number, to: number): Promise<boolean> => {
  for (const variable of changedIn(whole, since, to)) for (const e of of) if ((await usesIn(cx, e, variable)).length) return true;
  return false;
};

/** Whether a test around `e`, or before it, `says` what is asked of the expressions `of`, and nothing between the two changes one of those. The one owner of what is known at a place by the tests around it. */
const isSaid = async (cx: Context, e: Expression, of: readonly Expression[], { law }: Scope, says: (said: Alternative) => Promise<boolean>): Promise<boolean> => {
  let top: Node = e;
  while (top.parent && !isFunctionDeclaration(top)) top = top.parent;
  for (const said of holdingAt(e, law !== undefined)) if ((await says(said)) && !(await mayChange(cx, top, of, said.since, reachOf(e, said.e)))) return true;
  return false;
};

/** Whether a test around `e`, or before it, says that `array` has an item at `position` there: `position < array.length`, or the same said another way. */
export const isInside = (cx: Context, e: Expression, array: Expression, position: Expression, scope: Scope): Promise<boolean> =>
  isSaid(cx, e, [array, position], scope, (said) => saysInside(cx, said, array, position));

/** Whether `one` and `other` write the same key of the same record. */
const isSameKey = async (cx: Context, one: KeyOf | undefined, other: KeyOf): Promise<boolean> => one !== undefined && (await isSame(cx, one.record, other.record)) && isSame(cx, one.key, other.key);

/** Whether a test around `e`, or before it, says that `record` has `key` of its own there: `Object.hasOwn(record, key)`. */
export const isOwned = (cx: Context, e: Expression, at: KeyOf, scope: Scope): Promise<boolean> =>
  isSaid(cx, e, [at.record, at.key], scope, async (said) => said.holds && isSameKey(cx, await ownAskedIn(cx, said.e), at));

/** What the method `name`, which `e` calls with one argument, is called on, and that argument, as a record and a key of it: `stock.get(key)`. Undefined for any other expression. */
const calledWith = (e: Expression, name: string): KeyOf | undefined => {
  const method = methodIn(e);
  const key = method?.name.text === name && isCallExpression(e) ? onlyArgumentIn(e) : undefined;
  return method && key && { record: method.expression, key };
};

/** The record or `Map`, or the array, and the key or the position of it, that `e` reads the value at: `stock[key]`, `stock.get(key)` or `xs.at(i)`. Undefined for any other expression. */
const placeRead = (e: Expression): KeyOf | undefined => (isElementAccessExpression(e) ? { record: e.expression, key: e.argumentExpression } : (calledWith(e, "get") ?? calledWith(e, "at")));

/** The record or `Map`, and the key, that `e` asks for a value at: `Object.hasOwn(stock, key)`, `key in stock` or `stock.has(key)`. Undefined for any other expression. */
const keyAsked = async (cx: Context, e: Expression): Promise<KeyOf | undefined> => {
  const test = bare(e);
  if (isBinaryExpression(test)) return test.operatorToken.kind === SyntaxKind.InKeyword ? { record: test.right, key: test.left } : undefined;
  return calledWith(test, "has") ?? ownAskedIn(cx, test);
};

/** Whether a test around `e`, or before it, says that the value `e` reads, of the optional type `k`, is present there: that it isn't absent, that a record has the key, or that an array has the position. */
export const isPresent = async (cx: Context, e: Expression, k: Optional, scope: Scope): Promise<boolean> => {
  const read = bare(e);
  const at = placeRead(read);
  const says = async ({ e: test, holds }: Alternative): Promise<boolean> => {
    const absence = await absenceTest(cx, test);
    if (absence) return holds !== absence.absent && tellsApart(absence, k) && isSame(cx, absence.of, read);
    return at !== undefined && holds && isSameKey(cx, await keyAsked(cx, test), at);
  };
  return (await isSaid(cx, e, [read], scope, says)) || (at !== undefined && isInside(cx, e, at.record, at.key, scope));
};
