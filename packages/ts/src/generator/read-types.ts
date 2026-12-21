/**
 * Reads the app's TS types with TypeScript 7's native compiler API
 * (`typescript/async`, which talks to the native tsc and works under Node and
 * Bun) into bend-bridge's type description. Every problem is collected with a
 * fix, rather than stopping at the first.
 *
 * @module
 */
import { ElementFlags, isErrorType, ObjectFlags, SignatureKind, SymbolFlags, TypeFlags } from "typescript/async";
import type { Checker, Symbol, TupleTypeReference, Type, UnionOrIntersectionType } from "typescript/async";
import { APP, RT } from "./names.ts";
import type { TsProject } from "./ts-project.ts";
import { BEND_KEYWORDS, BRIDGE_BEND_NAMES, pascal, type Decl, type Field, type K, type MapStyle, type NumKind, type Problem, type TypeSet } from "@bend-bridge/core";

type StrLit = Type & { value: string };
const has = (t: Type, f: number) => (t.flags & f) !== 0;
const isNullish = (t: Type) => has(t, TypeFlags.Null | TypeFlags.Undefined | TypeFlags.Void);
/** A union or intersection, by its flags (the only types with parts). */
const hasParts = (t: Type): t is UnionOrIntersectionType => has(t, TypeFlags.Union) || has(t, TypeFlags.Intersection);
const membersOf = async (t: Type): Promise<readonly Type[]> => (has(t, TypeFlags.Union) && hasParts(t) ? await t.getTypes() : [t]);

/** A type of a signature read into the IR, or why it can't cross. */
export type KindOf = (t: Type, where: string) => Promise<{ readonly k: K } | { readonly problems: readonly Problem[] }>;

/** The app's types, and how any other type (a translated function's parameter, a law's variable) reads in their terms. */
export type TypeReading = { readonly types: TypeSet; readonly kOf: KindOf };

/**
 * Read every exported type alias and interface of `typesFile` in the open `project`.
 * `kOf` then reads a further type over the same tables: it names only types `typesFile` declares.
 */
export async function readTypes(project: TsProject, typesFile: string, baseNames: Set<string>): Promise<TypeReading> {
  const o = project.program.getCompilerOptions();
  // TS 7 turns strict on by default; only an explicit false erases null and undefined from the types.
  if ((o.strictNullChecks ?? o.strict) === false)
    return {
      types: { decls: [], renames: [], maps: [], inline: [], aliases: [], problems: [{ where: "tsconfig", problem: "strictNullChecks is off, so TypeScript erases null and undefined from your types and bend-ts can't tell which fields may be absent", fix: 'set "strict": true (or "strictNullChecks": true) in the tsconfig that contains your types' }] },
      kOf: () => Promise.resolve({ problems: [] }),
    };
  return await walk(project.checker, project.isLib, typesFile, baseNames);
}

