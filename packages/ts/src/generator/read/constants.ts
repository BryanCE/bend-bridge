/**
 * The literals an expression writes out or names by a top-level constant, and which of two expressions says their type.
 *
 * @module
 */
import type { Symbol as TsSymbol } from "typescript/async";
import type { Expression } from "typescript/ast";
import { isArrayLiteralExpression, isArrowFunction, isConditionalExpression, isIdentifier, isObjectLiteralExpression, isSourceFile, isVariableDeclaration, isVariableDeclarationList, isVariableStatement } from "typescript/ast/is";
import { type Constant, type Context, final, type Sides, symbolRead } from "./context.ts";
import { bare, isConst, literalIn, textIn } from "./syntax.ts";

const constantOf = async (cx: Context, s: TsSymbol): Promise<Constant | undefined> => {
  const declared = await s.declarations[0]?.resolve();
  if (!declared || !cx.inApp(declared) || !isVariableDeclaration(declared) || !declared.initializer || isArrowFunction(declared.initializer)) return undefined;
  const list = declared.parent;
  if (!isVariableDeclarationList(list) || !isConst(list) || !isVariableStatement(list.parent) || !isSourceFile(list.parent.parent)) return undefined;
  return { declared, literal: literalIn(declared.initializer) };
};

/** The constant `e` names, through imports; undefined when it names none. */
export const constantIn = async (cx: Context, e: Expression): Promise<Constant | undefined> => {
  const id = bare(e);
  const s = isIdentifier(id) ? await final(cx, await symbolRead(cx, id)) : undefined;
  if (!s) return undefined;
  if (!cx.constants.has(s.id)) cx.constants.set(s.id, await constantOf(cx, s));
  return cx.constants.get(s.id);
};

/** The text `e` writes out, or names by a constant; undefined for any other expression. */
export const textOf = async (cx: Context, e: Expression): Promise<string | undefined> => textIn((await constantIn(cx, e))?.literal ?? e);

/** Whether `e` is written out, or names a constant, with no type of its own: its place decides its type. */
const typedByPlace = async (cx: Context, e: Expression): Promise<boolean> => {
  const written = bare(e);
  if (isConditionalExpression(written)) return (await typedByPlace(cx, written.whenTrue)) && (await typedByPlace(cx, written.whenFalse));
  if (literalIn(written) || isArrayLiteralExpression(written) || isObjectLiteralExpression(written)) return true;
  const constant = await constantIn(cx, written);
  return constant?.literal !== undefined && !constant.declared.type;
};

/** Which of two expressions says their type. A constant with a type says it only beside a literal: any other value does before it. */
export const sidesOf = async (cx: Context, left: Expression, right: Expression): Promise<Sides> => {
  const swapped = (await typedByPlace(cx, left)) || ((await constantIn(cx, left)) !== undefined && !(await typedByPlace(cx, right)));
  return swapped ? { typed: right, other: left, swapped } : { typed: left, other: right, swapped };
};
