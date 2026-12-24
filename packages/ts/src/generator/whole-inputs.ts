/**
 * Everything a build could have looked at, so that one with nothing changed can be skipped without opening TypeScript. It errs on
 * one side only: a change that doesn't matter runs the build, and one that could matter is never missed.
 *
 * It covers every file of the TypeScript program, the packages' type files too; the package.json of each package those are in; the
 * tsconfig files, with what they extend; the package manager's lock files; the names of all source files in the project's folders,
 * as a new file may hold a new law; the Bend files, with what they import; and every version and option.
 *
 * @module
 */
import { dirname, isAbsolute, join, resolve } from "node:path";
import { bendFilesFrom, digestOf, type Files, type FolderEntry } from "@bend-bridge/core";
import { hashesOf, type Whole } from "./lock.ts";
import type { Plan } from "./plan.ts";
import type { AppReading } from "./read-app.ts";

/** The disk, as the digest reads it. `list` gives what a folder holds, nothing for one that isn't there. */
export type Disk = { readonly files: Pick<Files, "read" | "identity">; readonly list: (folder: string) => readonly FolderEntry[] };

/** What a build runs with, beside the files: the versions, `build` for bend-ts's own code, the seed. */
export type Tools = { readonly bend: string; readonly bendTs: string; readonly build: string; readonly typescript: string; readonly seed: number };

/** Files that decide which packages, types and settings TypeScript finds, in any folder above a source. */
const FOUND_ABOVE = ["package.json", "tsconfig.json", "jsconfig.json", "bun.lock", "bun.lockb", "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock"];

/** A file TypeScript may take into a program by its folder, or that changes which project a source is in. */
const SOURCE = /\.[cm]?[jt]sx?$|^[jt]sconfig.*\.json$/;

/** The start of the name of each file bend-ts writes for a moment and removes. */
const PASSING = ".bend-ts-";

/** A folder and every one above it, nearest first. */
const upFrom = (folder: string): readonly string[] => (dirname(folder) === folder ? [folder] : [folder, ...upFrom(dirname(folder))]);

/** Every source file under `folder`, at any depth. Packages and hidden folders are left out, as TypeScript leaves them out. */
function sourcesUnder({ files, list }: Disk, folder: string): readonly string[] {
  const seen = new Set<string>();
  const visit = (at: string): readonly string[] => {
    // A link can lead back to a folder above it.
    const id = files.identity(at);
    if (seen.has(id)) return [];
    seen.add(id);
    return list(at).flatMap(({ name, kind }) => {
      if (kind === "folder") return name === "node_modules" || name.startsWith(".") ? [] : visit(join(at, name));
      return SOURCE.test(name) && !name.startsWith(PASSING) ? [join(at, name)] : [];
    });
  };
  return visit(folder);
}

/** One digest of all that `files` and `folders` hold, of what is above the project, and of the tools. `outputs` are left out: the lock has their hashes. */
function digestOn(disk: Disk, plan: Plan, tools: Tools, { files, folders }: Omit<Whole, "digest">, outputs: ReadonlySet<string>): string {
  const above = [...new Set([plan.root, ...(plan.typesFile === undefined ? [] : [dirname(plan.typesFile)])].flatMap(upFrom))];
  const { read } = disk.files;
  return digestOf([
    tools,
    plan.show(plan.configPath),
    hashesOf(read, files.map((f) => resolve(plan.root, f)), plan.show),
    hashesOf(read, above.flatMap((folder) => FOUND_ABOVE.map((name) => join(folder, name))), plan.show),
    above.flatMap((folder) => disk.list(join(folder, "node_modules", "@types")).map(({ name }) => plan.show(join(folder, name)))).sort(),
    [...new Set(folders.flatMap((folder) => sourcesUnder(disk, resolve(plan.root, folder))))].filter((f) => !outputs.has(f)).map(plan.show).sort(),
  ]);
}

/** Whether `last` was a build of this same config from exactly what is there now. Its outputs aren't looked at. */
export const isSameWhole = (disk: Disk, plan: Plan, tools: Tools, last: Whole, outputs: readonly string[]): boolean =>
  digestOn(disk, plan, tools, last, new Set(outputs)) === last.digest;

