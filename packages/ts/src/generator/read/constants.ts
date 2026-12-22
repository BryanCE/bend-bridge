/**
 * The literals an expression writes out, or names by a top-level constant, an entry of one or an enum member, and which of two expressions says their type.
 *
 * @module
 */
import { SymbolFlags } from "typescript/async";
import type { Symbol as TsSymbol } from "typescript/async";
import type { Expression, ObjectLiteralExpression } from "typescript/ast";
import { isArrayLiteralExpression, isArrowFunction, isConditionalExpression, isElementAccessExpression, isEnumMember, isIdentifier, isObjectLiteralExpression, isPropertyAccessExpression, isSourceFile, isVariableDeclaration, isVariableDeclarationList, isVariableStatement } from "typescript/ast/is";
import { tagName } from "@bend-bridge/core";
import type { K, Value } from "@bend-bridge/core";
import { type Constant, type Context, declOf, final, type Scope, type Sides, symbolRead } from "./context.ts";
import { absentIn } from "./optional.ts";
import { assertedIn, bare, booleanIn, isConst, literalIn, partsWritten, propertyIn, textIn } from "./syntax.ts";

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

/** The literal `e` writes, or the array or object of literals and constants it writes; undefined for any other expression. */
const literalOf = async (cx: Context, e: Expression): Promise<Expression | undefined> => {
  const fixed = await fixedIn(cx, e);
  if (fixed) return fixed;
  const { written } = assertedIn(e);
  const parts = partsWritten(written);
  if (!parts) return undefined;
  for (const part of parts) if (((await literalOf(cx, part)) ?? (await constantIn(cx, part))?.literal) === undefined) return undefined;
  return written;
};

const constantOf = async (cx: Context, s: TsSymbol): Promise<Constant | undefined> => {
  const declared = await s.declarations[0]?.resolve();
  if (!declared || !cx.inApp(declared) || !isVariableDeclaration(declared) || !declared.initializer || isArrowFunction(declared.initializer)) return undefined;
  const list = declared.parent;
  if (!isVariableDeclarationList(list) || !isConst(list) || !isVariableStatement(list.parent) || !isSourceFile(list.parent.parent)) return undefined;
  const { isConst: isFrozen, satisfies } = assertedIn(declared.initializer);
  const typed = declared.type ? declared.name : satisfies;
  const literal = await literalOf(cx, declared.initializer);
  // An array or an object that nothing gives a type or freezes can hold anything later.
  const isKept = typed !== undefined || isFrozen || (literal !== undefined && partsWritten(literal) === undefined);
  return { declared, type: typed && (await cx.checker.getTypeAtLocation(typed)), literal: isKept ? literal : undefined };
};

/** A constant set to an object of literals, by the key of each entry. */
export type Table = { readonly constant: Constant; readonly entries: ReadonlyMap<string, Expression> };

const entriesIn = (e: ObjectLiteralExpression): ReadonlyMap<string, Expression> =>
  new Map(e.properties.flatMap((p) => { const property = propertyIn(p); return property ? [[property.name, property.from] as const] : []; }));

/** The table `e` names; undefined when it names none, and for a `Record<string, V>`, which is a map: any string is a key of it. */
export const tableIn = async (cx: Context, e: Expression): Promise<Table | undefined> => {
  const constant = await constantIn(cx, e);
  if (!constant?.literal || !isObjectLiteralExpression(constant.literal)) return undefined;
  if (constant.type && (await cx.checker.getIndexInfosOfType(constant.type)).length) return undefined;
  return { constant, entries: entriesIn(constant.literal) };
};

/** The entry of a table at `key`, of the type the table's own gives it; undefined when it has none. */
export const entryAt = async (cx: Context, { constant: { declared, type: whole }, entries }: Table, key: string): Promise<Constant | undefined> => {
  const from = entries.get(key);
  if (!from) return undefined;
  const property = whole && (await cx.checker.getPropertyOfType(whole, key));
  const literal = await literalOf(cx, from);
  const named = literal ? undefined : await constantIn(cx, from);
  return { declared, type: property ? await cx.checker.getTypeOfSymbol(property) : named?.type, literal: literal ?? named?.literal };
};

