/**
 * Everything a build could have looked at, so that one with nothing changed can be skipped without opening TypeScript. It errs on
 * one side only: a change that doesn't matter runs the build, and one that could matter is never missed.
 *
 * It covers every file of the TypeScript program, the packages' type files too; the package.json of each package those are in; the
 * tsconfig files, with what they extend; the package manager's lock files; the names of all source files in the project's folders,
 * as a new file may hold a new law; every TypeScript source of the app that the tsconfig leaves out, as one may get something to
 * prove; the Bend files, with what they import; and every version and option.
 *
 * {@link proofInputs} is the narrow list beside it: only what the proofs rest on, for `bend-ts check` to name.
 *
 * @module
 */
import { dirname, isAbsolute, join, resolve } from "node:path";
import { bendFilesFrom, digestOf, type Disk, type Files, type InstalledBend } from "@bend-bridge/core/host";
import { CONFIG_FILE } from "./config.ts";
import type { HashOf } from "./file-hashes.ts";
import { filesUnder, isLeftOut, PASSING, sourcesOf } from "./files-under.ts";
import { hashesOf, type Whole } from "./lock.ts";
import type { Plan } from "./plan.ts";
import type { AppReading } from "./read-app.ts";

/** The files as the digest looks at them: the hash of each, and what a folder holds. */
export type Look = { readonly hashOf: HashOf; readonly list: Disk["list"] };

/** The parts of a digest that come from the disk. */
type Seen = readonly unknown[];

/** This package, as a build names it: the runtime module the generated files import, its version, and a digest of its code, which tells two builds of one version apart. */
export type Package = { readonly name: string; readonly version: string; readonly digest: () => Promise<string> };

/** What a build runs with, beside the files: the versions, `runtime` for the name generated files import bend-ts by, `build` for its own code, the seed. */
export type Tools = { readonly bend: string; readonly bendTs: string; readonly runtime: string; readonly build: string; readonly typescript: string; readonly seed: number };

/** The {@link Tools} of a build that uses these. */
export async function toolsOf({ bend, pkg, typescript, seed }: { readonly bend: Pick<InstalledBend, "version">; readonly pkg: Package; readonly typescript: string; readonly seed: number }): Promise<Tools> {
  const [version, build] = await Promise.all([bend.version(), pkg.digest()]);
  return { bend: version, bendTs: pkg.version, runtime: pkg.name, build, typescript, seed };
}

/** Files that decide which packages, types and settings TypeScript finds, in any folder above a source. */
const FOUND_ABOVE = ["package.json", "tsconfig.json", "jsconfig.json", "bun.lock", "bun.lockb", "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock"];

/** A file TypeScript may take into a program by its folder, or that changes which project a source is in. */
const SOURCE = /\.[cm]?[jt]sx?$|^[jt]sconfig.*\.json$/;

/** A folder and every one above it, nearest first. */
const upFrom = (folder: string): readonly string[] => (dirname(folder) === folder ? [folder] : [folder, ...upFrom(dirname(folder))]);

/** Whether a folder's file `name` can change what the build reads, or what it says is left out: a config makes a folder another app. */
const isSource = (name: string): boolean => (SOURCE.test(name) || name === CONFIG_FILE) && !name.startsWith(PASSING);

/** All that `files` and `folders` hold now, and what is above the project, asked side by side. `outputs` are left out: the lock has their hashes. */
export async function lookAt({ hashOf, list }: Look, plan: Plan, { files, folders }: Omit<Whole, "digest">, outputs: readonly string[]): Promise<Seen> {
  const above = [...new Set([plan.root, ...(plan.typesFile === undefined ? [] : [dirname(plan.typesFile)])].flatMap(upFrom))];
  const written = new Set(outputs);
  const [read, foundAbove, ambient, sources] = await Promise.all([
    hashesOf(hashOf, files.map((f) => resolve(plan.root, f)), plan.show),
    hashesOf(hashOf, above.flatMap((folder) => FOUND_ABOVE.map((name) => join(folder, name))), plan.show),
    Promise.all(above.map(async (folder) => (await list(join(folder, "node_modules", "@types")))?.entries.map(({ name }) => plan.show(join(folder, name))) ?? [])),
    Promise.all(folders.map((folder) => filesUnder(list, resolve(plan.root, folder), isSource))),
  ]);
  return [plan.show(plan.configPath), read, foundAbove, ambient.flat().sort(), [...new Set(sources.flat())].filter((f) => !written.has(f)).map(plan.show).sort()];
}

