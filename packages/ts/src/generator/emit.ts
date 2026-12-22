/**
 * IR -> TypeScript: the codecs for the app's types (`types.gen.ts`) and the
 * typed bindings for each compiled Bend module (`<module>.gen.ts`).
 *
 * @module
 */
import { declsByName, tagName, type Binding, type Decl, type Field, type K, type TypeSet } from "@bend-bridge/core";
import { APP, BUILDERS_MODULE, CODECS, CORE, CORE_MODULE, inPlaceText, MAP_BUILDERS, RT, withArguments } from "./names.ts";
import { docComment, identifier, importsUsed, lineComment, relativeSpecifier } from "./ts-text.ts";

/** How generated files import things. */
export type EmitOptions = {
  /** Module specifier of the runtime, e.g. "@bend-bridge/ts". */
  readonly runtime: string;
  /** Extension used for relative imports of generated/app TS files: ".js" (default, standard for nodenext) or ".ts". */
  readonly importExtension: ".js" | ".ts";
};

const shapeOf = (k: K): string => {
  switch (k.k) {
    case "bool": return "boolean";
    case "string": return "string";
    case "num": return k.bend === "Int" ? `${RT}.BendInt` : "number";
    case "date": return "number";
    case "array": return `${RT}.BendList<${shapeOf(k.item)}>`;
    case "maybe": return `${RT}.BendMaybe<${shapeOf(k.inner)}>`;
    case "map": return `${RT}.BendMap<${shapeOf(k.value)}>`;
    case "ref": return `B_${k.name}`;
  }
};

/** `refPrefix` is how the emitted file reaches the type codecs ("" inside types.gen.ts, "T." elsewhere). */
const codecOf = (k: K, refPrefix = ""): string => {
  const c = (x: K) => codecOf(x, refPrefix);
  switch (k.k) {
    case "bool": return `${RT}.bool()`;
    case "string": return `${RT}.string()`;
    case "num": return `${RT}.${k.bend.toLowerCase()}()`;
    case "date": return `${RT}.date()`;
    case "array": return `${RT}.${k.readonly ? "readonly_array" : "array"}(${c(k.item)})`;
    case "maybe": return `${RT}.${k.style === "null" ? "nullable" : k.style === "nullish" ? "nullish" : "optional"}(${c(k.inner)})`;
    case "map": return `${RT}.${k.style === "map" ? "js_map" : "record_map"}(${c(k.value)}, ${refPrefix}${MAP_BUILDERS}[${JSON.stringify(k.helper)}])`;
    case "ref": return refPrefix ? `${refPrefix}${k.name}` : `${RT}.lazy(() => ${k.name})`;
  }
};

/** The app's type `k`, as people read it. */
export const tsTypeOf = (k: K, decls: ReadonlyMap<string, Decl>): string => {
  switch (k.k) {
    case "bool": return "boolean";
    case "string": return "string";
    case "num": return k.bend;
    case "date": return "Date";
    case "array": {
      const item = tsTypeOf(k.item, decls);
      return `${k.readonly ? "readonly " : ""}${/[| ]/.test(item) ? `(${item})` : item}[]`;
    }
    case "maybe": return `${tsTypeOf(k.inner, decls)} | ${k.style === "undefined" ? "undefined" : k.style === "nullish" ? "null | undefined" : "null"}`;
    case "map": return k.style === "map" ? `Map<string, ${tsTypeOf(k.value, decls)}>` : `Record<string, ${tsTypeOf(k.value, decls)}>`;
    case "ref": {
      const expr = decls.get(k.name)?.tsExpr ?? k.name;
      return inPlaceText(expr) ?? withArguments(expr.startsWith(`${APP}.`) ? expr.slice(APP.length + 1) : expr, (argument) => tsTypeOf(argument, decls));
    }
  }
};

/** The name the codecs file gives a type written in place, which has none in the app's source. */
const inPlaceName = (d: Decl): string => `H_${d.name}`;

