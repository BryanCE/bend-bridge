/**
 * The plan step: every path a build reads or writes, worked out from the config alone, and the checks that no output lands on an
 * input, on another output or on a file of the developer's.
 *
 * @module
 */
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import type { TypeSet } from "@bend-bridge/core";
import { isOurs, TRANSLATED_MARK, type Files } from "@bend-bridge/core/host";
import { BuildError } from "./build-error.ts";
import { GENERATED_FOLDER, type Config } from "./config.ts";
import { proveEntries, type ProveEntry } from "./select.ts";
import { specifierProblem } from "./ts-text.ts";

/** Where a translation's files go, from the Bend types file, the codecs file and the config's `proofs`. */
export type TranslationPaths = {
  /** The translated Bend module, beside the Bend types (Bend import names allow no dots). */
  readonly module: string;
  /** The law statements, open. */
  readonly laws: string;
  /** The proofs bend-ts found. */
  readonly found: string;
  /** The developer's own proofs (the config's `proofs`), for laws the search can't prove. Optional; bend-ts never writes it. */
  readonly proofs: string;
  /** What the gate checks: it imports the found proofs and the developer's own. */
  readonly entry: string;
  /** The compiled module and its bindings, beside the codecs, without extension. */
  readonly out: string;
};

const translationPaths = (bendTypes: string, codecs: string, proofs: string): TranslationPaths => ({
  module: join(dirname(bendTypes), "proven-ts.bend"),
  laws: join(dirname(bendTypes), "laws-ts.bend"),
  found: join(dirname(bendTypes), "proofs-ts.bend"),
  proofs,
  entry: join(dirname(bendTypes), "check-ts.bend"),
  out: join(dirname(codecs), "proven"),
});

/** The three files a compiled Bend module gives the app. */
export type CompiledFiles = { readonly mjs: string; readonly dts: string; readonly gen: string };

/** A Bend module of the developer's: its path as the config has it, its file, and what it compiles to. */
export type PlannedModule = CompiledFiles & { readonly named: string; readonly bend: string; readonly out: string };

/** Where everything in a build is. Paths are absolute. */
export type Plan = {
  readonly config: Config;
  readonly configPath: string;
  /** The config's folder, which every message shows paths from. */
  readonly root: string;
  readonly show: (file: string) => string;
  /** The app's types file, when the config names one. */
  readonly typesFile: string | undefined;
  readonly bendTypes: string;
  readonly codecs: string;
  /** The hand-written laws file, when the config names one. */
  readonly laws: string | undefined;
  readonly modules: readonly PlannedModule[];
  readonly prove: readonly ProveEntry[];
  /** Where the translation's files go, when there is one. */
  readonly translation: TranslationPaths;
  /** Both are beside the config and named after it, so two configs in one folder share neither. */
  readonly report: string;
  readonly lock: string;
};

/** Every folder a build writes in, for a moment or to stay. */
export const foldersWritten = ({ root, bendTypes, codecs, laws, modules }: Plan): readonly string[] =>
  [...new Set([root, ...[bendTypes, codecs, ...(laws === undefined ? [] : [laws]), ...modules.flatMap((m) => [m.bend, m.out])].map((path) => dirname(path))])];

/** What `out`, a path without extension, compiles to. */
export const compiledFiles = (out: string): CompiledFiles => ({ mjs: `${out}.mjs`, dts: `${out}.d.mts`, gen: `${out}.gen.ts` });

/** The plan for `config`. Throws {@link BuildError} for an output path no generated file can import, or a "prove" pattern that is wrong. */
export function planOf(config: Config, configPath: string): Plan {
  const root = dirname(configPath);
  const at = (path: string): string => resolve(root, path);
  const refuse = (problem: string): never => {
    throw new BuildError(`${problem} (in ${basename(configPath)}; nothing was written)`);
  };
  const badPath = [config.codecs, ...config.modules.map((m) => m.out)].map(specifierProblem).find((problem) => problem !== undefined);
  if (badPath) return refuse(badPath);
  const selected = proveEntries(config.prove, root);
  if ("problem" in selected) return refuse(selected.problem);
  const [bendTypes, codecs] = [at(config.bendTypes), at(config.codecs)];
  const name = basename(configPath, ".json");
  return {
    config,
    configPath,
    root,
    show: (file) => relative(root, file).replace(/\\/g, "/") || ".",
    typesFile: config.types === undefined ? undefined : at(config.types),
    bendTypes,
    codecs,
    laws: config.laws === undefined ? undefined : at(config.laws),
    modules: config.modules.map((m) => ({ named: m.bend, bend: at(m.bend), out: at(m.out), ...compiledFiles(at(m.out)) })),
    prove: selected.entries,
    translation: translationPaths(bendTypes, codecs, at(config.proofs)),
    report: join(root, `${name}.report.json`),
    lock: join(root, `${name}.lock.json`),
  };
}

/** Where the compiled Map builders go. Bend compiles a module's own defs only, so those in the types file get a module of their own. Undefined for types with no map. */
export const buildersOf = ({ bendTypes, codecs }: Plan, types: TypeSet): Pick<CompiledFiles, "mjs" | "dts"> | undefined =>
  types.maps.length ? compiledFiles(join(dirname(codecs), basename(bendTypes, ".bend"))) : undefined;

