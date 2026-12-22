/**
 * Reads the app's TS types with TypeScript 7's native compiler API
 * (`typescript/async`, which talks to the native tsc and works under Node and
 * Bun) into bend-bridge's type description. Every problem is collected with a
 * fix, rather than stopping at the first.
 *
 * @module
 */
import { ElementFlags, isErrorType, ObjectFlags, SignatureKind, SymbolFlags, TypeFlags } from "typescript/async";
import type { Symbol, TupleTypeReference, Type, UnionOrIntersectionType } from "typescript/async";
import type { Expression, Identifier, Node, TypeReferenceNode } from "typescript/ast";
import { isEnumDeclaration, isExportDeclaration, isExportSpecifier, isIdentifier, isImportDeclaration, isImportSpecifier, isImportTypeNode, isInterfaceDeclaration, isLiteralTypeNode, isShorthandPropertyAssignment, isSourceFile, isStringLiteral, isTypeAliasDeclaration, isTypeReferenceNode } from "typescript/ast/is";
import { tsTypeOf } from "./emit.ts";
import { APP, argumentExpr, inPlaceExpr, inPlaceText, RT } from "./names.ts";
import { textIn } from "./read/syntax.ts";
import { namesParameter, NONE_STANDING, type Standing, stoodFor } from "./type-parameters.ts";
import type { SourceFile, TsProject } from "./ts-project.ts";
import { BEND_KEYWORDS, BRIDGE_BEND_NAMES, OUTCOME, pascal, tagName, type Decl, type Field, type K, type MapStyle, type NumKind, type Outcomes, type PlainType, type Problem, type TypeSet } from "@bend-bridge/core";

type StrLit = Type & { value: string };
const has = (t: Type, f: number) => (t.flags & f) !== 0;
const isNullish = (t: Type) => has(t, TypeFlags.Null | TypeFlags.Undefined | TypeFlags.Void);
/** A union or intersection, by its flags (the only types with parts). */
const hasParts = (t: Type): t is UnionOrIntersectionType => has(t, TypeFlags.Union) || has(t, TypeFlags.Intersection);
const membersOf = async (t: Type): Promise<readonly Type[]> => (has(t, TypeFlags.Union) && hasParts(t) ? await t.getTypes() : [t]);

/** The number types, in the order messages list them. */
const NUMBERS: readonly NumKind[] = ["Nat", "Int", "U32", "F32"];

/** The plain values a union can hold bare, by what `typeof` answers for each, in the order they are declared. */
const PLAIN: readonly PlainType[] = ["string", "number", "boolean"];

/** A plain value that is one case of a union: what `typeof` answers for it, and its type. */
type Plain = Pick<Extract<Decl, { kind: "either" }>["cases"][number], "is" | "type">;

/** Why a type is refused, and how to write it instead. */
type Advice = readonly [problem: string, fix: string];

const PLAIN_NUMBER: Advice = [
  "plain `number` doesn't say which Bend number it is",
  "import { Nat, Int, U32, F32 } from \"@bend-bridge/ts\" and use one here (Nat: whole number 0 or more, like cents or a count; Int: whole number that can be negative, like a balance); your code keeps using ordinary numbers",
];

const TAG_IT = 'use a tagged union of objects, e.g. { type: "amount"; value: Nat } | { type: "label"; value: string }';

/** The literal a tag field of type `t` holds, a string or a boolean; undefined for any other type. */
export const tagOfType = (t: Type): string | boolean | undefined => (t.isStringLiteralType() || t.isBooleanLiteralType() ? t.value : undefined);

/** A declaration that gives a type its name: an alias, an interface or an enum. */
const NAMES_A_TYPE = SymbolFlags.TypeAlias | SymbolFlags.Interface | SymbolFlags.Enum;

/** The part of a signature or law a type is written at, which names a type written in place there: `badge` and `status` give `BadgeStatus`. */
export type Site = { readonly owner: string; readonly part: string };

/** Reads the types that signatures, laws and locals mention. */
export type KindReader = {
  /** Find every named type these functions and laws reach, so a type written in place with the structure of one uses it, whichever is read first. Ask before the first `read`. */
  readonly expect: (exports: readonly Exported[]) => Promise<void>;
  /**
   * Read a type and every type it reaches into the IR; or why it can't cross. `mentionedBy` names what mentions it, as a message
   * says it (`tier's signature`). Without a `site`, a type written in place needs a declared type of its structure. `standing` says what the type
   * parameters in `t` stand for. No problems and no `k`: the reason was already given.
   */
  readonly read: (t: Type, where: string, mentionedBy: string, site: Site | undefined, standing: Standing) => Promise<{ readonly k: K } | { readonly problems: readonly Problem[] }>;
  /** The type of what a function that can throw gives, declared the first time each is asked for. */
  readonly outcomes: Outcomes;
};

/** The app's types as they are read: the types file's first, then each one `kOf` is asked about. */
export type TypeReading = {
  readonly kOf: KindReader;
  /** The declarations read so far, by name. It grows as `kOf` reaches more types. */
  readonly decls: ReadonlyMap<string, Decl>;
  /** Every type read. Ask once the last `kOf` is done. */
  readonly finish: () => TypeSet;
  /**
   * The app files that decide what the types file's types and these exports mean: each file that declares or
   * re-exports a name they use, at any depth. A `type Cents = Nat` counts, though no trace of it is left in the types read.
   */
  readonly filesBehind: (exports: readonly Exported[]) => Promise<readonly string[]>;
};

/** One level of a type's structure: what it is, with the types inside it in an order that doesn't depend on how it was written. */
type Shape = { readonly head: string; readonly parts: readonly Type[] };

/** Something a file exports, by the name it exports it under. */
export type Exported = { readonly file: string; readonly name: string };

/** A module an import or export names, and the name it takes from it; no name when it takes the whole module. */
type ModuleUse = { readonly module: Expression; readonly name: string | undefined };

/** The names written in `node`, the types it gives type arguments, and the modules its `import("...")` types name. */
const mentionsIn = (node: Node): { readonly names: readonly Identifier[]; readonly applied: readonly TypeReferenceNode[]; readonly modules: readonly ModuleUse[] } => {
  const names: Identifier[] = [];
  const applied: TypeReferenceNode[] = [];
  const modules: ModuleUse[] = [];
  const visit = (n: Node): void => {
    if (isIdentifier(n)) names.push(n);
    if (isTypeReferenceNode(n) && n.typeArguments?.length) applied.push(n);
    if (isImportTypeNode(n) && isLiteralTypeNode(n.argument) && isStringLiteral(n.argument.literal)) modules.push({ module: n.argument.literal, name: undefined });
    n.forEachChild(visit);
  };
  visit(node);
  return { names, applied, modules };
};

/** The module the import or export that declares an alias takes it from; undefined when it names none. */
const moduleUsedBy = (declared: Node): ModuleUse | undefined => {
  const name = isImportSpecifier(declared) || isExportSpecifier(declared) ? (declared.propertyName ?? declared.name).text : undefined;
  for (let n: Node | undefined = declared; n; n = n.parent)
    if (isImportDeclaration(n) || isExportDeclaration(n)) return n.moduleSpecifier && { module: n.moduleSpecifier, name };
  return undefined;
};

/**
 * Read the app's types in the open `project`: every exported type alias and interface of `typesFile`,
 * when there is one, and from then on whatever `kOf` is asked about, wherever the app declares it.
 * A generic type is read only at its uses, one declaration for each list of type arguments.
 */
