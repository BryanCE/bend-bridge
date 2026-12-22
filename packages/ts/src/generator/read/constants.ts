/**
 * The literals an expression writes out, or names by a top-level constant or an enum member, and which of two expressions says their type.
 *
 * @module
 */
import { SymbolFlags } from "typescript/async";
import type { Symbol as TsSymbol } from "typescript/async";
import type { Expression } from "typescript/ast";
import { isArrayLiteralExpression, isArrowFunction, isConditionalExpression, isEnumMember, isIdentifier, isObjectLiteralExpression, isPropertyAccessExpression, isSourceFile, isVariableDeclaration, isVariableDeclarationList, isVariableStatement } from "typescript/ast/is";
import type { K, Value } from "@bend-bridge/core";
import { type Constant, type Context, declOf, final, type Sides, symbolRead } from "./context.ts";
import { absentIn } from "./optional.ts";
import { bare, isConst, literalIn, textIn } from "./syntax.ts";

/** The enum member `e` names, such as `Level.Pro`, through imports; undefined when it names none. */
export const memberIn = async (cx: Context, e: Expression): Promise<TsSymbol | undefined> => {
  const access = bare(e);
  const s = isPropertyAccessExpression(access) ? await cx.checker.getSymbolAtLocation(access.name) : undefined;
  return s && s.flags & SymbolFlags.EnumMember ? s : undefined;
};

/** The string literal enum member `member` is set to; undefined when it is set to anything else. */
const textOfMember = async (member: TsSymbol): Promise<string | undefined> => {
  const declared = await member.declarations[0]?.resolve();
  return declared && isEnumMember(declared) && declared.initializer ? textIn(declared.initializer) : undefined;
};

/** Enum member `member`, which `e` names, as the string it is, for a place of type `want`: a string there, or a value of `want` when that has it, and else of its own enum. */
export const memberValue = async (cx: Context, e: Expression, member: TsSymbol, want: K | undefined): Promise<Value | undefined> => {
  const at = cx.where(e);
  const text = e.getText();
  const declaring = await member.getParent();
  const own = declaring && (await cx.kindOfType(await cx.checker.getDeclaredTypeOfSymbol(declaring), `${at} ${text}`, text));
  const tag = own && (await textOfMember(member));
  if (tag === undefined) return undefined;
  if (want?.k === "string") return { v: "lit", k: want, value: tag, at };
  const d = declOf(cx, want);
  const type = want?.k === "ref" && d?.kind === "enum" && d.values.some((x) => x.value === tag) ? want : own;
  return type?.k === "ref" ? { v: "make", type, tag, fields: new Map(), at } : undefined;
};

/** The literal `e` writes out, or the enum member it names; undefined for any other expression. */
export const fixedIn = async (cx: Context, e: Expression): Promise<Expression | undefined> => literalIn(e) ?? ((await memberIn(cx, e)) && bare(e));

const constantOf = async (cx: Context, s: TsSymbol): Promise<Constant | undefined> => {
  const declared = await s.declarations[0]?.resolve();
  if (!declared || !cx.inApp(declared) || !isVariableDeclaration(declared) || !declared.initializer || isArrowFunction(declared.initializer)) return undefined;
  const list = declared.parent;
  if (!isVariableDeclarationList(list) || !isConst(list) || !isVariableStatement(list.parent) || !isSourceFile(list.parent.parent)) return undefined;
  return { declared, literal: await fixedIn(cx, declared.initializer) };
};

/** The constant `e` names, through imports; undefined when it names none. */
export const constantIn = async (cx: Context, e: Expression): Promise<Constant | undefined> => {
  const id = bare(e);
  const s = isIdentifier(id) ? await final(cx, await symbolRead(cx, id)) : undefined;
  if (!s) return undefined;
  if (!cx.constants.has(s.id)) cx.constants.set(s.id, await constantOf(cx, s));
  return cx.constants.get(s.id);
};

/** The text `e` writes out, or names by a constant or an enum member; undefined for any other expression. */
export const textOf = async (cx: Context, e: Expression): Promise<string | undefined> => {
  const written = (await constantIn(cx, e))?.literal ?? e;
  const member = await memberIn(cx, written);
  return member ? textOfMember(member) : textIn(written);
};

/** Whether `e` is written out, or names a constant, with no type of its own: its place decides its type. */
const typedByPlace = async (cx: Context, e: Expression): Promise<boolean> => {
  const written = bare(e);
  if (isConditionalExpression(written)) return (await typedByPlace(cx, written.whenTrue)) && (await typedByPlace(cx, written.whenFalse));
  if ((await fixedIn(cx, written)) || isArrayLiteralExpression(written) || isObjectLiteralExpression(written) || (await absentIn(cx, written))) return true;
  const constant = await constantIn(cx, written);
  return constant?.literal !== undefined && !constant.declared.type;
};

/** Which of two expressions says their type. A constant with a type says it only beside a literal: any other value does before it. `undefined` and `null` never say it. */
export const sidesOf = async (cx: Context, left: Expression, right: Expression): Promise<Sides> => {
  const typeless = (await typedByPlace(cx, left)) || ((await constantIn(cx, left)) !== undefined && !(await typedByPlace(cx, right)));
  const swapped = typeless && (await absentIn(cx, right)) === undefined;
  return swapped ? { typed: right, other: left, swapped } : { typed: left, other: right, swapped };
};