/** @param isLib whether a source file is one of TypeScript's own lib files (where Date, Map and the rest are declared) */
async function walk(checker: Checker, isLib: TsProject["isLib"], typesFile: string, baseNames: Set<string>): Promise<TypeReading> {
  let problems: Problem[] = [];
  /** Set once the types file is read: from then on a type it doesn't declare is a problem, not a new declaration. */
  let sealed = false;
  const renames: string[] = [];
  const decls: Decl[] = [];
  const maps: { helper: string; value: K; styles: MapStyle[] }[] = [];
  const inline: K[] = [];
  const aliases: { name: string; of: string }[] = [];
  // One Bend builder per map value type, with every host shape it is used with.
  const mapHelper = (value: K, style: MapStyle): string | undefined => {
    const key = JSON.stringify(value);
    let found = maps.find((m) => JSON.stringify(m.value) === key);
    if (sealed && !found?.styles.includes(style)) return undefined;
    if (!found) maps.push((found = { helper: `bendts.map_from${maps.length}`, value, styles: [] }));
    if (!found.styles.includes(style)) found.styles.push(style);
    return found.helper;
  };
  const named = new Map<number, string>(); // TS type id -> decl name
  const exportNames = new Map<number, string>(); // TS type id -> its exported alias or interface name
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
  const uniqueDeclName = (hint: string): string => {
    let n = hint;
    for (let i = 2; usedDeclNames.has(n); i++) n = `${hint}${i}`;
    usedDeclNames.add(n);
    return n;
  };
  const problem = (where: string, p: string, fix: string): K => {
    problems.push({ where, problem: p, fix });
    return { k: "string" }; // placeholder so the walk continues and reports everything
  };

  const mapOf = (value: K, style: MapStyle, where: string): K => {
    const helper = mapHelper(value, style);
    return helper ? { k: "map", value, style, helper } : problem(where, `this ${style === "map" ? "Map" : "Record"} isn't one your types file uses`, `use it in a type exported from ${typesFile}`);
  };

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
      if (has(m, TypeFlags.StringLiteral) && ["Nat", "U32", "F32", "Int"].includes((m as StrLit).value)) return (m as StrLit).value as NumKind;
    return undefined;
  };

  /** A symbol's name when TypeScript's own lib declares it (the built-in Date, Map, ...), else undefined: an app's own `Date` is not the built-in. */
  const builtin = async (sym: Symbol | undefined): Promise<string | undefined> => {
    for (const declaration of sym?.declarations ?? []) {
      const node = await declaration.resolve();
      if (node && (await isLib(node.getSourceFile()))) return sym?.name;
    }
    return undefined;
  };

  // Register exported names first, so a field that reaches an exported type early still uses its name.
  const moduleSym = await checker.getSymbolOfSourceFile(typesFile);
  if (!moduleSym) throw new Error(`bend-ts: ${typesFile} is not a module (add an export)`);
  const pending: { name: string; type: Type }[] = [];
  for (const s of await checker.getExportsOfModule(moduleSym)) {
    if (s.name === "default") { problem("default", "a default export has no name for its Bend type", "export it by name, e.g. `export interface Receipt`"); continue; }
    const target = s.flags & SymbolFlags.Alias ? await checker.getAliasedSymbol(s) : s;
    if (target.flags & SymbolFlags.Class) { problem(s.name, `class ${s.name} instances can't cross yet`, "use a plain object type with the same fields"); continue; }
    if (!(target.flags & (SymbolFlags.TypeAlias | SymbolFlags.Interface))) continue;
    const t = await checker.getDeclaredTypeOfSymbol(target);
    const kind = await numberKind(t);
    if (kind) { inline.push({ k: "num", bend: kind }); continue; }
    if (s.name.startsWith("$")) { problem(s.name, "names starting with $ are reserved for the code bend-ts generates", "rename the type"); continue; }
    const existing = exportNames.get(t.id);
    if (existing) { aliases.push({ name: s.name, of: existing }); continue; }
    exportNames.set(t.id, s.name);
    usedDeclNames.add(s.name);
    pending.push({ name: s.name, type: t });
  }

  // Give `t` its own Bend type. An exported type keeps its own name and App.<name>, whichever field reaches it first.
  const declare = async (t: Type, expr: string, where: string, hint: string): Promise<K> => {
    const exported = exportNames.get(t.id);
    if (sealed) return problem(where, `type ${await checker.typeToString(t)} isn't one of the types bend-ts reads`, `export it by name from ${typesFile}`);
    const name = exported ?? uniqueDeclName(hint);
    named.set(t.id, name);
    const outer = [...inlineActive]; inlineActive.clear();
    try { await define(name, t, exported ? `${APP}.${exported}` : expr, where); }
    finally { inlineActive.clear(); for (const id of outer) inlineActive.add(id); }
    return { k: "ref", name };
  };

  // Convert a field's type. `expr` is a TS type expression equal to `t` in the app's terms.
  const inlineActive = new Set<number>();
  const convert = async (t: Type, expr: string, where: string, hint: string): Promise<K> => {
    if (isErrorType(t)) return problem(where, "this type could not be resolved (TypeScript reports an error here, e.g. a broken import)", "run tsc on your project and fix that error first");
    if (has(t, TypeFlags.Any)) return problem(where, "`any` can't cross into Bend", "give it a concrete type");
    if (has(t, TypeFlags.Unknown)) return problem(where, "`unknown` can't cross into Bend", "describe its shape with a type; bend-ts checks untrusted input for you at run time");
    if (has(t, TypeFlags.Never)) return problem(where, "`never` has no values", "remove the field");
    if (has(t, TypeFlags.TypeParameter)) return problem(where, "a generic type parameter can't cross into Bend", "export a concrete type, e.g. `export type BoxOfNat = Box<Nat>` (generics are planned)");
    if (has(t, TypeFlags.BigInt | TypeFlags.BigIntLiteral)) return problem(where, "bigint has no Bend type yet", "use Nat if the value stays below 2^48 (281474976710655)");
    if (has(t, TypeFlags.ESSymbol | TypeFlags.UniqueESSymbol)) return problem(where, "symbols can't cross into Bend", "use a string");
    const already = named.get(t.id);
    if (already) return { k: "ref", name: already };
    if (inlineActive.has(t.id)) return problem(where, "this type contains itself only through arrays, maps or null, so it has no Bend type", "wrap it in an object, e.g. `type Nest = { items: Nest[] }`");
    inlineActive.add(t.id);
    try { return await convertShape(t, expr, where, hint); } finally { inlineActive.delete(t.id); }
  };

  const convertShape = async (t: Type, expr: string, where: string, hint: string): Promise<K> => {
    if (has(t, TypeFlags.Union) && (await membersOf(t)).some(isNullish)) {
      const members = await membersOf(t);
      const hasNull = members.some((x) => has(x, TypeFlags.Null));
      const hasUndefined = members.some((x) => has(x, TypeFlags.Undefined | TypeFlags.Void));
      const rest = await checker.getNonNullableType(t);
      if (isNullish(rest) || has(rest, TypeFlags.Never)) return problem(where, "a field that is only null/undefined carries no data", "remove it");
      return { k: "maybe", inner: await convert(rest, `NonNullable<${expr}>`, where, hint), style: hasNull && hasUndefined ? "nullish" : hasNull ? "null" : "undefined" };
    }
    if (isNullish(t)) return problem(where, "a field that is only null/undefined carries no data", "remove it");
    if (await isBoolean(t)) return { k: "bool" };

    const kind = await numberKind(t);
    if (kind) return { k: "num", bend: kind };
    if (has(t, TypeFlags.Number | TypeFlags.NumberLiteral))
      return problem(
        where,
        "plain `number` doesn't say which Bend number it is",
        "import { Nat, Int, U32, F32 } from \"@bend-bridge/ts\" and use one here (Nat: whole number 0 or more, like cents or a count; Int: whole number that can be negative, like a balance); your code keeps using ordinary numbers",
      );
    if (has(t, TypeFlags.String)) return { k: "string" };
    if (has(t, TypeFlags.TemplateLiteral)) return problem(where, "template literal types aren't supported yet", "use `string` (the pattern can be stated as a law in Bend)");

    if (has(t, TypeFlags.Union | TypeFlags.StringLiteral)) {
      return declare(t, expr, where, hint);
    }

    if (has(t, TypeFlags.Object)) {
      if (await checker.isArrayType(t)) {
        const [elem] = await checker.getTypeArguments(t as never);
        const ro = (await builtin(await t.getSymbol())) === "ReadonlyArray";
        return { k: "array", item: await convert(elem!, `${expr}[number]`, `${where}[]`, `${hint}Item`), ...(ro ? { readonly: true as const } : {}) };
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
        const value = await convert(vt!, `${RT}.MapValue<${expr}>`, `${where}[key]`, `${hint}Value`);
        return mapOf(value, "map", where);
      }
      const indexes = await checker.getIndexInfosOfType(t);
      if (indexes.length > 0) {
        const props = await checker.getPropertiesOfType(t);
        if (indexes.length > 1 || !has(indexes[0]!.keyType, TypeFlags.String))
          return problem(where, `index signatures must be keyed by string (got ${await checker.typeToString(indexes[0]!.keyType)})`, "use Record<string, V>; for number keys, use String(n) as the key");
        if (props.length) return problem(where, "an object with both named fields and an index signature can't be one Bend type", "move the dynamic keys into their own field, e.g. extras: Record<string, V>");
        const value = await convert(indexes[0]!.valueType, `${RT}.MapValue<${expr}>`, `${where}[key]`, `${hint}Value`);
        return mapOf(value, "record", where);
      }
      if ((await checker.getSignaturesOfType(t, SignatureKind.Call)).length > 0) return problem(where, "functions can't cross into Bend", "pass data; write the logic in Bend");
      if (sym && sym.flags & SymbolFlags.Class) return problem(where, `class ${sym.name} instances can't cross yet`, "use a plain object type with the same fields");
      if ((t as Type & { objectFlags: number }).objectFlags & ObjectFlags.Reference && (await checker.getTypeArguments(t as never)).length)
        return problem(where, `generic type ${await checker.typeToString(t)} isn't supported yet`, "export a concrete type with the fields spelled out");
      return declare(t, expr, where, hint);
    }
    return problem(where, `type ${await checker.typeToString(t)} isn't supported`, "use objects, unions, string literals, arrays, string, boolean, Date or Nat/U32/F32");
  };

  const fieldsOf = async (t: Type, ownerExpr: string, ownerHint: string, where: string, skip?: string): Promise<Field[]> => {
    const used = new Set<string>();
    const out: Field[] = [];
    for (const p of await checker.getPropertiesOfType(t)) {
      if (p.name === skip) continue;
      const pt = await checker.getTypeOfSymbol(p);
      const optional = (p.flags & SymbolFlags.Optional) !== 0;
      let type = await convert(pt, `${ownerExpr}[${JSON.stringify(p.name)}]`, `${where}.${p.name}`, `${ownerHint}${pascal(p.name)}`);
      if (optional && type.k !== "maybe") type = { k: "maybe", inner: type, style: "undefined" };
      else if (optional && type.k === "maybe" && type.style === "null") type = { ...type, style: "nullish" };
      out.push({ ts: p.name, bend: fieldName(p.name, used), type, ...(optional ? { optional: true as const } : {}) });
    }
    return out;
  };

  const define = async (name: string, t: Type, tsExpr: string, where: string): Promise<void> => {
    const members = await membersOf(t);
    if (members.some(isNullish)) {
      problem(where, `type ${name} includes null/undefined, so it can't be one Bend type`, "remove null from the type and write `| null` (or `?:`) on the fields that use it");
      return;
    }
    if (members.every((m) => has(m, TypeFlags.StringLiteral))) {
      const bendName = bendTypeName(name);
      decls.push({ kind: "enum", name, bendName, tsExpr, values: members.map((m) => ({ value: (m as StrLit).value, ctor: ctorName(bendName, (m as StrLit).value) })) });
      return;
    }
    if (members.length === 1 && has(t, TypeFlags.Object) && (await checker.isTupleType(t))) {
      const target = await (t as TupleTypeReference).getTarget();
      if (target.elementFlags.some((f) => f !== ElementFlags.Required)) {
        problem(where, `tuple ${name} has optional or rest elements, so its length isn't fixed`, "use a fixed-length tuple, or an array if the length varies");
        return;
      }
      const elems = (await checker.getTypeArguments(t as never)).slice(0, target.fixedLength);
      const bendName = bendTypeName(name);
      const items: K[] = [];
      for (const [i, e] of elems.entries()) items.push(await convert(e, `${tsExpr}[${i}]`, `${where}[${i}]`, `${name}${i}`));
      decls.push({ kind: "tuple", name, bendName, tsExpr, ctor: ctorName(bendName, bendName, true), items });
      return;
    }
    if (members.length === 1 && has(t, TypeFlags.Object)) {
      const bendName = bendTypeName(name);
      decls.push({ kind: "record", name, bendName, tsExpr, ctor: ctorName(bendName, bendName, true), fields: await fieldsOf(t, tsExpr, name, where) });
      return;
    }
    if (members.every((m) => has(m, TypeFlags.Object))) {
      // The tag: a property every member has, each a distinct string literal.
      const first = (await checker.getPropertiesOfType(members[0]!)).map((p) => p.name);
      const common: string[] = [];
      for (const n of first) if ((await Promise.all(members.map((m) => checker.getPropertyOfType(m, n)))).every(Boolean)) common.push(n);
      const tagValues = async (key: string): Promise<string[] | undefined> => {
        const vals: string[] = [];
        for (const m of members) {
          const vt = await checker.getTypeOfSymbol((await checker.getPropertyOfType(m, key))!);
          if (!has(vt, TypeFlags.StringLiteral)) return undefined;
          vals.push((vt as StrLit).value);
        }
        return new Set(vals).size === vals.length ? vals : undefined;
      };
      const order = [...["type", "kind", "status", "tag", "$type"].filter((k) => common.includes(k)), ...common];
      let tagKey: string | undefined, tags: string[] | undefined;
      for (const k of order) if ((tags = await tagValues(k))) { tagKey = k; break; }
      if (tagKey === undefined || !tags) {
        problem(where, `union ${name} has no tag field, so its members can't be told apart reliably`, 'add the same literal field to every member, e.g. `type: "pay"` and `type: "refund"`');
        return;
      }
      const bendName = bendTypeName(name);
      const cases = [];
      for (const [i, m] of members.entries()) {
        const tag = tags[i]!;
        const memberExpr = `Extract<${tsExpr}, { ${JSON.stringify(tagKey)}: ${JSON.stringify(tag)} }>`;
        cases.push({ tag, ctor: ctorName(bendName, tag), fields: await fieldsOf(m, memberExpr, `${name}${pascal(tag)}`, `${where}(${tag})`, tagKey) });
      }
      decls.push({ kind: "union", name, bendName, tsExpr, tagKey, cases });
      return;
    }
    problem(where, `union ${name} mixes objects and primitives (or several primitive types)`, 'use a tagged union of objects, e.g. { type: "amount"; value: Nat } | { type: "label"; value: string }');
  };

  for (const { name, type } of pending) { const k = await convert(type, `${APP}.${name}`, name, name); if (k.k !== "ref") inline.push(k); }
  const types: TypeSet = { decls, problems, renames, maps, inline, aliases };
  sealed = true;
  const kOf: KindOf = async (t, where) => {
    const own: Problem[] = [];
    problems = own;
    const k = await convert(t, "", where, "");
    return own.length ? { problems: own } : { k };
  };
  return { types, kOf };
}