/** The one digest of what {@link lookAt} saw, and of the tools. */
export const wholeDigest = (tools: Tools, seen: Seen): string => digestOf([tools, ...seen]);

/** The files a build finds from the config, beside those TypeScript reads: the developer's Bend files, and the tsconfig files the app is set up by. */
export type Found = { readonly bend: readonly string[]; readonly tsconfigs: Tsconfigs };

/** What the build that read `app` finds. */
export const foundBy = (files: Pick<Files, "read">, plan: Plan, { program: { config } }: Pick<AppReading, "program">): Found => ({ bend: bendInputs(files, plan), tsconfigs: tsconfigsOf(files, config) });

/**
 * What the build that read `app` depends on. `look` must see each file as that build read it. `outputs` are the files the build
 * writes. Undefined when a tsconfig extends one bend-ts can't find or read, as that one could change unseen.
 */
export async function wholeOf(look: Look, plan: Plan, tools: Tools, { sources, program: { files } }: Pick<AppReading, "sources" | "program">, { bend, tsconfigs }: Found, outputs: readonly string[]): Promise<Whole | undefined> {
  if (!tsconfigs.isComplete) return undefined;
  const written = new Set(outputs);
  const program = files.filter((f) => !written.has(f));
  const proven = plan.prove.filter(({ kind }) => kind === "folder").map(({ path }) => path);
  const own = (await sourcesOf(look.list, plan)).filter((f) => !written.has(f));
  const folders = [...new Set([plan.root, ...proven, ...tsconfigs.folders, ...program.filter((f) => !isPackaged(f)).map((f) => dirname(f))])];
  const inputs = {
    files: [...new Set([plan.configPath, ...sources, ...program, ...own, ...packagesOf(program), ...tsconfigs.files, ...bend.filter((f) => !written.has(f))].map(plan.show))].sort(),
    folders: folders.filter((folder) => !folders.some((other) => other !== folder && isUnder(folder, other))).map(plan.show).sort(),
  };
  return { ...inputs, digest: wholeDigest(tools, await lookAt(look, plan, inputs, outputs)) };
}

/** Every input the proofs rest on: the config, the tsconfig files, the types, every file of the app and of its packages the types, functions and laws depend on, the developer's Bend files with what they import, and their own proofs when there are any. */
export function proofInputs(files: Pick<Files, "read">, plan: Plan, app: AppReading, { bend, tsconfigs }: Found, outputs: readonly string[]): readonly string[] {
  const isTranslated = app.frontend.targets.length > 0 || app.frontend.lawExports.length > 0;
  const written = new Set(outputs);
  const own = bend.filter((f) => !written.has(f) && (f !== plan.translation.proofs || (isTranslated && files.read(f) !== undefined)));
  return [plan.configPath, ...tsconfigs.files, ...(plan.typesFile === undefined ? [] : [plan.typesFile]), ...own, ...app.sources, ...app.packageFiles];
}

/** Whether a walk of `parent` reaches `folder`. */
const isUnder = (folder: string, parent: string): boolean => {
  const rest = folder.startsWith(`${parent}/`) || folder.startsWith(`${parent}\\`) ? folder.slice(parent.length + 1).split(/[\\/]/) : undefined;
  return rest !== undefined && !rest.some(isLeftOut);
};

const isPackaged = (file: string): boolean => /[\\/]node_modules[\\/]/.test(file);

/** The package.json of each installed package `files` are in: it says which of the package's files an import gives. */
const packagesOf = (files: readonly string[]): readonly string[] =>
  [...new Set(files.flatMap((f) => /^.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+(?=[\\/])/.exec(f)?.[0] ?? []))].map((folder) => join(folder, "package.json"));

/** The developer's own Bend files, with every file they import. The proofs file is there even when it is missing, as adding it matters. */
const bendInputs = (files: Pick<Files, "read">, { laws, modules, translation }: Plan): readonly string[] =>
  [...new Set([...(laws === undefined ? [] : [laws]), ...modules.map((m) => m.bend), translation.proofs].flatMap((f) => [f, ...bendFilesFrom(files, f).keys()]))];

// --- tsconfig ------------------------------------------------------------------

/** JSON with comments and trailing commas, as tsconfig files have them; undefined when it isn't that. */
function jsonWithComments(text: string): unknown {
  const inStrings = /("(?:\\.|[^"\\])*")|\/\/[^\n\r]*|\/\*[\s\S]*?\*\//g;
  const plain = text.replace(/^\uFEFF/, "").replace(inStrings, (_, string: string | undefined) => string ?? " ");
  try {
    return JSON.parse(plain.replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, string: string | undefined) => string ?? ""));
  } catch {
    return undefined;
  }
}