/** The app's type `k`, as the codecs file writes it. `named` gives a declared type's. */
const hostTypeOf = (k: K, named: (name: string) => string): string => {
  switch (k.k) {
    case "bool": return "boolean";
    case "string": return "string";
    case "num": return `${RT}.${k.bend}`;
    case "date": return "Date";
    case "array": return `${k.readonly ? "Readonly" : ""}Array<${hostTypeOf(k.item, named)}>`;
    case "maybe": return `${hostTypeOf(k.inner, named)}${k.style === "undefined" ? "" : " | null"}${k.style === "null" ? "" : " | undefined"}`;
    case "map": return `${k.style === "map" ? "Map" : "Record"}<string, ${hostTypeOf(k.value, named)}>`;
    case "ref": return named(k.name);
  }
};

/** A type written in place, from its declaration: its text in the app may use names the codecs file doesn't have. */
const writtenOut = (d: Decl, named: (name: string) => string): string => {
  const fields = (fs: readonly Field[]): readonly string[] => fs.map((f) => `${JSON.stringify(f.ts)}${f.optional ? "?" : ""}: ${hostTypeOf(f.type, named)}`);
  switch (d.kind) {
    case "enum": return d.values.map((v) => JSON.stringify(v.value)).join(" | ");
    case "record": return `{ ${fields(d.fields).join("; ")} }`;
    case "tuple": return `[${d.items.map((k) => hostTypeOf(k, named)).join(", ")}]`;
    case "either": return d.cases.map((c) => hostTypeOf(c.type, named)).join(" | ");
    case "union": return d.cases.map((c) => `{ ${[`${JSON.stringify(d.tagKey)}: ${JSON.stringify(c.tag)}`, ...fields(c.fields)].join("; ")} }`).join(" | ");
  }
};

/** A relative TS import specifier, with the chosen extension for TS targets. */
const rel = (from: string, to: string, ext?: ".js" | ".ts"): string => {
  const r = relativeSpecifier(from, to);
  return ext === ".js" ? r.replace(/\.([cm]?)tsx?$/, ".$1js") : r;
};

/** The app files a type set is declared in: the types file, when there is one, and each file a function or law took a type from. */
const typeFilesOf = (t: TypeSet, typesFile: string | undefined): readonly string[] =>
  [...new Set([...(typesFile === undefined ? [] : [typesFile]), ...t.decls.flatMap((d) => d.declaredIn ?? [])])];

/** Where a type set comes from, as the header of the file `outFile` says it. */
export const typesLabel = (t: TypeSet, typesFile: string | undefined, outFile: string): string =>
  typeFilesOf(t, typesFile).map((f) => rel(outFile, f)).join(", ") || "your functions' signatures";

