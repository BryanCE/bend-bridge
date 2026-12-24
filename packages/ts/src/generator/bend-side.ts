/**
 * The lower step: the app's types, functions and laws as Bend files, with the Bend libraries they need beside them. Bend proves and
 * compiles against these, so they are written first; nothing here touches the app's TypeScript side.
 *
 * @module
 */
import { basename } from "node:path";
import {
  emitBend,
  emitLawStatements,
  emitTranslatedModule,
  lemmasOf,
  libraryFile,
  neededLibraries,
  usesAlias,
  type BendLaw,
  type BendLibrary,
  type Lemma,
  type TranslationImports,
} from "@bend-bridge/core";
import type { Files } from "@bend-bridge/core/host";
import { BuildError } from "./build-error.ts";
import { typesLabel } from "./emit.ts";
import { type Plan } from "./plan.ts";
import type { AppReading } from "./read-app.ts";
import type { Frontend } from "./read-functions.ts";
import { inWords } from "./report.ts";
import type { Translation } from "./translation.ts";
import { relativeSpecifier } from "./ts-text.ts";

/** A Bend library this build ships: where it goes, and its text. */
export type PlacedLibrary = { readonly library: BendLibrary; readonly path: string; readonly text: string };

/** The libraries this build ships, each in its place. Throws {@link BuildError} when a file of the developer's is in one. */
export const placeLibraries = (files: Files, { bendTypes, show }: Plan, types: AppReading["types"], translation: Translation | undefined): readonly PlacedLibrary[] =>
  neededLibraries(types, translation && ((alias) => usesAlias(translation, alias))).map(({ library, because }) => {
    const placed = libraryFile(files, library, bendTypes);
    if ("taken" in placed) throw new BuildError(`${because}, so bend-ts puts its ${basename(placed.path)} at ${show(placed.path)}, but ${placed.taken}; rename or move your file (nothing was written)`);
    return { library, ...placed };
  });

/** Writes a file and notes it as one the build wrote. */
export type Write = (file: string, text: string) => void;

/** Write the Bend types and the libraries beside them. */
export function writeTypes(write: Write, log: (line: string) => void, { bendTypes, typesFile, show }: Plan, types: AppReading["types"], libraries: readonly PlacedLibrary[]): void {
  write(bendTypes, emitBend(types, typesLabel(types, typesFile, bendTypes)));
  log(`    ${types.decls.length} Bend types${types.maps.length ? `, ${types.maps.length} map builder(s)` : ""} -> ${show(bendTypes)}`);
  for (const renamed of types.renames) log(`    renamed: ${renamed}`);
  for (const { path, text } of libraries) write(path, text);
  const shippedWhen = (when: BendLibrary["shipped"]["when"]): readonly PlacedLibrary[] => libraries.filter(({ library }) => library.shipped.when === when);
  for (const { library, path } of shippedWhen("used")) log(`    ${library.about} -> ${show(path)}`);
  const lemmas = shippedWhen("translated");
  if (lemmas.length) log(`    lemmas about ${inWords(lemmas.map(({ library }) => library.about))} -> ${lemmas.map(({ path }) => show(path)).join(", ")}`);
}

/** How the file at `from` imports the types and the libraries. */
export const importsFrom = (from: string, bendTypes: string, libraries: readonly PlacedLibrary[]): TranslationImports =>
  libraries.reduce<TranslationImports>((imports, { library, path }) => ({ ...imports, [library.as]: relativeSpecifier(from, path) }), { types: relativeSpecifier(from, bendTypes), int: undefined, lemmas: undefined });

/** The lemmas the search may rewrite with: those of every library shipped, in the table's order. */
export const lemmaPool = (libraries: readonly PlacedLibrary[]): readonly Lemma[] => libraries.flatMap(({ library, text }) => lemmasOf(text, library.alias));

/** Write the translated module. */
export function writeModule(write: Write, { translation: { module } }: Plan, { defs, sources }: Translation, imports: TranslationImports): void {
  write(module, emitTranslatedModule(defs, sources.map((f) => relativeSpecifier(module, f)).join(", "), imports));
}

/** The statements file with `laws` in it. */
export const statementsOf = (laws: readonly BendLaw[], { translation: paths }: Plan, frontend: Pick<Frontend, "laws">, imports: TranslationImports): string =>
  emitLawStatements(laws, [...new Set(frontend.laws.map((l) => relativeSpecifier(paths.laws, l.file)))].join(", "), relativeSpecifier(paths.laws, paths.module), imports);

/** Stop where the config names Bend files that aren't written yet. The Bend types now exist, so the developer can write them. Throws {@link BuildError}. */
export function stopAtMissing(files: Files, { bendTypes, laws, modules, show }: Plan): void {
  const missing = [...(laws === undefined ? [] : [laws]), ...modules.map((m) => m.bend)].filter((f) => files.read(f) === undefined);
  if (!missing.length) return;
  throw new BuildError(
    `your Bend types are ready in ${show(bendTypes)}; now write ${inWords(missing.map(show))}`,
    [
      "  Bend files still to write, each importing the generated types:",
      ...missing.map((f) => `    ${show(f)}   (${f === laws ? "laws, each followed by its proof" : "the functions to prove and call from TS"}; \`import ${relativeSpecifier(f, bendTypes)} as T\`)`),
    ].join("\n"),
  );
}