/**
 * What the build that read `app` depends on. `disk` must read each file as the app's TypeScript did. `outputs` are the files the
 * build writes. Undefined when a tsconfig extends one bend-ts can't find or read, as that one could change unseen.
 */
export function wholeOf(disk: Disk, plan: Plan, tools: Tools, app: AppReading, outputs: readonly string[]): Whole | undefined {
  const { read } = disk.files;
  const configs = app.program.config === undefined ? { files: [], folders: [] } : tsconfigsFrom(read, app.program.config);
  if (!configs) return undefined;
  const written = new Set(outputs);
  const program = app.program.files.filter((f) => !written.has(f));
  const folders = [...new Set([plan.root, ...configs.folders, ...program.filter((f) => !isPackaged(f)).map((f) => dirname(f))])];
  const inputs = {
    files: [...new Set([plan.configPath, ...app.sources, ...program, ...packagesOf(program), ...configs.files, ...bendInputs(disk.files, plan).filter((f) => !written.has(f))])].map(plan.show).sort(),
    folders: folders.filter((folder) => !folders.some((other) => other !== folder && isUnder(folder, other))).map(plan.show).sort(),
  };
  return { ...inputs, digest: digestOn(disk, plan, tools, inputs, written) };
}

/** Whether a walk of `parent` reaches `folder`. */
const isUnder = (folder: string, parent: string): boolean => {
  const rest = folder.startsWith(`${parent}/`) || folder.startsWith(`${parent}\\`) ? folder.slice(parent.length + 1).split(/[\\/]/) : undefined;
  return rest !== undefined && !rest.some((name) => name === "node_modules" || name.startsWith("."));
};

const isPackaged = (file: string): boolean => /[\\/]node_modules[\\/]/.test(file);

/** The package.json of each installed package `files` are in: it says which of the package's files an import gives. */
const packagesOf = (files: readonly string[]): readonly string[] =>
  [...new Set(files.flatMap((f) => /^.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+(?=[\\/])/.exec(f)?.[0] ?? []))].map((folder) => join(folder, "package.json"));

/** The developer's own Bend files, with every file they import. The proofs file is there even when it is missing, as adding it matters. */
export const bendInputs = (files: Pick<Files, "read">, { laws, modules, translation }: Plan): readonly string[] =>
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

/** What one tsconfig says of where sources come from. */
type Tsconfig = { readonly extends?: unknown; readonly include?: unknown; readonly files?: unknown; readonly references?: unknown; readonly compilerOptions?: unknown };

const readTsconfig = (read: Files["read"], file: string): Tsconfig | undefined => {
  const config = jsonWithComments(read(file) ?? "");
  return typeof config === "object" && config !== null ? config : undefined;
};

/** The tsconfig files that the one in `folder` extends and refers to; undefined when one can't be found. */
function linkedFrom(read: Files["read"], folder: string, config: Tsconfig): readonly string[] | undefined {
  const bases = textsIn(config.extends).map((name) => extended(read, folder, name));
  const references = (Array.isArray(config.references) ? config.references : []).map((reference: unknown) => {
    const path = typeof reference === "object" && reference !== null && "path" in reference && typeof reference.path === "string" ? resolve(folder, reference.path) : undefined;
    return path === undefined ? undefined : [path, join(path, "tsconfig.json")].find((f) => read(f) !== undefined);
  });
  const linked = [...bases, ...references];
  return linked.every((f) => f !== undefined) ? linked : undefined;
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

/** Every tsconfig that `first` extends or refers to, at any depth, itself included, and the folders they take sources from; undefined when one can't be found or read. */
function tsconfigsFrom(read: Files["read"], first: string): { readonly files: readonly string[]; readonly folders: readonly string[] } | undefined {
  const project = dirname(first);
  const folders: string[] = [];
  const seen = new Set<string>();
  const queue = [first];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    const config = readTsconfig(read, file);
    const linked = config && linkedFrom(read, dirname(file), config);
    if (!linked) return undefined;
    queue.push(...linked);
    folders.push(...foldersOf(dirname(file), project, config));
  }
  // One that names no sources takes every one under its folder.
  return { files: [...seen], folders: folders.length ? folders : [project] };
}
