/**
 * What a generic function's type parameters stand for in one use of it. TypeScript puts type arguments into a signature and
 * not into a body, so a type written in the body still names the parameters: these read it as the type it is for that use.
 *
 * @module
 */
import { IndexKind, ObjectFlags, SymbolFlags, TypeFlags } from "typescript/async";
import type { IndexedAccessType, IntersectionType, ObjectType, Type, TypeReference } from "typescript/async";
import type { Facts } from "./facts.ts";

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
const accessed = async (checker: Facts, t: IndexedAccessType, standing: Standing): Promise<Type | undefined> => {
  const read = async (part: Promise<Type>): Promise<Type> => substituted(checker, await part, standing);
  const [of, key] = await Promise.all([read(t.getObjectType()), read(t.getIndexType())]);
  if (key.isStringLiteralType()) return checker.getTypeOfPropertyOfType(of, key.value);
  return has(key, TypeFlags.Number) ? checker.getIndexTypeOfType(of, IndexKind.Number) : undefined;
};

/** What is left of a type parameter's type where TypeScript narrowed it, as in `T & {}`: the members that are also each of the other parts. */
const narrowedMembers = async (checker: Facts, t: IntersectionType, standing: Standing): Promise<readonly Type[] | undefined> => {
  const parts = await t.getTypes();
  const parameter = parts.find((part) => standing.has(part.id));
  if (!parameter) return undefined;
  const others = await Promise.all(parts.filter((part) => part !== parameter).map((part) => substituted(checker, part, standing)));
  const kept: Type[] = [];
  for (const member of await membersOf(checker, parameter, standing))
    if ((await Promise.all(others.map((other) => checker.isTypeAssignableTo(member, other)))).every(Boolean)) kept.push(member);
  return kept;
};

/** The types a value of type `t` can have, each once: a union's members, or its one type, with each type parameter as what it stands for. */
export const membersOf = async (checker: Facts, t: Type, standing: Standing): Promise<readonly Type[]> => {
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
const typeOfMembers = async (checker: Facts, members: readonly Type[], known: readonly Type[]): Promise<Type | undefined> => {
  if (members.length < 2) return members[0];
  for (const candidate of known) {
    const present = await checker.getNonNullableType(candidate);
    if (sameTypes(await writtenMembers(present), members)) return present;
  }
  return undefined;
};

/** {@link stoodFor}, worked out anew. */
const substituted = async (checker: Facts, t: Type, standing: Standing): Promise<Type> => {
  if (!has(t, TypeFlags.TypeParameter | TypeFlags.UnionOrIntersection | TypeFlags.IndexedAccess)) return t;
  const argument = standing.get(t.id);
  if (argument) return substituted(checker, argument, standing);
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

/** What {@link stoodFor} gave for each type, by the type's id, apart for each list of types the parameters stand for. */
const substitutions = new WeakMap<Standing, Map<number, Promise<Type>>>();

/**
 * `t` with each type parameter that it is, or is a union or a narrowing of, as what that stands for. The types inside an array, an
 * object or a tuple are for whoever reads those to ask about. `t` itself where TypeScript has made no type of what it comes to.
 */
export const stoodFor = (checker: Facts, t: Type, standing: Standing): Promise<Type> => {
  if (!standing.size) return Promise.resolve(t);
  const known = substitutions.get(standing) ?? new Map<number, Promise<Type>>();
  substitutions.set(standing, known);
  const read = known.get(t.id) ?? substituted(checker, t, standing);
  known.set(t.id, read);
  return read;
};

/** Whether `t` is written in place as an object, so its fields are part of it and not of a type with a name. */
const isObjectInPlace = async (t: Type): Promise<boolean> => (((await t.getSymbol())?.flags ?? 0) & (SymbolFlags.TypeLiteral | SymbolFlags.ObjectLiteral)) !== 0;

const isReference = (t: ObjectType): t is TypeReference => (t.objectFlags & ObjectFlags.Reference) !== 0;

/** The types `t` is written with. */
const partsOf = async (checker: Facts, t: Type): Promise<readonly Type[]> => {
  if (t.isUnionType() || t.isIntersectionType()) return t.getTypes();
  if (t.isIndexedAccessType()) return [await t.getObjectType(), await t.getIndexType()];
  if (!t.isObjectType()) return [];
  if (isReference(t)) return checker.getTypeArguments(t);
  // What an alias is given is all it names: `Readonly<T>` has no property to find `T` in.
  const given = await t.getAliasTypeArguments();
  if (given.length || !(await isObjectInPlace(t))) return given;
  const [properties, indexes] = await Promise.all([checker.getPropertiesOfType(t), checker.getIndexInfosOfType(t)]);
  return [...(await Promise.all(properties.map(checker.getTypeOfSymbol))), ...indexes.map(({ valueType }) => valueType)];
};

/** {@link namesParameter}, of what isn't in a type that is looked through already. */
const mentionsParameter = async (checker: Facts, t: Type, seen: Set<number>): Promise<boolean> => {
  if (has(t, TypeFlags.TypeParameter)) return true;
  if (seen.has(t.id)) return false;
  seen.add(t.id);
  for (const part of await partsOf(checker, t)) if (await mentionsParameter(checker, part, seen)) return true;
  return false;
};

/** What {@link namesParameter} gave for each type. */
const open = new WeakMap<Type, Promise<boolean>>();

/** Whether `t` names a type parameter at any depth. */
export const namesParameter = (checker: Facts, t: Type): Promise<boolean> => {
  const read = open.get(t) ?? mentionsParameter(checker, t, new Set());
  open.set(t, read);
  return read;
};
