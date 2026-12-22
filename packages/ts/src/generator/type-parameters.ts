/**
 * What a generic function's type parameters stand for in one use of it. TypeScript puts type arguments into a signature and
 * not into a body, so a type written in the body still names the parameters: these read it as the type it is for that use.
 *
 * @module
 */
import { IndexKind, ObjectFlags, SymbolFlags, TypeFlags } from "typescript/async";
import type { Checker, IndexedAccessType, IntersectionType, ObjectType, Type, TypeReference } from "typescript/async";

/** The type each type parameter stands for, by the parameter's own type id. */
export type Standing = ReadonlyMap<number, Type>;

/** Outside a generic function no type parameter stands for anything. */
export const NONE_STANDING: Standing = new Map();

const has = (t: Type, flags: TypeFlags): boolean => (t.flags & flags) !== 0;

/** The parts of a nullable type that hold no value. */
const ABSENT = [TypeFlags.Null, TypeFlags.Undefined] as const;
const isAbsent = (t: Type): boolean => ABSENT.some((flag) => has(t, flag));

const uniqueById = (types: readonly Type[]): readonly Type[] => [...new Map(types.map((t) => [t.id, t])).values()];

/** Whether two lists hold the same types, in any order. */
const sameTypes = (a: readonly Type[], b: readonly Type[]): boolean => a.length === b.length && a.every(({ id }) => b.some((t) => t.id === id));

/** The members of a union as TypeScript has it, or the one type `t` is. */
const writtenMembers = async (t: Type): Promise<readonly Type[]> => (t.isUnionType() ? await t.getTypes() : [t]);

/** `T["id"]` or `T[number]` as the type it reads; undefined for a key that is neither a literal nor a position. */
const accessed = async (checker: Checker, t: IndexedAccessType, standing: Standing): Promise<Type | undefined> => {
  const of = await stoodFor(checker, await t.getObjectType(), standing);
  const key = await stoodFor(checker, await t.getIndexType(), standing);
  if (key.isStringLiteralType()) return checker.getTypeOfPropertyOfType(of, key.value);
  return has(key, TypeFlags.Number) ? checker.getIndexTypeOfType(of, IndexKind.Number) : undefined;
};

/** What is left of a type parameter's type where TypeScript narrowed it, as in `T & {}`: the members that are also each of the other parts. */
const narrowedMembers = async (checker: Checker, t: IntersectionType, standing: Standing): Promise<readonly Type[] | undefined> => {
  const parts = await t.getTypes();
  const parameter = parts.find((part) => standing.has(part.id));
  if (!parameter) return undefined;
  const others = await Promise.all(parts.filter((part) => part !== parameter).map((part) => stoodFor(checker, part, standing)));
  const kept: Type[] = [];
  for (const member of await membersOf(checker, parameter, standing))
    if ((await Promise.all(others.map((other) => checker.isTypeAssignableTo(member, other)))).every(Boolean)) kept.push(member);
  return kept;
};

/** The types a value of type `t` can have, each once: a union's members, or its one type, with each type parameter as what it stands for. */
export const membersOf = async (checker: Checker, t: Type, standing: Standing): Promise<readonly Type[]> => {
  if (!standing.size) return writtenMembers(t);
  const argument = standing.get(t.id);
  if (argument) return membersOf(checker, argument, standing);
  if (t.isUnionType()) return uniqueById((await Promise.all((await t.getTypes()).map((part) => membersOf(checker, part, standing)))).flat());
  if (t.isIndexedAccessType()) {
    const read = await accessed(checker, t, standing);
    return read ? membersOf(checker, read, standing) : [t];
  }
  return (t.isIntersectionType() ? await narrowedMembers(checker, t, standing) : undefined) ?? [t];
};

/** A type TypeScript has already made whose members are `members`: one of them, or what one of `known` is without `null` and `undefined`. */
const typeOfMembers = async (checker: Checker, members: readonly Type[], known: readonly Type[]): Promise<Type | undefined> => {
  if (members.length < 2) return members[0];
  for (const candidate of known) {
    const present = await checker.getNonNullableType(candidate);
    if (sameTypes(await writtenMembers(present), members)) return present;
  }
  return undefined;
};

/**
 * `t` with each type parameter that it is, or is a union or a narrowing of, as what that stands for. The types inside an array, an
 * object or a tuple are for whoever reads those to ask about. `t` itself where TypeScript has made no type of what it comes to.
 */
export const stoodFor = async (checker: Checker, t: Type, standing: Standing): Promise<Type> => {
  if (!standing.size || !has(t, TypeFlags.TypeParameter | TypeFlags.UnionOrIntersection | TypeFlags.IndexedAccess)) return t;
  const argument = standing.get(t.id);
  if (argument) return stoodFor(checker, argument, standing);
  const written = await writtenMembers(t);
  const members = await membersOf(checker, t, standing);
  if (sameTypes(written, members)) return t;
  if (!members.length) return checker.getNeverType();
  const present = members.filter((m) => !isAbsent(m));
  const base = await typeOfMembers(checker, present.length ? present : members.slice(0, 1), [...standing.values(), ...written]);
  if (!base) return t;
  const absent = ABSENT.filter((flag) => members.some((m) => has(m, flag))).reduce((flags, flag) => flags | flag, 0);
  return absent ? checker.getNullableType(base, absent) : base;
};

/** Whether `t` is written in place as an object, so its fields are part of it and not of a type with a name. */
const isObjectInPlace = async (t: Type): Promise<boolean> => (((await t.getSymbol())?.flags ?? 0) & (SymbolFlags.TypeLiteral | SymbolFlags.ObjectLiteral)) !== 0;

const isReference = (t: ObjectType): t is TypeReference => (t.objectFlags & ObjectFlags.Reference) !== 0;

/** The types `t` is written with. */
const partsOf = async (checker: Checker, t: Type): Promise<readonly Type[]> => {
  if (t.isUnionType() || t.isIntersectionType()) return t.getTypes();
  if (t.isIndexedAccessType()) return [await t.getObjectType(), await t.getIndexType()];
  if (!t.isObjectType()) return [];
  if (isReference(t)) return checker.getTypeArguments(t);
  if (!(await isObjectInPlace(t))) return t.getAliasTypeArguments();
  return [...(await checker.getTypeOfSymbol(await checker.getPropertiesOfType(t))), ...(await checker.getIndexInfosOfType(t)).map(({ valueType }) => valueType)];
};

/** Whether `t` names a type parameter at any depth. */
export const namesParameter = async (checker: Checker, t: Type, seen = new Set<number>()): Promise<boolean> => {
  if (has(t, TypeFlags.TypeParameter)) return true;
  if (seen.has(t.id)) return false;
  seen.add(t.id);
  for (const part of await partsOf(checker, t)) if (await namesParameter(checker, part, seen)) return true;
  return false;
};
