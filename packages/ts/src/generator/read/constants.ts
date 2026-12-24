/**
 * The literals an expression writes out, or names by a top-level constant, an entry of one or an enum member, and which of two expressions says their type.
 *
 * @module
 */
import { SymbolFlags, TypeFlags } from "typescript/async";
import type { Symbol as TsSymbol, Type } from "typescript/async";
import type { ElementAccessExpression, Expression, ObjectLiteralExpression } from "typescript/ast";
import { isArrayLiteralExpression, isArrowFunction, isCallExpression, isConditionalExpression, isElementAccessExpression, isEnumMember, isIdentifier, isObjectLiteralExpression, isPropertyAccessExpression, isSourceFile, isVariableDeclaration, isVariableDeclarationList, isVariableStatement } from "typescript/ast/is";
import { tagName } from "@bend-bridge/core";
import type { K, Value } from "@bend-bridge/core";
import { canLeaveOut } from "../read-types.ts";
import { type Constant, type Context, declOf, final, functionOf, type Scope, type Sides, symbolRead } from "./context.ts";
import { absentIn } from "./optional.ts";
import { isOwnType } from "./receivers.ts";
import { assertedIn, bare, booleanIn, isConst, literalIn, numberIn, onlyArgumentIn, partsWritten, propertyIn, textIn } from "./syntax.ts";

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

/** The types whose values can't be changed, whatever they hold. */
const READONLY = ["ReadonlyArray", "ReadonlyMap", "ReadonlySet"];

/** Whether the app can't change a value of `type`, nor anything inside it. `seen` has the types looked at already: one that holds itself is what the rest of it says. */
export const isReadonlyThroughout = async (cx: Context, type: Type, seen = new Set<number>()): Promise<boolean> => {
  if (seen.has(type.id)) return true;
  seen.add(type.id);
  const all = async (types: readonly Type[]): Promise<boolean> => (await Promise.all(types.map((part) => isReadonlyThroughout(cx, part, seen)))).every(Boolean);
  if (type.isUnionType()) return all(await type.getTypes());
  const parts = type.isIntersectionType() ? await type.getTypes() : [type];
  // A brand is a number or a string with a property that no value has.
  if (!parts.every((part) => (part.flags & TypeFlags.Object) !== 0)) return !parts.some((part) => (part.flags & (TypeFlags.Any | TypeFlags.Unknown | TypeFlags.NonPrimitive)) !== 0);
  if (type.isTupleType()) return (await type.getTarget()).readonly && all(await cx.checker.getTypeArguments(type));
  if (type.isTypeReference() && (await isOwnType(cx, type, READONLY))) return all(await cx.checker.getTypeArguments(type));
  const [fields, indexes] = await Promise.all([cx.checker.getPropertiesOfType(type), cx.checker.getIndexInfosOfType(type)]);
  if (indexes.some(({ isReadonly }) => !isReadonly) || !(await Promise.all(fields.map(cx.checker.isReadonlySymbol))).every(Boolean)) return false;
  return all([...(await Promise.all(fields.map(cx.checker.getTypeOfSymbol))), ...indexes.map(({ valueType }) => valueType)]);
};

/** The value that `e` freezes, by `Object.freeze(value)`; undefined for any other expression. */
const frozenIn = async (cx: Context, e: Expression): Promise<Expression | undefined> => {
  const call = bare(e);
  return isCallExpression(call) && (await functionOf(cx, "Object", call)) === "freeze" ? onlyArgumentIn(call) : undefined;
};

/** The literal `e` writes, a `null` or an `undefined` included, or the array or object of literals and constants it writes, frozen or not; undefined for any other expression. */
const literalOf = async (cx: Context, e: Expression): Promise<Expression | undefined> => {
  if (await absentIn(cx, e)) return bare(e);
  const fixed = await fixedIn(cx, e);
  if (fixed) return fixed;
  const { written } = assertedIn(e);
  const frozen = await frozenIn(cx, written);
  if (frozen) return literalOf(cx, frozen);
  const parts = partsWritten(written);
  if (!parts) return undefined;
  for (const part of parts) if (((await literalOf(cx, part)) ?? (await constantIn(cx, part))?.literal) === undefined) return undefined;
  return written;
};