/** A file and what a message calls it. */
type Named = readonly [file: string, what: string];

/** The Bend files a translation writes. */
const translatedBend = ({ module, laws, found, entry }: TranslationPaths): readonly Named[] => [
  [module, "the translated Bend module"],
  [laws, "the translated laws"],
  [found, "the proofs bend-ts found"],
  [entry, "the entry that checks every proof"],
];

/** Every file the build will write. `libraries` are the files of the Bend libraries it ships. */
function outputsOf(plan: Plan, types: TypeSet, libraries: readonly string[], isTranslated: boolean): readonly Named[] {
  const builders = buildersOf(plan, types);
  const own = compiledFiles(plan.translation.out);
  return [
    [plan.bendTypes, "the Bend types (bendTypes)"],
    ...libraries.map((path): Named => [path, `${basename(path)}, beside the Bend types`]),
    ...(isTranslated ? translatedBend(plan.translation) : []),
    ...(builders ? [[builders.mjs, "the Map builders (beside codecs)"], [builders.dts, "the Map builders' declarations"]] satisfies Named[] : []),
    [plan.codecs, "the codecs (codecs)"],
    ...plan.modules.flatMap((m): Named[] => [[m.mjs, `${m.named}'s compiled module (out)`], [m.dts, `${m.named}'s declarations (out)`], [m.gen, `${m.named}'s bindings (out)`]]),
    ...(isTranslated ? [[own.mjs, "the translation's compiled module"], [own.dts, "the translation's declarations"], [own.gen, "the translation's bindings"], [plan.report, `the report (${basename(plan.report)})`]] satisfies Named[] : []),
    [plan.lock, `the lock (${basename(plan.lock)})`],
  ];
}

/** Every file the build reads. The sources come first: a file that is also one of the config's paths goes by that name. */
const inputsOf = (plan: Plan, sources: readonly string[], isTranslated: boolean): readonly Named[] => [
  ...sources.map((f): Named => [f, `your source ${plan.show(f)}`]),
  [plan.configPath, `the config (${basename(plan.configPath)})`],
  ...(plan.typesFile === undefined ? [] : [[plan.typesFile, "your TS types (types)"]] satisfies Named[]),
  ...(plan.laws === undefined ? [] : [[plan.laws, "the laws (laws)"]] satisfies Named[]),
  ...plan.modules.map((m): Named => [m.bend, `the Bend module ${m.named}`]),
  ...(isTranslated ? [[plan.translation.proofs, "your proofs of the TS laws (proofs)"]] satisfies Named[] : []),
];

/** The first output written twice, or over an input, as a message; undefined when every file is distinct. */
function collisionIn(identity: Files["identity"], outputs: readonly Named[], inputs: readonly Named[], show: Plan["show"]): string | undefined {
  const inputAt = new Map(inputs.map(([f, what]) => [identity(f), what]));
  const outputAt = new Map<string, string>();
  for (const [f, what] of outputs) {
    const id = identity(f);
    const input = inputAt.get(id);
    if (input) return `${show(f)} would be written as ${what}, but it is ${input}`;
    const other = outputAt.get(id);
    if (other) return `${other} and ${what} would both be written to ${show(f)}`;
    outputAt.set(id, what);
  }
  return undefined;
}

/** What a build is about to write, and from what: the types, whether there is a translation, the app's sources, and the libraries' files. */
export type Writing = { readonly types: TypeSet; readonly isTranslated: boolean; readonly sources: readonly string[]; readonly libraries: readonly string[] };

/** Every file the build will write, each with a place of its own. It writes nothing. Throws {@link BuildError}. */
export function claimOutputs(files: Files, plan: Plan, { types, isTranslated, sources, libraries }: Writing): readonly string[] {
  const outputs = outputsOf(plan, types, libraries, isTranslated);
  const inputs = inputsOf(plan, sources, isTranslated);
  const collision = collisionIn(files.identity, outputs, inputs, plan.show);
  if (collision) throw new BuildError(`${collision}; give them different paths in ${basename(plan.configPath)} (nothing was written)`);
  const taken = (isTranslated ? translatedBend(plan.translation) : []).find(([f]) => !isOurs(files, f, TRANSLATED_MARK));
  if (taken) throw new BuildError(`bend-ts writes ${taken[1]} to ${plan.show(taken[0])}, but a file of your own is there; rename or move it (nothing was written)`);
  return outputs.map(([f]) => f);
}

/**
 * Keep a new {@link GENERATED_FOLDER} out of git. Only the build that first generates into it does this, so a developer who deletes the
 * .gitignore to commit the files keeps it deleted; and a folder that also holds an input is left alone, because ignoring it would hide
 * the developer's file. `outputs` are what {@link claimOutputs} gave.
 */
export function ignoreGenerated(files: Files, plan: Plan, { isTranslated, sources }: Pick<Writing, "isTranslated" | "sources">, outputs: readonly string[]): void {
  const folder = join(plan.root, GENERATED_FOLDER);
  const isInside = (f: string): boolean => f.startsWith(folder + sep);
  const generated = outputs.filter(isInside);
  const ignore = join(folder, ".gitignore");
  if (generated.length && !inputsOf(plan, sources, isTranslated).some(([f]) => isInside(f)) && [ignore, ...generated].every((f) => files.read(f) === undefined)) files.write(ignore, "*\n");
}