/** `types.gen.ts`: one codec per app type, each checked by tsc against the app type and its Bend shape. `typesFile` is the app's types file, when it has one. `builders` is the compiled Bend types module (its Map builders), present when the types use maps. */
export function emitCodecs(t: TypeSet, outFile: string, typesFile: string | undefined, builders: string | undefined, o: EmitOptions): string {
  const headerLines = [
    lineComment(`Generated by @bend-bridge/ts from ${typesLabel(t, typesFile, outFile)}. Do not edit: change your TS types and rebuild.`),
    lineComment("If tsc reports an error in this file, your TS types changed since the last build: rebuild."),
  ];
  const imports: [string, string][] = [
    [RT, `import * as ${RT} from ${JSON.stringify(o.runtime)};`],
  ];
  if (typesFile !== undefined) imports.push([APP, `import type * as ${APP} from ${JSON.stringify(rel(outFile, typesFile, o.importExtension))};`]);
  // The module is the expression's first name, so only that one is replaced: a tag or field name after it may spell the same.
  const hostType = (d: Decl): string => (inPlaceText(d.tsExpr) === undefined ? importedType(d) : inPlaceName(d));
  const importedType = ({ tsExpr, declaredIn }: Decl): string =>
    withArguments(declaredIn === undefined ? tsExpr : tsExpr.replace(APP, () => `import(${JSON.stringify(rel(outFile, declaredIn, o.importExtension))})`), (argument) => hostTypeOf(argument, hostNamed));
  if (builders) imports.push([BUILDERS_MODULE, `import ${BUILDERS_MODULE} from ${JSON.stringify(rel(outFile, builders))};`]);
  const bodyLines: string[] = [];
  const out = bodyLines;
  if (builders) {
    bodyLines.push(docComment(["Bend's own Map builders, compiled from the Bend types file."], ""));
    bodyLines.push(`export const ${MAP_BUILDERS} = { ${t.maps.map((m) => `[${JSON.stringify(m.helper)}]: (${BUILDERS_MODULE} as Record<string, unknown>)[${JSON.stringify(m.helper)}] as ${RT}.MapBuilder`).join(", ")} };`, "");
  }
  const fieldObj = (fs: readonly Field[]) =>
    fs.length ? `, fields: { ${fs.map((f) => `[${JSON.stringify(f.ts)}]: [${JSON.stringify(f.bend)}, ${codecOf(f.type)}${f.optional ? ', "optional"' : ""}]`).join(", ")} }` : "";
  const shapeFields = (fs: readonly Field[]) => fs.map((f) => `; ${JSON.stringify(f.bend)}: ${shapeOf(f.type)}`).join("");
  const byName = declsByName(t);
  const hostNamed = (name: string): string => hostType(byName.get(name)!);
  for (const d of t.decls) {
    const T = hostType(d);
    if (inPlaceText(d.tsExpr) !== undefined) out.push(`export type ${inPlaceName(d)} = ${writtenOut(d, hostNamed)};`);
    if (d.kind === "enum") {
      out.push(`export type B_${d.name} = ${d.values.map((v) => `{ $: ${JSON.stringify(v.ctor)} }`).join(" | ")};`);
      out.push(`export const ${d.name}: ${RT}.Codec<${T}, B_${d.name}> = ${RT}.enumOf<${T}, B_${d.name}>()({ ${d.values.map((v) => `[${JSON.stringify(v.value)}]: ${JSON.stringify(v.ctor)}`).join(", ")} });`);
    }
    if (d.kind === "record") {
      out.push(`export type B_${d.name} = { $: ${JSON.stringify(d.ctor)}${shapeFields(d.fields)} };`);
      out.push(`export const ${d.name}: ${RT}.Codec<${T}, B_${d.name}> = ${RT}.record<${T}, B_${d.name}>()({ ctor: ${JSON.stringify(d.ctor)}${fieldObj(d.fields)} });`);
    }
    if (d.kind === "union") {
      out.push(`export type B_${d.name} = ${d.cases.map((c) => `{ $: ${JSON.stringify(c.ctor)}${shapeFields(c.fields)} }`).join(" | ")};`);
      out.push(`export const ${d.name}: ${RT}.Codec<${T}, B_${d.name}> = ${RT}.union<${T}, B_${d.name}>()(${JSON.stringify(d.tagKey)}, {`);
      for (const c of d.cases) out.push(`  [${JSON.stringify(tagName(c))}]: { ${typeof c.tag === "boolean" ? `tag: ${c.tag}, ` : ""}ctor: ${JSON.stringify(c.ctor)}${fieldObj(c.fields)} },`);
      out.push(`});`);
    }
    if (d.kind === "either") {
      out.push(`export type B_${d.name} = ${d.cases.map((c) => `{ $: ${JSON.stringify(c.ctor)}; "value": ${shapeOf(c.type)} }`).join(" | ")};`);
      out.push(`export const ${d.name}: ${RT}.Codec<${T}, B_${d.name}> = ${RT}.either<${T}, B_${d.name}>()({ ${d.cases.map((c) => `${JSON.stringify(c.is)}: { ctor: ${JSON.stringify(c.ctor)}, value: ${codecOf(c.type)} }`).join(", ")} });`);
    }
    if (d.kind === "tuple") {
      out.push(`export type B_${d.name} = { $: ${JSON.stringify(d.ctor)}${d.items.map((k, i) => `; "v${i}": ${shapeOf(k)}`).join("")} };`);
      out.push(`export const ${d.name}: ${RT}.Codec<${T}, B_${d.name}> = ${RT}.tuple<${T}, B_${d.name}>()(${JSON.stringify(d.ctor)}, [${d.items.map((k) => codecOf(k)).join(", ")}]);`);
    }
    bodyLines.push("");
  }
  for (const a of t.aliases) {
    bodyLines.push(`export type B_${a.name} = B_${a.of};`, `export const ${a.name} = ${a.of};`, "");
  }
  const body = bodyLines.join("\n");
  return [...headerLines, ...importsUsed(imports, body), "", body].join("\n");
}