const constantOf = async (cx: Context, s: TsSymbol): Promise<Constant | undefined> => {
  const declared = await cx.inApp(s.declarations[0]);
  if (!declared || !isVariableDeclaration(declared) || !declared.initializer || isArrowFunction(declared.initializer)) return undefined;
  const list = declared.parent;
  if (!isVariableDeclarationList(list) || !isConst(list) || !isVariableStatement(list.parent) || !isSourceFile(list.parent.parent)) return undefined;
  const { isConst: isAsConst, satisfies } = assertedIn(declared.initializer);
  const typed = declared.type ? declared.name : satisfies;
  const literal = await literalOf(cx, declared.initializer);
  const isWhole = literal !== undefined && partsWritten(literal) !== undefined;
  // `as const` keeps the app from changing a value only through the type that comes of it, and a type written on the constant comes before that one.
  const canChange = isWhole && (!isAsConst || declared.type !== undefined) && !(await isReadonlyThroughout(cx, await cx.checker.getTypeAtLocation(declared.name)));
  return { declared, type: typed && (await cx.checker.getTypeAtLocation(typed)), literal: canChange ? undefined : literal, canChange };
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

/** The entry that `from` writes in the value of the constant `declared`, of the type `type` where that says one, and else of its own. */
const entryFrom = async (cx: Context, declared: Constant["declared"], from: Expression, type: Type | undefined): Promise<Constant> => {
  const literal = await literalOf(cx, from);
  const named = literal ? undefined : await constantIn(cx, from);
  return { declared, type: type ?? named?.type, literal: literal ?? named?.literal, canChange: named?.canChange ?? false };
};

/** The entry of a table at `key`, of the type the table's own gives it; undefined when it has none, and that type doesn't say it may leave it out. */
export const entryAt = async (cx: Context, { constant: { declared, type: whole }, entries }: Table, key: string): Promise<Constant | undefined> => {
  const from = entries.get(key);
  const property = whole && (await cx.checker.getPropertyOfType(whole, key));
  const type = property && (await cx.checker.getTypeOfSymbol(property));
  if (from) return entryFrom(cx, declared, from, type);
  return property && property.flags & SymbolFlags.Optional ? { declared, type, literal: undefined, canChange: false, leftOut: true } : undefined;
};

/** The item of an `as const` list that `LIST[0]` reads; undefined for any other expression. A list with a type of its own is read as any array is. */
const itemIn = async (cx: Context, e: ElementAccessExpression): Promise<Constant | undefined> => {
  const position = numberIn(e.argumentExpression);
  const list = position === undefined ? undefined : await constantIn(cx, e.expression);
  const from = position !== undefined && list?.literal && !list.type && isArrayLiteralExpression(list.literal) ? list.literal.elements[position] : undefined;
  return list && from && entryFrom(cx, list.declared, from, undefined);
};

/** The entry that `TABLE.key`, `TABLE["key"]` or `LIST[0]` ({@link itemIn}) reads; undefined for any other expression. */
const entryIn = async (cx: Context, e: Expression): Promise<Constant | undefined> => {
  if (!isPropertyAccessExpression(e) && !isElementAccessExpression(e)) return undefined;
  const item = isElementAccessExpression(e) ? await itemIn(cx, e) : undefined;
  if (item) return item;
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

/** `constant`, which `e` reads, as the literal it is set to: a value of its own type, or with none, what that literal is where `e` is. There `want` only gives it its type, and what reads `e` says whether it fits: a number is text in a template. */
export const constantValue = async (cx: Context, e: Expression, { declared, type, literal, canChange, leftOut }: Constant, want: K | undefined, scope: Scope): Promise<Value | undefined> => {
  const text = e.getText();
  if (canChange) {
    const fix = declared.type
      ? "make its type readonly throughout, with `Readonly<...>`, `readonly T[]` or readonly fields, and the types inside it too"
      : "make it readonly throughout: write `as const` after the value, or give it a type such as `Readonly<...>` or `readonly T[]`";
    return cx.refuse(e, `\`${text}\` is a top-level constant whose value your app can change while it runs`, fix);
  }
  if (!literal && !leftOut) return cx.refuse(e, `\`${text}\` is a top-level constant, and its value isn't a number, string or boolean literal`, "pass it in as a parameter");
  const k = type && (await cx.kindOfType(type, `${cx.where(declared.name)} const ${text}`, `const ${text}`));
  if (type && !k) return undefined;
  if (!literal) return k && { v: "none", k: canLeaveOut(k), at: cx.where(e) };
  const value = k ? await cx.read.value(cx, literal, k, scope) : (await cx.read.operand(cx, literal, want, scope))?.value;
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