export async function readTypes(project: TsProject, typesFile: string | undefined, baseNames: Set<string>): Promise<TypeReading> {
  const o = project.program.getCompilerOptions();
  // TS 7 turns strict on by default; only an explicit false erases null and undefined from the types.
  if ((o.strictNullChecks ?? o.strict) === false)
    return {
      kOf: { expect: () => Promise.resolve(), read: () => Promise.resolve({ problems: [] }), outcomes: { of: (k) => k, has: () => false } },
      decls: new Map(),
      finish: () => ({ decls: [], renames: [], maps: [], inline: [], aliases: [], problems: [{ where: "tsconfig", problem: "strictNullChecks is off, so TypeScript erases null and undefined from your types and bend-ts can't tell which fields may be absent", fix: 'set "strict": true (or "strictNullChecks": true) in the tsconfig that contains your types' }] }),
      filesBehind: () => Promise.resolve([]),
    };
  return await walk(project, typesFile, baseNames);
}

/** How generated code refers to a type (a `Decl`'s `tsExpr` and `declaredIn`). */
type HostExpr = Pick<Decl, "tsExpr" | "declaredIn">;

/** A generic alias or interface of the app, with the types one use of it gives its type parameters. */
type Instance = { readonly generic: Symbol; readonly own: Exported; readonly args: readonly Type[] };

/** A type the types file exports that is one use of a generic type, as in `export type Count = Result<Nat>`. */
type ExportedUse = { readonly name: string; readonly type: Type; readonly use: Instance };

/** What a generic type is called by when it is used with `k`: `Nat` in `ResultNat`. */
const argumentName = (k: K): string => {
  switch (k.k) {
    case "bool": return "Boolean";
    case "string": return "String";
    case "num": return k.bend;
    case "date": return "Date";
    case "array": return `${argumentName(k.item)}Array`;
    case "maybe": return `Maybe${argumentName(k.inner)}`;
    case "map": return `${argumentName(k.value)}Map`;
    case "ref": return k.name;
  }
};

/** How many instances of one generic type can be inside each other before its use of itself is taken to have no end, as in `type Nest<T> = { of: Nest<T[]> | null }`. */
const DEEPEST = 16;

/** `expr` with its type expression rewritten; undefined stays undefined. `write` keeps the expression's first name first. */
const within = (expr: HostExpr | undefined, write: (tsExpr: string) => string): HostExpr | undefined => expr && { ...expr, tsExpr: write(expr.tsExpr) };

/** The type a refused one is given, so the walk continues and reports everything. */
const REFUSED: K = { k: "string" };