/** `<module>.gen.ts`: the module's proven functions, typed with the app's types, laws in the doc comments. */
export function emitBindings(
  moduleName: string,
  bindings: readonly Binding[],
  t: TypeSet,
  files: { readonly out: string; readonly bend: string; readonly mjs: string; readonly codecs: string },
  proofStatus: string,
  o: EmitOptions,
): string {
  const byName = declsByName(t);
  const shapeRef = (k: K): string => {
    switch (k.k) {
      case "ref": return `${CODECS}.B_${k.name}`;
      case "array": return `${RT}.BendList<${shapeRef(k.item)}>`;
      case "maybe": return `${RT}.BendMaybe<${shapeRef(k.inner)}>`;
      case "map": return `${RT}.BendMap<${shapeRef(k.value)}>`;
      case "bool": case "date": case "num": case "string": return shapeOf(k);
    }
  };
  const headerLines = [
    lineComment(`Generated by @bend-bridge/ts from ${rel(files.out, files.bend)}. Do not edit: change the Bend code and rebuild.`),
    lineComment(`Proof status at build time: ${proofStatus}`),
  ];
  const imports: [string, string][] = [
    [RT, `import * as ${RT} from ${JSON.stringify(o.runtime)};`],
    [CODECS, `import * as ${CODECS} from ${JSON.stringify(rel(files.out, files.codecs, o.importExtension))};`],
    [CORE_MODULE, `import ${CORE_MODULE} from ${JSON.stringify(rel(files.out, files.mjs))};`],
  ];
  const bodyLines = [`const ${CORE} = ${CORE_MODULE} as unknown as Record<string, unknown>;`, "", `export const ${identifier(moduleName)} = {`];
  const out = bodyLines;
  for (const b of bindings) {
    const sig = `(${b.params.map((p) => `${p.name}: ${tsTypeOf(p.k, byName)}`).join(", ")}) => ${tsTypeOf(b.ret, byName)}`;
    const doc = [`Bend: \`${b.header.replace(/:$/, "")}\``, `TS:   \`${sig}\``];
    if (b.laws.length) doc.push("", "Proven laws about this function:", ...b.laws.flatMap((l) => ["```", ...l.split("\n"), "```"]));
    else doc.push("", "No laws mention this function.");
    out.push(docComment(doc, "").replace(/^/gm, "  "));
    const fnType = `(${b.params.map((p, i) => `a${i}: ${shapeRef(p.k)}`).join(", ")}) => ${shapeRef(b.ret)}`;
    const args = b.params.map((p) => codecOf(p.k, `${CODECS}.`)).join(", ");
    out.push(`  [${JSON.stringify(b.def)}]: ${RT}.bind(${JSON.stringify(b.def)}, ${CORE}[${JSON.stringify(b.def)}] as ${fnType}, [${args}], ${codecOf(b.ret, `${CODECS}.`)}),`);
  }
  out.push("};", "");
  const body = bodyLines.join("\n");
  return [...headerLines, ...importsUsed(imports, body), "", body].join("\n");
}
