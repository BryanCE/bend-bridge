/**
 * What the code around an expression has tested before it runs, told from its syntax: the conditions that hold there, and whether one of them says that an array has an item at a position.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { Expression, Node, Statement } from "typescript/ast";
import { isArrowFunction, isBinaryExpression, isBlock, isBreakStatement, isCallExpression, isConditionalExpression, isContinueStatement, isForStatement, isFunctionDeclaration, isIdentifier, isIfStatement, isNumericLiteral, isPostfixUnaryExpression, isPrefixUnaryExpression, isPropertyAccessExpression, isReturnStatement, isThrowStatement, isWhileStatement } from "typescript/ast/is";
import { type Context, type Scope, symbolRead } from "./context.ts";
import { COMPARISONS, type Comparison } from "./emptiness.ts";
import { changesInPlace, reachOf } from "./fresh.ts";
import { type Alternative, alternativesIn, bare, methodIn, stepIn } from "./syntax.ts";

/** Whether `st` always ends its function's run, its round or its loop, so nothing after it runs. */
export const isLast = (st: Statement | undefined): boolean => {
  if (!st) return false;
  if (isBlock(st)) return isLast(st.statements.at(-1));
  return isReturnStatement(st) || isThrowStatement(st) || isContinueStatement(st) || isBreakStatement(st) || (isIfStatement(st) && isLast(st.thenStatement) && isLast(st.elseStatement));
};

/** A condition that was true, or with `holds` false was false, when what runs from the position `since` on began to. */
type Holding = Alternative & { readonly since: number };

/** What the `if`s before `n` in the block it is a statement of say: one whose `then` always leaves was false, and one whose `else` does was true. */
const saidBefore = (n: Node): readonly Holding[] => {
  const { parent } = n;
  if (!isBlock(parent)) return [];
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

/** Whether `a` and `b` write one expression, of the same variables, that is made of names, fields, numbers and operators. */
const isSame = async (cx: Context, a: Expression, b: Expression): Promise<boolean> => {
  const [left, right] = [bare(a), bare(b)];
  if (isIdentifier(left) && isIdentifier(right)) return left.text === right.text && (await symbolRead(cx, left))?.id === (await symbolRead(cx, right))?.id;
  if (isPropertyAccessExpression(left) && isPropertyAccessExpression(right)) return left.name.text === right.name.text && isSame(cx, left.expression, right.expression);
  if (isNumericLiteral(left) && isNumericLiteral(right)) return Number(left.text) === Number(right.text);
  return isBinaryExpression(left) && isBinaryExpression(right) && left.operatorToken.kind === right.operatorToken.kind && (await isSame(cx, left.left, right.left)) && isSame(cx, left.right, right.right);
};

/** What a comparison says of a count: that it is more than the number it is compared with, at least that, or not that. */
type Said = "more" | "least" | "other";

/** What each comparison says of the count on its left, where it is true and where it is false. */
const ON_LEFT: ReadonlyMap<string, Said> = new Map([["gt true", "more"], ["le false", "more"], ["ge true", "least"], ["lt false", "least"], ["eq true", "least"], ["ne false", "least"], ["ne true", "other"], ["eq false", "other"]]);

/** {@link ON_LEFT}, of the count on its right. */
const ON_RIGHT: ReadonlyMap<string, Said> = new Map([["lt true", "more"], ["ge false", "more"], ["le true", "least"], ["gt false", "least"], ["eq true", "least"], ["ne false", "least"], ["ne true", "other"], ["eq false", "other"]]);

const numberIn = (e: Expression): number | undefined => {
  const written = bare(e);
  return isNumericLiteral(written) ? Number(written.text) : undefined;
};

/** Whether the comparison `by` of the `length` of `array`, which `e` writes, says that the array has an item at `position`. */
const saysInside = async (cx: Context, { e, holds }: Alternative, array: Expression, position: Expression): Promise<boolean> => {
  const test = bare(e);
  const by: Comparison | undefined = isBinaryExpression(test) ? COMPARISONS.get(test.operatorToken.kind) : undefined;
  if (!by || !isBinaryExpression(test)) return false;
  const isLength = async (side: Expression): Promise<boolean> => {
    const read = bare(side);
    return isPropertyAccessExpression(read) && read.name.text === "length" && isSame(cx, read.expression, array);
  };
  const onLeft = await isLength(test.left);
  if (!onLeft && !(await isLength(test.right))) return false;
  const other = onLeft ? test.right : test.left;
  const said = (onLeft ? ON_LEFT : ON_RIGHT).get(`${by} ${holds}`);
  if (said === "more" && (await isSame(cx, other, position))) return true;
  const [least, at] = [numberIn(other), numberIn(position)];
  if (least === undefined || at === undefined) return false;
  return said === "more" ? least >= at : said === "least" ? least > at : said === "other" && least === 0 && at === 0;
};

/** What `n` itself gives a new value, or changes in place. */
const changedBy = (n: Node): Expression | undefined => {
  if (isBinaryExpression(n)) return n.operatorToken.kind >= SyntaxKind.FirstAssignment && n.operatorToken.kind <= SyntaxKind.LastAssignment ? n.left : undefined;
  if (isCallExpression(n)) {
    const method = methodIn(n);
    return method && changesInPlace(method.name.text) ? method.expression : undefined;
  }
  return isPostfixUnaryExpression(n) || isPrefixUnaryExpression(n) ? stepIn(n)?.target : undefined;
};

/** Each name in `n`. */
const namesIn = (n: Node): readonly string[] => {
  const names: string[] = isIdentifier(n) ? [n.text] : [];
  n.forEachChild((part) => void names.push(...namesIn(part)));
  return names;
};

/** Whether anything that can run from `since` on, before `to` ends, may change one of the variables `names`. One that only has the name of another counts too. */
const mayChange = (whole: Node, names: ReadonlySet<string>, since: number, to: number): boolean => {
  const changed = whole.pos >= since && whole.pos < to ? changedBy(whole) : undefined;
  if (changed && namesIn(changed).some((name) => names.has(name))) return true;
  return whole.forEachChild((part) => (part.end > since && part.pos < to && mayChange(part, names, since, to)) || undefined) ?? false;
};

/** Whether a test around `e`, or before it, says that `array` has an item at `position` there: `position < array.length`, or the same said another way. */
export const isInside = async (cx: Context, e: Expression, array: Expression, position: Expression, { law }: Scope): Promise<boolean> => {
  const names = new Set([...namesIn(array), ...namesIn(position)]);
  let top: Node = e;
  while (top.parent && !isFunctionDeclaration(top)) top = top.parent;
  for (const said of holdingAt(e, law !== undefined)) if ((await saysInside(cx, said, array, position)) && !mayChange(top, names, said.since, reachOf(e, said.e))) return true;
  return false;
};