async function walk({ checker, program, isLib, appFiles }: TsProject, typesFile: string | undefined, baseNames: Set<string>): Promise<TypeReading> {
  let problems: Problem[] = [];
  /** What mentions the types being read; undefined while the types file is. */
  let mentionedBy: string | undefined;
  /** Where the type being read is written, when that can name one written in place. */
  let site: Site | undefined;
  /** What the type parameters in the type being read stand for. */
  let standing: Standing = NONE_STANDING;
  /** `t` as it is for this read, which every type inside the one being read goes through too. */
  const stood = (t: Type): Promise<Type> => stoodFor(checker, t, standing);
  const renames: string[] = [];
  const decls = new Map<string, Decl>();
  const add = (d: Decl) => decls.set(d.name, d);
  const maps: { helper: string; value: K; styles: MapStyle[] }[] = [];
  const inline: K[] = [];
  const aliases: { name: string; of: string }[] = [];
  // One Bend builder per map value type, with every host shape it is used with.
  const mapHelper = (value: K, style: MapStyle): string => {
    const key = JSON.stringify(value);
    let found = maps.find((m) => JSON.stringify(m.value) === key);
    if (!found) maps.push((found = { helper: `bendts.map_from${maps.length}`, value, styles: [] }));
    if (!found.styles.includes(style)) found.styles.push(style);
    return found.helper;
  };
  const named = new Map<number, string>(); // TS type id -> decl name
  /** The declaration of each instance of a generic type, by the generic type and its arguments; and the generic types whose instances are being read. */
  const instances = new Map<string, string>();
  const reading: number[] = [];
  /** The declarations (by name) that were part of a problem `kOf` already gave, and whether the type it is reading now uses one. */
  const refused = new Set<string>();
  let mentionsRefused = false;
  const exportNames = new Map<number, string>(); // TS type id -> the name the types file exports it by
  /** The types file's exports that are each one use of a generic type, by type id, in the order it exports them. */
  const exportedUses = new Map<number, ExportedUse>();
  /** The named types that are read, or will be, by id; and the names they keep, which no type written in place takes. */
  const expected = new Map<number, Type>();
  const expectedNames = new Set<string>();
  /** The first type of each structure that has a declaration and no name of its own. */
  const unnamed: Type[] = [];
  const usedTypeNames = new Set<string>();
  const usedCtors = new Set<string>();
  const usedDeclNames = new Set<string>();

  const bendTypeName = (name: string): string => {
    const taken = (n: string) => baseNames.has(n) || BEND_KEYWORDS.has(n) || BRIDGE_BEND_NAMES.includes(n) || usedTypeNames.has(n);
    let n = name;
    if (taken(n)) {
      const base = `${name}Data`;
      n = base;
      for (let i = 2; taken(n); i++) n = `${base}${i}`;
      renames.push(`type ${name} is named ${n} in Bend (${baseNames.has(name) ? `${name} is taken by Bend's Base library` : `${name} is taken`})`);
    }
    usedTypeNames.add(n);
    return n;
  };
  const ctorName = (typeName: string, raw: string, ownName = false): string => {
    let n = ownName ? raw : pascal(raw);
    const taken = (candidate: string) => usedCtors.has(candidate) || BEND_KEYWORDS.has(candidate) || BRIDGE_BEND_NAMES.includes(candidate) || (baseNames.has(candidate) && !ownName);
    if (taken(n)) {
      const first = n;
      const base = `${typeName}${pascal(raw)}`;
      n = base;
      for (let i = 2; taken(n); i++) n = `${base}${i}`;
      renames.push(`${typeName} "${raw}" is constructor ${n} in Bend (${first} is taken)`);
    }
    usedCtors.add(n);
    return n;
  };
  const fieldName = (raw: string, used: Set<string>): string => {
    let n = /^[a-z_][A-Za-z0-9_]*$/.test(raw) && !BEND_KEYWORDS.has(raw) ? raw : `f_${raw.replace(/[^A-Za-z0-9_]/g, "_")}`;
    while (used.has(n)) n = `${n}_`;
    used.add(n);
    return n;
  };
  const uniqueDeclName = (hint: string, kept: ReadonlySet<string> = new Set()): string => {
    let n = hint;
    for (let i = 2; usedDeclNames.has(n) || kept.has(n); i++) n = `${hint}${i}`;
    usedDeclNames.add(n);
    return n;
  };
  const problem = (where: string, p: string, fix: string): K => {
    problems.push({ where, problem: p, fix });
    return REFUSED;
  };

  const mapOf = (value: K, style: MapStyle): K => ({ k: "map", value, style, helper: mapHelper(value, style) });

  const isBoolean = async (t: Type) =>
    has(t, TypeFlags.Boolean) ||
    (has(t, TypeFlags.Union) && (await membersOf(t)).length === 2 && (await membersOf(t)).every((x) => has(x, TypeFlags.BooleanLiteral)));

  const numberKind = async (t: Type): Promise<NumKind | undefined> => {
    if (!has(t, TypeFlags.Intersection) || !hasParts(t)) return undefined;
    const parts = await t.getTypes();
    if (!parts.some((p) => has(p, TypeFlags.Number))) return undefined;
    const marker = await checker.getPropertyOfType(t, "__bend");
    if (!marker) return undefined;
    for (const m of await membersOf(await checker.getTypeOfSymbol(marker)))
      if (has(m, TypeFlags.StringLiteral) && (NUMBERS as readonly string[]).includes((m as StrLit).value)) return (m as StrLit).value as NumKind;
    return undefined;
  };

  /** The plain values that the union `t` is one of, or why `typeof` can't tell its parts apart; undefined for a union of objects or of string literals, and for any other type. */
  const plainsIn = async (t: Type): Promise<{ readonly plains: readonly Plain[] } | { readonly why: Advice } | undefined> => {
    const members = await membersOf(t);
    if (members.length < 2 || members.some(isNullish) || (await isBoolean(t))) return undefined;
    if ([TypeFlags.Object, TypeFlags.StringLiteral].some((f) => members.every((m) => has(m, f)))) return undefined;
    const union = `union ${await checker.typeToString(t)}`;
    if (members.some((m) => has(m, TypeFlags.Object))) return { why: [`${union} mixes objects and primitives (or several primitive types)`, TAG_IT] };
    const isWhole = members.filter((m) => has(m, TypeFlags.BooleanLiteral)).length === 2;
    const numbers = new Set<NumKind>();
    const plains = new Map<PlainType, Plain>();
    for (const m of members) {
      const bend = await numberKind(m);
      const type: K | undefined = bend ? { k: "num", bend } : has(m, TypeFlags.String) ? { k: "string" } : isWhole && has(m, TypeFlags.BooleanLiteral) ? { k: "bool" } : undefined;
      if (!type && has(m, TypeFlags.Number | TypeFlags.NumberLiteral)) return { why: PLAIN_NUMBER };
      if (!type) return { why: [`${union} has ${await checker.typeToString(m)} among its parts, and only string, boolean and one number type can be told apart by typeof`, `use the whole type in its place, or ${TAG_IT}`] };
      if (bend) numbers.add(bend);
      const is = bend ? "number" : type.k === "string" ? "string" : "boolean";
      plains.set(is, { is, type });
    }
    const [one, other] = NUMBERS.filter((bend) => numbers.has(bend));
    if (other) return { why: [`${union} has two number types, and typeof cannot tell ${one} from ${other}`, `keep one of them, or ${TAG_IT}`] };
    return { plains: PLAIN.flatMap((is) => plains.get(is) ?? []) };
  };

  /** A symbol's name when TypeScript's own lib declares it (the built-in Date, Map, ...), else undefined: an app's own `Date` is not the built-in. */
  const builtin = async (sym: Symbol | undefined): Promise<string | undefined> => {
    for (const declaration of sym?.declarations ?? []) {
      const node = await declaration.resolve();
      if (node && (await isLib(node.getSourceFile()))) return sym?.name;
    }
    return undefined;
  };

  /** What an export stands for, and the type it names when it names one. */
  const exportedBy = async (s: Symbol): Promise<{ readonly target: Symbol; readonly type: Type | undefined }> => {
    const target = s.flags & SymbolFlags.Alias ? await checker.getAliasedSymbol(s) : s;
    return { target, type: target.flags & NAMES_A_TYPE ? await checker.getDeclaredTypeOfSymbol(target) : undefined };
  };
  /** Whether `symbol` declares type parameters, so it is a type only where a use gives them arguments. */
  const isGeneric = async (symbol: Symbol): Promise<boolean> => {
    const declared = await Promise.all(symbol.declarations.map((d) => d.resolve()));
    return declared.some((d) => d !== undefined && (isTypeAliasDeclaration(d) || isInterfaceDeclaration(d)) && d.typeParameters !== undefined);
  };
  const reserved = (name: string): K => problem(name, "names starting with $ are reserved for the code bend-ts generates", "rename the type");
  const unnamedDefault = (where: string): K => problem(where, "a default export has no name for its Bend type", "export it by name, e.g. `export interface Receipt`");

  // Register the types file's exported names first, so a field that reaches an exported type early still uses its name.
  const pending: { name: string; type: Type }[] = [];
  /** Each type the types file exports, as that file exports it. */
  const typeExports: Symbol[] = [];
  const registerExports = async (file: string): Promise<void> => {
    const moduleSym = await checker.getSymbolOfSourceFile(file);
    if (!moduleSym) throw new Error(`bend-ts: ${file} is not a module (add an export)`);
    for (const s of await checker.getExportsOfModule(moduleSym)) {
      if (s.name === "default") { unnamedDefault("default"); continue; }
      const { target, type: t } = await exportedBy(s);
      if (target.flags & SymbolFlags.Class) { problem(s.name, `class ${s.name} instances can't cross yet`, "use a plain object type with the same fields"); continue; }
      if (!t) continue;
      typeExports.push(s);
      if (await isGeneric(target)) continue;
      const kind = await numberKind(t);
      if (kind) { inline.push({ k: "num", bend: kind }); continue; }
      if (s.name.startsWith("$")) { reserved(s.name); continue; }
      const existing = exportNames.get(t.id);
      if (existing) { aliases.push({ name: s.name, of: existing }); continue; }
      exportNames.set(t.id, s.name);
      usedDeclNames.add(s.name);
      const use = (await useOf(t)) ?? (await writtenUse(target));
      if (use) exportedUses.set(t.id, { name: s.name, type: t, use });
      // A second export of one use is that use's type again, not another type of its structure.
      if (!use || (await exportedUseOf(t))?.type.id === t.id) expected.set(t.id, t);
      pending.push({ name: s.name, type: t });
    }
  };

  /** The name each type exported from `file` can be imported by, by type id: its own name where it has that one. */
  const importNames = new Map<string, ReadonlyMap<number, string>>();
  const importNamesOf = async (file: string): Promise<ReadonlyMap<number, string>> => {
    const known = importNames.get(file);
    if (known) return known;
    const names = new Map<number, string>();
    const moduleSym = await checker.getSymbolOfSourceFile(file);
    for (const s of moduleSym ? await checker.getExportsOfModule(moduleSym) : []) {
      if (s.name === "default") continue;
      const { target, type } = await exportedBy(s);
      if (type && (!names.has(type.id) || s.name === target.name)) names.set(type.id, s.name);
    }
    importNames.set(file, names);
    return names;
  };

  /** The enum `t` is, or is a member of; undefined for any other type. */
  const enumOf = async (t: Type): Promise<Symbol | undefined> => {
    if (!has(t, TypeFlags.EnumLike)) return undefined;
    const symbol = await t.getSymbol();
    return symbol && symbol.flags & SymbolFlags.EnumMember ? await symbol.getParent() : symbol;
  };
  /** Whether each member of an enum is set to a string literal, and the enum is there at run time. */
  const isOfStrings = async (symbol: Symbol): Promise<boolean> => {
    if (symbol.flags & SymbolFlags.ConstEnum) return false;
    const declared = await Promise.all(symbol.declarations.map((d) => d.resolve()));
    return declared.every((d) => !d || !isEnumDeclaration(d) || d.members.every((m) => m.initializer !== undefined && textIn(m.initializer) !== undefined));
  };
  /** Whether `types` are, or have among their members, an enum that isn't translated. */
  const useRefusedEnum = async (types: readonly Type[]): Promise<boolean> => {
    for (const t of types)
      for (const m of await membersOf(t)) {
        const symbol = await enumOf(m);
        if (symbol && !(await isOfStrings(symbol))) return true;
      }
    return false;
  };
  const refusedEnum = (where: string): K => problem(where, "only enums whose members are string literals are translated", "give each member a string value, or use a union of string literals");

  const appFileNames = new Set<string>(appFiles.map((f) => f.fileName));
  /** The name `symbol` is declared by and the app file it is in; undefined for one from outside the app. */
  const inApp = async (symbol: Symbol): Promise<Exported | undefined> => {
    const file = (await symbol.declarations[0]?.resolve())?.getSourceFile().fileName;
    return file !== undefined && appFileNames.has(file) ? { name: symbol.name, file } : undefined;
  };
  /** The app's generic alias or interface that `t` is a use of, also under another name (`type Count = Box<Nat>`); undefined for any other type. */
  const useOf = async (t: Type): Promise<Instance | undefined> => {
    const given = await t.getAliasTypeArguments();
    const args = given.length || !t.isTypeReference() ? given : await checker.getTypeArguments(t);
    const generic = args.length ? await (given.length ? t.getAliasSymbol() : t.getSymbol()) : undefined;
    const own = generic && generic.flags & NAMES_A_TYPE ? await inApp(generic) : undefined;
    return generic && own && { generic, own, args };
  };
  /** The use of one of the app's generic types that the alias `symbol` is written as. TypeScript gives the type of `type Count = Result<Nat>` the name `Count` alone, so the type doesn't say. */
  const writtenUse = async (symbol: Symbol): Promise<Instance | undefined> => {
    for (const declaration of symbol.declarations) {
      const node = await declaration.resolve();
      if (!node || !isTypeAliasDeclaration(node) || !isTypeReferenceNode(node.type)) continue;
      const { typeName, typeArguments } = node.type;
      const mentioned = await checker.getSymbolAtLocation(typeName);
      const generic = mentioned && mentioned.flags & SymbolFlags.Alias ? await checker.getAliasedSymbol(mentioned) : mentioned;
      const own = generic && (await isGeneric(generic)) ? await inApp(generic) : undefined;
      if (!generic || !own) continue;
      const args: Type[] = [];
      for (const argument of typeArguments ?? []) args.push(await checker.getTypeFromTypeNode(argument));
      return { generic, own, args };
    }
    return undefined;
  };
  /** Whether `t` names a type parameter. What an alias names is all in its arguments. */
  const isOpen = async (t: Type): Promise<boolean> => {
    if (!(await t.getAliasSymbol())) return namesParameter(checker, t);
    for (const argument of await t.getAliasTypeArguments()) if (await isOpen(argument)) return true;
    return false;
  };
  /** Whether `t` is the same type in every read: it names no type parameter that stands for something in this one. */
  const isSettled = async (t: Type): Promise<boolean> => !standing.size || !(await isOpen(t));
  /** The use of a generic type that `t` is, where each of its arguments is a type this read knows; undefined for one with a type parameter that stands for nothing. */
  const instanceOf = async (t: Type): Promise<Instance | undefined> => {
    const use = await useOf(t);
    if (!standing.size) for (const argument of use?.args ?? []) if (await isOpen(argument)) return undefined;
    return use;
  };

  /** The alias, interface or enum that names `t`, and the app file it is in; undefined for a type written in place, a generic one or its instance, or one from outside the app. */
  const declarationOf = async (t: Type): Promise<Exported | undefined> => {
    if (await useOf(t)) return undefined;
    const own = (await t.getAliasSymbol()) ?? (await t.getSymbol());
    // The type of an enum with one member is that member's.
    const parent = own && own.flags & SymbolFlags.EnumMember ? await own.getParent() : undefined;
    const symbol = parent && (await checker.getDeclaredTypeOfSymbol(parent)).id === t.id ? parent : own;
    return symbol && symbol.flags & NAMES_A_TYPE ? inApp(symbol) : undefined;
  };

  /** Whether the developer keeps `file` in the app: not TypeScript's own, nor an installed package's. */
  const ownedByApp = async (file: SourceFile): Promise<boolean> =>
    appFileNames.has(file.fileName) || !(/[\\/]node_modules[\\/]/.test(file.fileName) || (await isLib(file)) || (await program.isSourceFileFromExternalLibrary(file)));

  /** Everything `follow` has reached: the symbols and `export *` files, so none is followed twice; the app files they are in; the app's named types; and the types given type arguments. */
  const seen = new Set<number>();
  const passed = new Set<string>();
  const files = new Set<string>();
  const typesReached: Symbol[] = [];
  const appliedReached: TypeReferenceNode[] = [];
  /** Follow every name that these exports and symbols use, at any depth. */
  const follow = async (exports: readonly Exported[], symbols: readonly Symbol[]): Promise<void> => {
    const queue: Symbol[] = [...symbols];
    for (const { file, name } of exports) {
      const module = await checker.getSymbolOfSourceFile(file);
      const symbol = module && (await checker.getMemberInModuleExports(module, name));
      if (symbol) queue.push(symbol);
    }
    // TypeScript resolves a name straight through `export *`, so the files it passes are followed here.
    const passThrough = async ({ module, name }: ModuleUse): Promise<void> => {
      const symbol = await checker.getSymbolAtLocation(module);
      if (!symbol || (name !== undefined && !(await checker.getMemberInModuleExports(symbol, name)))) return;
      const key = `${symbol.id} ${name ?? "*"}`;
      if (passed.has(key)) return;
      passed.add(key);
      for (const declaration of symbol.declarations) {
        const file = await declaration.resolve();
        if (!file || !isSourceFile(file) || !(await ownedByApp(file))) continue;
        files.add(file.fileName);
        for (const st of file.statements) if (isExportDeclaration(st) && !st.exportClause && st.moduleSpecifier) await passThrough({ module: st.moduleSpecifier, name });
      }
    };
    for (let symbol = queue.pop(); symbol; symbol = queue.pop()) {
      if (seen.has(symbol.id)) continue;
      seen.add(symbol.id);
      if (symbol.flags & NAMES_A_TYPE) typesReached.push(symbol);
      const isAlias = (symbol.flags & SymbolFlags.Alias) !== 0;
      const target = isAlias ? await checker.getImmediateAliasedSymbol(symbol) : undefined;
      if (target) queue.push(target);
      for (const declaration of symbol.declarations) {
        const declared = await declaration.resolve();
        if (!declared || !(await ownedByApp(declared.getSourceFile()))) continue;
        files.add(declared.getSourceFile().fileName);
        // A module's own declaration is its whole file; the names taken from it are followed one by one.
        if (isSourceFile(declared)) continue;
        const source = isAlias ? moduleUsedBy(declared) : undefined;
        const { names, applied, modules } = mentionsIn(declared);
        appliedReached.push(...applied);
        for (const used of source ? [source, ...modules] : modules) await passThrough(used);
        // In `{ amount }` the name is the property's own; what it reads is a symbol of its own.
        const read = names.flatMap(({ parent }) => (isShorthandPropertyAssignment(parent) ? [checker.getShorthandAssignmentValueSymbol(parent)] : []));
        for (const s of [...(await checker.getSymbolAtLocation(names)), ...(await Promise.all(read))]) if (s) queue.push(s);
      }
    }
  };
  const filesBehind: TypeReading["filesBehind"] = async (exports) => {
    await follow(exports, typeExports);
    return [...files];
  };

  const expect: KindReader["expect"] = async (exports) => {
    await follow(exports, []);
    for (const symbol of typesReached) {
      const t = await checker.getDeclaredTypeOfSymbol(symbol);
      const own = exportedUses.has(t.id) ? undefined : await declarationOf(t);
      if (!own || own.name === "default" || own.name.startsWith("$") || !(await importNamesOf(own.file)).has(t.id)) continue;
      expected.set(t.id, t);
      expectedNames.add(own.name);
    }
    for (const node of appliedReached) {
      const t = await checker.getTypeFromTypeNode(node);
      const instance = await instanceOf(t);
      // One the types file exports is expected already, as that export.
      if (instance && !(await exportedUseOf(t)) && (await importNamesOf(instance.own.file)).has((await checker.getDeclaredTypeOfSymbol(instance.generic)).id)) expected.set(t.id, t);
    }
  };

  /** The strings a union of string literals, or one literal, allows; undefined for any other type, an `enum` included (its members equal no plain string). */
  const literalsOf = (members: readonly Type[]): readonly string[] | undefined =>
    members.every((m) => has(m, TypeFlags.StringLiteral) && !has(m, TypeFlags.EnumLiteral)) ? members.map((m) => (m as StrLit).value) : undefined;

  /** The field that tells a union's objects apart, a distinct literal in each, and its value and type in each; undefined when there is none. A field of strings comes before one of booleans. */
  const tagOf = async (members: readonly Type[]): Promise<{ readonly key: string; readonly tags: readonly (string | boolean)[]; readonly types: readonly Type[] } | undefined> => {
    const first = (await checker.getPropertiesOfType(members[0]!)).map((p) => p.name);
    const common: string[] = [];
    for (const n of first) if ((await Promise.all(members.map((m) => checker.getPropertyOfType(m, n)))).every(Boolean)) common.push(n);
    const fields: { readonly key: string; readonly types: readonly Type[] }[] = [];
    for (const key of [...["type", "kind", "status", "tag", "$type"].filter((k) => common.includes(k)), ...common]) {
      const types: Type[] = [];
      for (const m of members) types.push(await checker.getTypeOfSymbol((await checker.getPropertyOfType(m, key))!));
      fields.push({ key, types });
    }
    for (const kind of ["string", "boolean"])
      for (const { key, types } of fields) {
        const tags = types.flatMap((t) => { const tag = tagOfType(t); return tag !== undefined && typeof tag === kind ? [tag] : []; });
        if (new Set(tags).size === members.length) return { key, tags, types };
      }
    return undefined;
  };

  /** The shape of each type by its id, apart for each use of a generic function: a type that names a type parameter differs between them. */
  const shapesFor = new WeakMap<Standing, Map<number, Shape>>();
  const shapeOf = async (written: Type): Promise<Shape> => {
    const shapes = shapesFor.get(standing) ?? new Map<number, Shape>();
    shapesFor.set(standing, shapes);
    const t = await stood(written);
    const known = shapes.get(t.id);
    if (known) return known;
    const shape = await readShape(t);
    shapes.set(t.id, shape);
    return shape;
  };
  const readShape = async (t: Type): Promise<Shape> => {
    // Equal only to itself: nothing below reads its structure.
    const opaque: Shape = { head: `#${t.id}`, parts: [] };
    const members = await membersOf(t);
    if (members.some(isNullish)) {
      const rest = await checker.getNonNullableType(t);
      const absent = [TypeFlags.Null, TypeFlags.Undefined | TypeFlags.Void].map((f) => members.some((m) => has(m, f)));
      return rest.id === t.id || has(rest, TypeFlags.Never) ? opaque : { head: `maybe ${absent.join()}`, parts: [rest] };
    }
    if (await isBoolean(t)) return { head: "boolean", parts: [] };
    if (t.isBooleanLiteralType()) return { head: String(t.value), parts: [] };
    const kind = await numberKind(t);
    if (kind) return { head: kind, parts: [] };
    if (has(t, TypeFlags.String)) return { head: "string", parts: [] };
    const literals = literalsOf(members);
    if (literals) return { head: JSON.stringify([...literals].sort()), parts: [] };
    const several = await plainsIn(t);
    if (several && "plains" in several) return { head: `either ${JSON.stringify(several.plains.map((c) => c.type))}`, parts: [] };
    if (!members.every((m) => has(m, TypeFlags.Object))) return opaque;
    if (members.length > 1) {
      const cases = await Promise.all(members.map(async (m) => ({ m, head: (await shapeOf(m)).head })));
      cases.sort((a, b) => (a.head < b.head ? -1 : 1));
      return { head: `union ${JSON.stringify(cases.map((c) => c.head))}`, parts: cases.map((c) => c.m) };
    }
    if (await checker.isTupleType(t)) {
      const target = await (t as TupleTypeReference).getTarget();
      return { head: `tuple ${target.readonly} ${target.elementFlags.join()}`, parts: await checker.getTypeArguments(t as never) };
    }
    const sym = await t.getSymbol();
    const lib = await builtin(sym);
    if (lib) return { head: lib, parts: (t as Type & { objectFlags: number }).objectFlags & ObjectFlags.Reference ? await checker.getTypeArguments(t as never) : [] };
    if ((sym && sym.flags & SymbolFlags.Class) || (await checker.getSignaturesOfType(t, SignatureKind.Call)).length) return opaque;
    const props = [...(await checker.getPropertiesOfType(t))].sort((a, b) => (a.name < b.name ? -1 : 1));
    const [index, ...others] = await checker.getIndexInfosOfType(t);
    if (index) return others.length || props.length || !has(index.keyType, TypeFlags.String) ? opaque : { head: "record", parts: [index.valueType] };
    const parts = await Promise.all(props.map(async (p) => stood(await checker.getTypeOfSymbol(p))));
    // A literal field's value is in the head, so a union's cases sort by their tags.
    const fields = await Promise.all(parts.map(async (part, i) => [props[i]!.name, (props[i]!.flags & SymbolFlags.Optional) !== 0, (part.isBooleanLiteralType() || literalsOf(await membersOf(part))) && (await shapeOf(part)).head]));
    return { head: `object ${JSON.stringify(fields)}`, parts };
  };
  /** The shape of a type by its name: the generic type it is a use of, with its arguments, or its own declaration. Undefined for one with no name. */
  const namedShape = async (t: Type): Promise<Shape | undefined> => {
    const use = exportedUses.get(t.id)?.use ?? (await useOf(t));
    if (use) return { head: `use #${use.generic.id}`, parts: use.args };
    return (await declarationOf(t)) && { head: `#${t.id}`, parts: [] };
  };
  /**
   * Whether two types have one structure; with `by` "name", two that both have a name must have the same one.
   * `assumed` holds the pairs being compared, so a type that contains itself ends.
   */
  const sameStructure = async (one: Type, other: Type, by: "structure" | "name" = "structure", assumed = new Set<string>()): Promise<boolean> => {
    const [a, b] = [await stood(one), await stood(other)];
    const pair = `${a.id} ${b.id}`;
    if (a.id === b.id || assumed.has(pair)) return true;
    assumed.add(pair);
    const names = by === "name" ? [await namedShape(a), await namedShape(b)] : [];
    const [x, y] = names[0] && names[1] ? [names[0], names[1]] : [await shapeOf(a), await shapeOf(b)];
    if (x.head !== y.head || x.parts.length !== y.parts.length) return false;
    for (const [i, part] of x.parts.entries()) if (!(await sameStructure(part, y.parts[i]!, by, assumed))) return false;
    return true;
  };
  /** The types file's first export that is the same use of a generic type as `t`, itself a use of one. */
  const exportedUseOf = async (t: Type): Promise<ExportedUse | undefined> => {
    for (const exported of exportedUses.values()) if (await sameStructure(t, exported.type, "name")) return exported;
    return undefined;
  };
  /** The type whose declaration `t`, which has no name of its own, uses: the only named type of its structure, or the first unnamed one. */
  const twinOf = async (t: Type): Promise<Type | undefined> => {
    const twins: Type[] = [];
    for (const other of expected.values()) if (await sameStructure(t, other)) twins.push(other);
    if (twins.length === 1) return twins[0];
    for (const other of unnamed) if (await sameStructure(t, other)) return other;
    return undefined;
  };

  /** Whether `t` is written in place and its structure can be read: string literals, plain values that `typeof` tells apart, an object, a fixed-length tuple, or objects with a tag. */
  const readableInPlace = async (t: Type): Promise<boolean> => {
    if (await t.getAliasSymbol()) return false;
    const members = await membersOf(t);
    const several = await plainsIn(t);
    if (literalsOf(members) || (several && "plains" in several)) return true;
    if (!members.every((m) => has(m, TypeFlags.Object))) return false;
    if (members.length > 1) return (await tagOf(members)) !== undefined;
    if (await checker.isTupleType(t)) {
      const target = await (t as TupleTypeReference).getTarget();
      return !target.readonly && target.elementFlags.every((f) => f === ElementFlags.Required);
    }
    const symbol = await t.getSymbol();
    return symbol !== undefined && (symbol.flags & (SymbolFlags.TypeLiteral | SymbolFlags.ObjectLiteral)) !== 0;
  };

  /** What a new declaration is called: its name in the IR, the name its Bend type is made from, and how generated code refers to it. */
  type Naming = { readonly name: string; readonly bendFrom: string; readonly expr: HostExpr };

  /** How generated code imports `t`, which the app declares as `own`. */
  const importOf = async (t: Type, own: Exported, where: string): Promise<HostExpr | { readonly refused: K }> => {
    if (own.name === "default") return { refused: unnamedDefault(where) };
    if (own.name.startsWith("$")) return { refused: reserved(own.name) };
    const importName = (await importNamesOf(own.file)).get(t.id);
    if (importName === undefined) return { refused: problem(where, `type ${own.name} is used by ${mentionedBy} and isn't exported`, "export it, so the generated code can name it") };
    return { tsExpr: `${APP}.${importName}`, declaredIn: own.file };
  };
  /** A type the types file exports. */
  const namingExported = (name: string): Naming => ({ name, bendFrom: name, expr: { tsExpr: `${APP}.${name}` } });
  /** A type a function or law mentions, by the name the app declares it under. */
  const namingFrom = async (t: Type, own: Exported, where: string): Promise<Naming | { readonly refused: K }> => {
    const expr = await importOf(t, own, where);
    return "refused" in expr ? expr : { name: uniqueDeclName(own.name), bendFrom: own.name, expr };
  };
  /** An instance of a generic type, by that type's name and its arguments'. One that can't be imported is reached through the type it is written in (`through`). */
  const namingInstance = async ({ generic, own }: Instance, ks: readonly K[], through: HostExpr | undefined, where: string): Promise<Naming | { readonly refused: K }> => {
    if (own.name.startsWith("$")) return { refused: reserved(own.name) };
    const declared = await checker.getDeclaredTypeOfSymbol(generic);
    const inside = (await importNamesOf(own.file)).has(declared.id) ? undefined : through;
    const from = inside ?? (await importOf(declared, own, where));
    if ("refused" in from) return from;
    const expr = inside ?? { ...from, tsExpr: `${from.tsExpr}<${ks.map(argumentExpr).join(", ")}>` };
    const name = uniqueDeclName(own.name + ks.map(argumentName).join(""), expectedNames);
    return { name, bendFrom: name, expr };
  };
  /** A type with no name to import, by `hint`. Generated code reaches it through the type it is written in (`expr`), or writes it out. */
  const namingAt = async (t: Type, expr: HostExpr | undefined, where: string, hint: string): Promise<Naming | { readonly refused: K }> => {
    if (!expr && !(site && (await readableInPlace(t)) && !(await namesParameter(checker, t)))) return { refused: problem(where, `type ${await checker.typeToString(t)} has no name in your source, so the generated code can't refer to it`, "declare it as a type of its own, e.g. `export type Receipt = ...`, and use that name here") };
    const name = uniqueDeclName(hint, expectedNames);
    if (await isSettled(t)) unnamed.push(t);
    return { name, bendFrom: name, expr: expr ?? { tsExpr: inPlaceExpr(await checker.typeToString(t)) } };
  };

  /** The outcome of a function that returns each type, by that type. */
  const outcomeOf = new Map<string, K>();
  const outcomes: Outcomes = {
    has: (k) => k.k === "ref" && [...outcomeOf.values()].some((of) => of.k === "ref" && of.name === k.name),
    of: (k) => {
      const key = JSON.stringify(k);
      const known = outcomeOf.get(key);
      if (known) return known;
      const name = uniqueDeclName(`${argumentName(k)}Outcome`, expectedNames);
      const bendName = bendTypeName(name);
      const { tagKey, threw, returned, value } = OUTCOME;
      add({
        kind: "union", name, bendName, tagKey,
        tsExpr: inPlaceExpr(`{ ${tagKey}: "${threw}" } | { ${tagKey}: "${returned}"; ${value}: ${tsTypeOf(k, decls)} }`),
        cases: [{ tag: threw, ctor: ctorName(bendName, bendName + pascal(threw), true), fields: [] }, { tag: returned, ctor: ctorName(bendName, bendName + pascal(returned), true), fields: [{ ts: value, bend: value, type: k }] }],
      });
      const made: K = { k: "ref", name };
      outcomeOf.set(key, made);
      return made;
    },
  };

  const refTo = (name: string): K => {
    if (refused.has(name)) mentionsRefused = true;
    return { k: "ref", name };
  };
  /** Read `t` into a declaration called `naming`. */
  const declareAs = async (naming: Naming, t: Type, where: string): Promise<K> => {
    if (await isSettled(t)) named.set(t.id, naming.name);
    const outer = [...inlineActive]; inlineActive.clear();
    try { await define(naming, t, where); }
    finally { inlineActive.clear(); for (const id of outer) inlineActive.add(id); }
    return { k: "ref", name: naming.name };
  };

  /** The types `t`, a use of a generic type, gives its type parameters; undefined when one is refused. */
  const readArguments = async (t: Type, { own, args }: Instance, expr: HostExpr | undefined, where: string, hint: string): Promise<readonly K[] | undefined> => {
    const before = problems.length;
    const outer = { site, mentionedBy };
    const written = await checker.typeToString(t);
    // Nothing reaches an argument through the type it is in, so one is named as a signature's types are.
    if (expr) site ??= { owner: own.name, part: "value" };
    mentionedBy ??= written;
    const ks: K[] = [];
    for (const argument of args) ks.push(await convert(argument, undefined, `${where} ${await checker.typeToString(argument)} in ${written}`, `${hint}Value`));
    ({ site, mentionedBy } = outer);
    return problems.length === before ? ks : undefined;
  };
  /** Give `t`, a use of a generic type, the one declaration that type has for its arguments. */
  const declareInstance = async (t: Type, instance: Instance, expr: HostExpr | undefined, where: string, hint: string): Promise<K> => {
    const { generic, own } = instance;
    if (reading.filter((id) => id === generic.id).length === DEEPEST)
      return problem(where, `${own.name} uses itself with a type made from its own type arguments, so there is no end to the types it needs`, "use it inside itself with the type arguments it was given");
    const ks = await readArguments(t, instance, expr, where, hint);
    if (!ks) return REFUSED;
    const key = `${generic.id}<${JSON.stringify(ks)}>`;
    const known = instances.get(key);
    const exported = exportNames.get(t.id);
    if (known !== undefined) {
      if (exported) aliases.push({ name: exported, of: known });
      if (await isSettled(t)) named.set(t.id, known);
      return refTo(known);
    }
    const naming = exported ? namingExported(exported) : await namingInstance(instance, ks, expr, where);
    if ("refused" in naming) return naming.refused;
    instances.set(key, naming.name);
    if (await isSettled(t)) expected.set(t.id, t);
    reading.push(generic.id);
    try { return await declareAs(naming, t, where); } finally { reading.pop(); }
  };

  // Give `t` its own Bend type. One the types file exports keeps its own name and App.<name>, whichever field reaches it first.
  const declare = async (t: Type, expr: HostExpr | undefined, where: string, hint: string): Promise<K> => {
    const instance = await instanceOf(t);
    const exported = exportNames.get(t.id);
    // TypeScript gives `Count` and the `Result<Nat>` it is written as two types; they are one here, by the exported name.
    const shared = instance || exportedUses.has(t.id) ? await exportedUseOf(t) : undefined;
    if (shared && shared.type.id !== t.id) {
      const k = await convert(shared.type, namingExported(shared.name).expr, where, shared.name);
      if (k.k !== "ref") return k;
      if (exported) aliases.push({ name: exported, of: k.name });
      if (await isSettled(t)) named.set(t.id, k.name);
      return k;
    }
    if (instance) return declareInstance(t, instance, expr, where, hint);
    const own = exported || mentionedBy === undefined ? undefined : await declarationOf(t);
    const twin = exported || own ? undefined : await twinOf(t);
    if (twin) return convert(twin, undefined, where, hint);
    const naming: Naming | { readonly refused: K } = exported ? namingExported(exported) : own ? await namingFrom(t, own, where) : await namingAt(t, expr, where, hint);
    return "refused" in naming ? naming.refused : declareAs(naming, t, where);
  };

  // Convert a type. `expr` is a TS type expression equal to `t` in the app's terms; undefined for the whole type of a parameter or result, and inside a type written in place.
  const inlineActive = new Set<number>();
  const convert = async (written: Type, expr: HostExpr | undefined, where: string, hint: string): Promise<K> => {
    const t = await stood(written);
    if (isErrorType(t)) return problem(where, "this type could not be resolved (TypeScript reports an error here, e.g. a broken import)", "run tsc on your project and fix that error first");
    if (has(t, TypeFlags.Any)) return problem(where, "`any` can't cross into Bend", "give it a concrete type");
    if (has(t, TypeFlags.Unknown)) return problem(where, "`unknown` can't cross into Bend", "describe its shape with a type; bend-ts checks untrusted input for you at run time");
    if (has(t, TypeFlags.Never)) return problem(where, "`never` has no values", "remove the field; for a function that only throws, write the `throw` where it is called");
    if (has(t, TypeFlags.TypeParameter)) return problem(where, "a generic type parameter can't cross into Bend", "export a concrete type, e.g. `export type BoxOfNat = Box<Nat>` (generics are planned)");
    if (has(t, TypeFlags.BigInt | TypeFlags.BigIntLiteral)) return problem(where, "bigint has no Bend type yet", "use Nat if the value stays below 2^48 (281474976710655)");
    if (has(t, TypeFlags.ESSymbol | TypeFlags.UniqueESSymbol)) return problem(where, "symbols can't cross into Bend", "use a string");
    const already = named.get(t.id);
    if (already) return refTo(already);
    if (inlineActive.has(t.id)) return problem(where, "this type contains itself only through arrays, maps or null, so it has no Bend type", "wrap it in an object, e.g. `type Nest = { items: Nest[] }`");
    inlineActive.add(t.id);
    try { return await convertShape(t, expr, where, hint); } finally { inlineActive.delete(t.id); }
  };

  const convertShape = async (t: Type, expr: HostExpr | undefined, where: string, hint: string): Promise<K> => {
    if (has(t, TypeFlags.Union) && (await membersOf(t)).some(isNullish)) {
      const members = await membersOf(t);
      const hasNull = members.some((x) => has(x, TypeFlags.Null));
      const hasUndefined = members.some((x) => has(x, TypeFlags.Undefined | TypeFlags.Void));
      const rest = await checker.getNonNullableType(t);
      if (isNullish(rest) || has(rest, TypeFlags.Never)) return problem(where, "a field that is only null/undefined carries no data", "remove it");
      return { k: "maybe", inner: await convert(rest, within(expr, (e) => `NonNullable<${e}>`), where, hint), style: hasNull && hasUndefined ? "nullish" : hasNull ? "null" : "undefined" };
    }
    if (isNullish(t)) return problem(where, "a field that is only null/undefined carries no data", "remove it");
    if (await isBoolean(t)) return { k: "bool" };
    if (await useRefusedEnum([t])) return refusedEnum(where);

    const kind = await numberKind(t);
    if (kind) return { k: "num", bend: kind };
    if (has(t, TypeFlags.Number | TypeFlags.NumberLiteral))
      return problem(where, ...PLAIN_NUMBER);
    if (has(t, TypeFlags.String)) return { k: "string" };
    if (has(t, TypeFlags.TemplateLiteral)) return problem(where, "template literal types aren't supported yet", "use `string` (the pattern can be stated as a law in Bend)");

    if (has(t, TypeFlags.Union | TypeFlags.StringLiteral)) {
      const several = await plainsIn(t);
      if (several && "why" in several) return problem(where, ...several.why);
      return declare(t, expr, where, several ? several.plains.map((c) => argumentName(c.type)).join("Or") : hint);
    }

    if (has(t, TypeFlags.Object)) {
      if (await checker.isArrayType(t)) {
        const [elem] = await checker.getTypeArguments(t as never);
        const ro = (await builtin(await t.getSymbol())) === "ReadonlyArray";
        return { k: "array", item: await convert(elem!, within(expr, (e) => `${e}[number]`), `${where}[]`, `${hint}Item`), ...(ro ? { readonly: true as const } : {}) };
      }
      if (await checker.isTupleType(t)) {
        return declare(t, expr, where, hint);
      }
      const sym = await t.getSymbol();
      const symName = await builtin(sym);
      if (symName === "Date") return { k: "date" };
      if (symName === "Promise") return problem(where, "a Promise can't cross into Bend (Bend is pure)", "await it in TypeScript and pass the resolved value");
      if (symName === "Set" || symName === "ReadonlySet") return problem(where, "a Set has no Bend type yet", "use an array (state uniqueness as a law), or a Record<string, boolean>");
      if (symName === "ReadonlyMap" || symName === "WeakMap") return problem(where, `${symName} isn't supported`, "use Map<string, V> or Record<string, V>");
      if (symName === "Map") {
        const [kt, vt] = await checker.getTypeArguments(t as never);
        if (!kt || !has(kt, TypeFlags.String)) return problem(where, `Map keys must be string (Bend maps are keyed by String), got ${kt ? await checker.typeToString(kt) : "?"}`, "key the map by a string, e.g. String(id)");
        const value = await convert(vt!, within(expr, (e) => `${RT}.MapValue<${e}>`), `${where}[key]`, `${hint}Value`);
        return mapOf(value, "map");
      }
      const indexes = await checker.getIndexInfosOfType(t);
      if (indexes.length > 0) {
        const props = await checker.getPropertiesOfType(t);
        if (indexes.length > 1 || !has(indexes[0]!.keyType, TypeFlags.String))
          return problem(where, `index signatures must be keyed by string (got ${await checker.typeToString(indexes[0]!.keyType)})`, "use Record<string, V>; for number keys, use String(n) as the key");
        if (props.length) return problem(where, "an object with both named fields and an index signature can't be one Bend type", "move the dynamic keys into their own field, e.g. extras: Record<string, V>");
        const value = await convert(indexes[0]!.valueType, within(expr, (e) => `${RT}.MapValue<${e}>`), `${where}[key]`, `${hint}Value`);
        return mapOf(value, "record");
      }
      if ((await checker.getSignaturesOfType(t, SignatureKind.Call)).length > 0) return problem(where, "functions can't cross into Bend", "pass data; write the logic in Bend");
      if (sym && sym.flags & SymbolFlags.Class) return problem(where, `class ${sym.name} instances can't cross yet`, "use a plain object type with the same fields");
      if (t.isTypeReference() && (await checker.getTypeArguments(t)).length && !(await instanceOf(t)))
        return problem(where, `generic type ${await checker.typeToString(t)} isn't supported yet`, "export a concrete type with the fields spelled out");
      return declare(t, expr, where, hint);
    }
    return problem(where, `type ${await checker.typeToString(t)} isn't supported`, "use objects, unions, string literals, arrays, string, boolean, Date or Nat/U32/F32");
  };

  const fieldsOf = async (t: Type, ownerExpr: HostExpr | undefined, ownerHint: string, where: string, skip?: string): Promise<Field[]> => {
    const used = new Set<string>();
    const out: Field[] = [];
    for (const p of await checker.getPropertiesOfType(t)) {
      if (p.name === skip) continue;
      const pt = await checker.getTypeOfSymbol(p);
      const optional = (p.flags & SymbolFlags.Optional) !== 0;
      let type = await convert(pt, within(ownerExpr, (e) => `${e}[${JSON.stringify(p.name)}]`), `${where}.${p.name}`, `${ownerHint}${pascal(p.name)}`);
      if (optional && type.k !== "maybe") type = { k: "maybe", inner: type, style: "undefined" };
      else if (optional && type.k === "maybe" && type.style === "null") type = { ...type, style: "nullish" };
      out.push({ ts: p.name, bend: fieldName(p.name, used), type, ...(optional ? { optional: true as const } : {}) });
    }
    return out;
  };

  const define = async ({ name, bendFrom, expr }: Naming, t: Type, where: string): Promise<void> => {
    const members = await membersOf(t);
    // Generated code writes a type in place from its parts, so they have no expression through it.
    const through = inPlaceText(expr.tsExpr) === undefined ? expr : undefined;
    if (members.some(isNullish)) {
      problem(where, `type ${name} includes null/undefined, so it can't be one Bend type`, "remove null from the type and write `| null` (or `?:`) on the fields that use it");
      return;
    }
    if (members.every((m) => has(m, TypeFlags.StringLiteral))) {
      const bendName = bendTypeName(bendFrom);
      add({ kind: "enum", name, bendName, ...expr, values: members.map((m) => ({ value: (m as StrLit).value, ctor: ctorName(bendName, (m as StrLit).value) })) });
      return;
    }
    if (members.length === 1 && has(t, TypeFlags.Object) && (await checker.isTupleType(t))) {
      const target = await (t as TupleTypeReference).getTarget();
      if (target.elementFlags.some((f) => f !== ElementFlags.Required)) {
        problem(where, `tuple ${name} has optional or rest elements, so its length isn't fixed`, "use a fixed-length tuple, or an array if the length varies");
        return;
      }
      const elems = (await checker.getTypeArguments(t as never)).slice(0, target.fixedLength);
      const bendName = bendTypeName(bendFrom);
      const items: K[] = [];
      for (const [i, e] of elems.entries()) items.push(await convert(e, within(through, (x) => `${x}[${i}]`), `${where}[${i}]`, `${name}${i}`));
      add({ kind: "tuple", name, bendName, ...expr, ctor: ctorName(bendName, bendName, true), items });
      return;
    }
    if (members.length === 1 && has(t, TypeFlags.Object)) {
      const bendName = bendTypeName(bendFrom);
      add({ kind: "record", name, bendName, ...expr, ctor: ctorName(bendName, bendName, true), fields: await fieldsOf(t, through, name, where) });
      return;
    }
    if (members.every((m) => has(m, TypeFlags.Object))) {
      const tagged = await tagOf(members);
      if (!tagged) {
        problem(where, `union ${name} has no tag field, so its members can't be told apart reliably`, 'add the same literal field to every member, e.g. `type: "pay"` and `type: "refund"`');
        return;
      }
      const { key: tagKey, tags, types } = tagged;
      if (await useRefusedEnum(types)) {
        refusedEnum(`${where}.${tagKey}`);
        return;
      }
      const bendName = bendTypeName(bendFrom);
      const cases = [];
      for (const [i, m] of members.entries()) {
        const tag = tags[i]!;
        const called = tagName({ tag });
        const memberExpr = within(through, (e) => `Extract<${e}, { ${JSON.stringify(tagKey)}: ${JSON.stringify(tag)} }>`);
        cases.push({ tag, ctor: ctorName(bendName, called), fields: await fieldsOf(m, memberExpr, `${name}${pascal(called)}`, `${where}(${called})`, tagKey) });
      }
      add({ kind: "union", name, bendName, ...expr, tagKey, cases });
      return;
    }
    const several = await plainsIn(t);
    if (!several || "why" in several) return;
    const bendName = bendTypeName(bendFrom);
    add({ kind: "either", name, bendName, ...expr, cases: several.plains.map((c) => ({ ...c, ctor: ctorName(bendName, bendName + pascal(c.is), true) })) });
  };

  if (typesFile !== undefined) await registerExports(typesFile);
  for (const { name, type } of pending) { const k = await convert(type, { tsExpr: `${APP}.${name}` }, name, name); if (k.k !== "ref") inline.push(k); }
  const typesFileProblems = problems;
  const read: KindReader["read"] = async (t, where, by, at, given) => {
    const own: Problem[] = [];
    const declaredBefore = usedDeclNames.size;
    problems = own;
    mentionedBy = by;
    site = at;
    standing = given;
    mentionsRefused = false;
    const k = await convert(t, undefined, where, at ? pascal(at.owner) + pascal(at.part) : "");
    if (own.length) for (const name of [...usedDeclNames].slice(declaredBefore)) refused.add(name);
    if (own.length || mentionsRefused) return { problems: own };
    if (k.k !== "ref") inline.push(k);
    return { k };
  };
  return { kOf: { expect, read, outcomes }, decls, finish: () => ({ decls: [...decls.values()], problems: typesFileProblems, renames, maps, inline, aliases }), filesBehind };
}
