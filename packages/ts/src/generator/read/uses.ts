/**
 * Where a variable is used, by its own name or by a local function that uses it, and what an assignment gives a value to. Names are told apart by what they stand for, never by their text alone.
 *
 * @module
 */
import { SyntaxKind } from "typescript/ast";
import type { ArrowFunction, Expression, Identifier, Node } from "typescript/ast";
import { isArrayLiteralExpression, isArrowFunction, isBinaryExpression, isForInStatement, isForOfStatement, isIdentifier, isObjectLiteralExpression, isPostfixUnaryExpression, isPrefixUnaryExpression, isPropertyAssignment, isShorthandPropertyAssignment, isSourceFile, isSpreadAssignment, isSpreadElement, isVariableDeclaration, isVariableDeclarationList } from "typescript/ast/is";
import { type Context, symbolRead } from "./context.ts";
import { bare, stepIn } from "./syntax.ts";

/** Variables: the name each has, by its symbol's id. */
type Variables = ReadonlyMap<number, string>;

/** Whether a search leaves out `n`, a part of what it goes through, and all that is in it. `inArrow` is whether an arrow function there has `n` in it. */
type Skips = (n: Node, inArrow: boolean) => boolean;

/** Whether `inner` is `outer` or a part of it. */
export const holds = (outer: Node, inner: Node): boolean => outer.pos <= inner.pos && inner.end <= outer.end;

/** Each place that `to`, the left of an assignment or the head of a loop, gives a value to: `to` itself, or every one in the pattern it is. */
const placesIn = (to: Expression): readonly Expression[] => {
  const place = bare(to);
  if (isArrayLiteralExpression(place)) return place.elements.flatMap(placesIn);
  if (isSpreadElement(place)) return placesIn(place.expression);
  if (isObjectLiteralExpression(place))
    return place.properties.flatMap((part): readonly Expression[] => (isShorthandPropertyAssignment(part) ? [part.name].filter(isIdentifier) : isPropertyAssignment(part) ? placesIn(part.initializer) : isSpreadAssignment(part) ? placesIn(part.expression) : []));
  // In a pattern, `a = 1` is a place with a default.
  return isBinaryExpression(place) && place.operatorToken.kind === SyntaxKind.EqualsToken ? placesIn(place.left) : [place];
};

/** Each place that `n` itself gives a new value: by an assignment of any kind, a step, or a loop whose head names what each round sets. The one list of what assigns. */
export const assignedBy = (n: Node): readonly Expression[] => {
  if (isBinaryExpression(n)) return n.operatorToken.kind >= SyntaxKind.FirstAssignment && n.operatorToken.kind <= SyntaxKind.LastAssignment ? placesIn(n.left) : [];
  if (isForOfStatement(n) || isForInStatement(n)) return isVariableDeclarationList(n.initializer) ? [] : placesIn(n.initializer);
  const step = isPostfixUnaryExpression(n) || isPrefixUnaryExpression(n) ? stepIn(n) : undefined;
  return step ? [step.target] : [];
};

/** The variables that `ids` name. */
export const variablesOf = async (cx: Context, ids: readonly Identifier[]): Promise<Variables> => {
  const variables = new Map<number, string>();
  for (const id of ids) {
    const symbol = await symbolRead(cx, id);
    if (symbol) variables.set(symbol.id, id.text);
  }
  return variables;
};

/** Each place in `n` that names one of `variables`, in order. A function that uses one is no such place: {@link usesIn} finds those too. */
export const namedIn = async (cx: Context, n: Node, variables: Variables, skips: Skips = () => false): Promise<readonly Identifier[]> => {
  const texts = new Set(variables.values());
  const written: Identifier[] = [];
  const visit = (part: Node, inArrow: boolean): void => {
    if (skips(part, inArrow)) return;
    if (isIdentifier(part) && texts.has(part.text)) written.push(part);
    part.forEachChild((inner) => visit(inner, inArrow || isArrowFunction(part)));
  };
  visit(n, false);
  const named: Identifier[] = [];
  for (const id of written) {
    const symbol = await symbolRead(cx, id);
    if (symbol && variables.has(symbol.id)) named.push(id);
  }
  return named;
};

/** A local's name, and the arrow function it holds. */
type LocalFunction = { readonly name: Identifier; readonly arrow: ArrowFunction };

/** Each local function that can use the variable which `declared` declares. One that `declared` is inside of has another such variable each time it runs. */
const functionsBeside = (declared: Node): readonly LocalFunction[] => {
  let top = declared;
  while (!isSourceFile(top) && !isSourceFile(top.parent)) top = top.parent;
  const functions: LocalFunction[] = [];
  const visit = (n: Node): void => {
    const arrow = isVariableDeclaration(n) && n.initializer ? bare(n.initializer) : undefined;
    if (isVariableDeclaration(n) && isIdentifier(n.name) && arrow && isArrowFunction(arrow) && !holds(arrow, declared)) functions.push({ name: n.name, arrow });
    n.forEachChild(visit);
  };
  visit(top);
  return functions;
};

/** The variable that `of` names, and each local function that uses it, itself or by another of them. */
const waysTo = async (cx: Context, of: Identifier): Promise<Variables> => {
  const declared = await (await symbolRead(cx, of))?.declarations[0]?.resolve();
  let ways = await variablesOf(cx, [of]);
  let others = declared ? functionsBeside(declared) : [];
  for (;;) {
    const using: LocalFunction[] = [];
    for (const one of others) if ((await namedIn(cx, one.arrow, ways)).length) using.push(one);
    if (!using.length) return ways;
    ways = new Map([...ways, ...(await variablesOf(cx, using.map(({ name }) => name)))]);
    others = others.filter((one) => !using.includes(one));
  }
};

/** Each place in `n` that uses the variable which `of` names, in order: that names it, or a local function that uses it, itself or by another. What such a function reads depends on when it runs, which nothing in its name says. */
export const usesIn = async (cx: Context, n: Node, of: Identifier, skips?: Skips): Promise<readonly Identifier[]> => namedIn(cx, n, await waysTo(cx, of), skips);