const textsIn = (x: unknown): readonly string[] => (typeof x === "string" ? [x] : Array.isArray(x) ? x.filter((v) => typeof v === "string") : []);

/** The file a tsconfig in `folder` means by `extends: name`. */
function extended(read: Files["read"], folder: string, name: string): string | undefined {
  const bases = /^\.\.?([\\/]|$)/.test(name) || isAbsolute(name) ? [resolve(folder, name)] : upFrom(folder).map((f) => join(f, "node_modules", name));
  return bases.flatMap((base) => [base, `${base}.json`, join(base, "tsconfig.json")]).find((f) => read(f) !== undefined);
}

/** The tsconfig files a program is set up by, the folders they take sources from, and whether every one of them was found and read. */
type Tsconfigs = { readonly files: readonly string[]; readonly folders: readonly string[]; readonly isComplete: boolean };

/** The tsconfig files the app's TypeScript was set up by: the one it opened, and every one that extends or refers to, at any depth. */
const tsconfigsOf = ({ read }: Pick<Files, "read">, config: string | undefined): Tsconfigs =>
  config === undefined ? { files: [], folders: [], isComplete: true } : tsconfigsFrom(read, config);

/** What one tsconfig says of where sources come from. */
type Tsconfig = { readonly extends?: unknown; readonly include?: unknown; readonly files?: unknown; readonly references?: unknown; readonly compilerOptions?: unknown };

const readTsconfig = (read: Files["read"], file: string): Tsconfig | undefined => {
  const config = jsonWithComments(read(file) ?? "");
  return typeof config === "object" && config !== null ? config : undefined;
};

/** The tsconfig files that the one in `folder` extends and refers to; undefined for each that can't be found. */
function linkedFrom(read: Files["read"], folder: string, config: Tsconfig): readonly (string | undefined)[] {
  const bases = textsIn(config.extends).map((name) => extended(read, folder, name));
  const references = (Array.isArray(config.references) ? config.references : []).map((reference: unknown) => {
    const path = typeof reference === "object" && reference !== null && "path" in reference && typeof reference.path === "string" ? resolve(folder, reference.path) : undefined;
    return path === undefined ? undefined : [path, join(path, "tsconfig.json")].find((f) => read(f) !== undefined);
  });
  return [...bases, ...references];
}

/** The folders the tsconfig in `folder` takes sources and ambient types from. `project` is the folder of the one TypeScript opened, which `${configDir}` stands for. */
function foldersOf(folder: string, project: string, { include, files, compilerOptions }: Tsconfig): readonly string[] {
  const at = (path: string): string => resolve(folder, path.replace("${configDir}", project));
  const typeRoots = typeof compilerOptions === "object" && compilerOptions !== null && "typeRoots" in compilerOptions ? textsIn(compilerOptions.typeRoots) : [];
  return [...textsIn(include).map((pattern) => includedFrom(at, pattern)), ...textsIn(files).map((name) => dirname(at(name))), ...typeRoots.map(at)];
}

/** The folder an `include` pattern starts from: what comes before its first wildcard, without a file's name. */
function includedFrom(at: (path: string) => string, pattern: string): string {
  const fixed = /^[^*?]*(?=[\\/][^\\/]*[*?])/.exec(pattern)?.[0];
  if (fixed !== undefined) return at(`${fixed}/`);
  if (/[*?]/.test(pattern)) return at(".");
  return SOURCE.test(pattern) ? dirname(at(pattern)) : at(pattern);
}

/** Every tsconfig that `first` extends or refers to, at any depth, itself included. */
function tsconfigsFrom(read: Files["read"], first: string): Tsconfigs {
  const project = dirname(first);
  const folders: string[] = [];
  const seen = new Set<string>();
  const queue = [first];
  let isComplete = true;
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    const config = readTsconfig(read, file);
    if (!config) {
      isComplete = false;
      continue;
    }
    const linked = linkedFrom(read, dirname(file), config);
    const found = linked.filter((f) => f !== undefined);
    isComplete &&= found.length === linked.length;
    queue.push(...found);
    folders.push(...foldersOf(dirname(file), project, config));
  }
  // One that names no sources takes every one under its folder.
  return { files: [...seen], folders: folders.length ? folders : [project], isComplete };
}