/** The entry of a table that `TABLE.key` or `TABLE["key"]` reads; undefined for any other expression. */
const entryIn = async (cx: Context, e: Expression): Promise<Constant | undefined> => {
  if (!isPropertyAccessExpression(e) && !isElementAccessExpression(e)) return undefined;
  const table = await tableIn(cx, e.expression);
  if (!table) return undefined;
  const key = isPropertyAccessExpression(e) ? e.name.text : await textOf(cx, e.argumentExpression);
  return key === undefined ? undefined : entryAt(cx, table, key);
};

/** The constant `e` names, through imports, or the entry of one it reads; undefined when it does neither. */
export const constantIn = async (cx: Context, e: Expression): Promise<Constant | undefined> => {
  const named = bare(e);
  if (!isIdentifier(named)) return entryIn(cx, named);
  const s = await final(cx, await symbolRead(cx, named));
  if (!s) return undefined;
  if (!cx.constants.has(s.id)) {
    // A constant whose value names itself is none.
    cx.constants.set(s.id, undefined);
    cx.constants.set(s.id, await constantOf(cx, s));
  }
  return cx.constants.get(s.id);
};

/** `constant`, which `e` reads, as the literal it is set to, of its own type or else for a place of type `want`. */
export const constantValue = async (cx: Context, e: Expression, { declared, type, literal }: Constant, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const text = e.getText();
  if (!literal) return cx.refuse(e, `\`${text}\` is a top-level constant, and its value isn't a number, string or boolean literal`, "pass it in as a parameter");
  const k = type ? await cx.kindOfType(type, `${cx.where(declared.name)} const ${text}`, `const ${text}`) : want;
  if (type && !k) return undefined;
  const value = await cx.read.value(cx, literal, k, scope);
  return value && { ...value, at: cx.where(e) };
};

/** The text `e` writes out, or names by a constant or an enum member; undefined for any other expression. */
export const textOf = async (cx: Context, e: Expression): Promise<string | undefined> => {
  const written = (await constantIn(cx, e))?.literal ?? e;
  const member = await memberIn(cx, written);
  return member ? textOfMember(member) : textIn(written);
};

/** The case whose tag `e` writes out, or names: a string or a boolean, as the IR names it. Undefined for any other expression. */
export const caseNamed = async (cx: Context, e: Expression): Promise<string | undefined> => {
  const tag = (await textOf(cx, e)) ?? booleanIn((await constantIn(cx, e))?.literal ?? e);
  return tag === undefined ? undefined : tagName({ tag });
};

/** Whether `e` is written out, or names a constant, with no type of its own: its place decides its type. */
const typedByPlace = async (cx: Context, e: Expression): Promise<boolean> => {
  const written = bare(e);
  if (isConditionalExpression(written)) return (await typedByPlace(cx, written.whenTrue)) && (await typedByPlace(cx, written.whenFalse));
  if ((await fixedIn(cx, written)) || isArrayLiteralExpression(written) || isObjectLiteralExpression(written) || (await absentIn(cx, written))) return true;
  const constant = await constantIn(cx, written);
  if (constant) return constant.literal !== undefined && !constant.type;
  const table = isElementAccessExpression(written) ? await tableIn(cx, written.expression) : undefined;
  if (!table) return false;
  for (const from of table.entries.values()) if (!(await typedByPlace(cx, from))) return false;
  return !table.constant.type;
};

/** Which of two expressions says their type. A constant with a type says it only beside a literal: any other value does before it. `undefined` and `null` never say it. */
export const sidesOf = async (cx: Context, left: Expression, right: Expression): Promise<Sides> => {
  const typeless = (await typedByPlace(cx, left)) || ((await constantIn(cx, left)) !== undefined && !(await typedByPlace(cx, right)));
  const swapped = typeless && (await absentIn(cx, right)) === undefined;
  return swapped ? { typed: right, other: left, swapped } : { typed: left, other: right, swapped };
};
