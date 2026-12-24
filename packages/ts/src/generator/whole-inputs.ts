/**
 * Everything a build could have looked at, so that one with nothing changed can be skipped without opening TypeScript. It errs on
 * one side only: a change that doesn't matter runs the build, and one that could matter is never missed.
 *
 * It covers all that TypeScript asked of the disk (`asked.ts`): each text it read, each name it looked for with where a link leads,
 * found or not, and the sources in each folder it listed, as a new file may hold a new law. Beside those it covers every TypeScript
 * source of the app that the tsconfig leaves out, as one may get something to prove; the package manager's lock files; the Bend files,
 * with what they import; and every version and option.
 *
 * {@link proofInputs} is the narrow list beside it: only what the proofs rest on, for `bend-ts check` to name.
 *
 * @module
 */
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { digestOf, filesBehind, PASSING, type Disk, type Files, type InstalledBend } from "@bend-bridge/core/host";
import type { Asked } from "./asked.ts";
import { CONFIG_FILE } from "./config.ts";
import type { HashOf } from "./file-hashes.ts";
import { filesUnder, isLeftOut, sourcesOf } from "./files-under.ts";
import { hashesOf, type Whole } from "./lock.ts";
import type { Plan } from "./plan.ts";
import type { AppReading } from "./read-app.ts";

/** The files as the digest looks at them: the hash of each, what a folder holds, and where a link leads. */
export type Look = { readonly hashOf: HashOf } & Pick<Disk, "list" | "named" | "realOf">;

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

/** The files that say which version of each package is installed, in any folder above a source. */
const PACKAGE_LOCKS = ["bun.lock", "bun.lockb", "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock"];

/** A file TypeScript may take into a program by its folder, or that changes which project a source is in. */
const SOURCE = /\.[cm]?[jt]sx?$|^[jt]sconfig.*\.json$/;

/** A folder and every one above it, nearest first. */
const upFrom = (folder: string): readonly string[] => (dirname(folder) === folder ? [folder] : [folder, ...upFrom(dirname(folder))]);

/** Whether a folder's file `name` can change what the build reads, or what it says is left out: a config makes a folder another app. */
const isSource = (name: string): boolean => (SOURCE.test(name) || name === CONFIG_FILE) && !name.startsWith(PASSING);

/** Whether `path`, one from the project's folder, is with the installed packages. */
const isPackaged = (path: string): boolean => path.split(/[\\/]/).includes("node_modules");

/** A name looked for that is there: its path, and what it is, with where it leads for a link. */
type There = { readonly path: string; readonly is: readonly string[] };

/**
 * Each name in `looked` that is there now. A folder that the one above it hasn't got isn't asked about. A link leads to a path from the
 * project's own folder, past every link, so a project in another place gives the same.
 */
async function thereNow({ named, realOf }: Pick<Look, "named" | "realOf">, root: string, looked: Whole["looked"]): Promise<readonly There[]> {
  const home = realOf(root);
  const names = new Map(Object.entries(looked).map(([folder, held]) => [resolve(root, folder), held]));
  const asked = new Map<string, ReturnType<typeof named>>();
  const ask = async (folder: string): ReturnType<typeof named> => {
    const above = dirname(folder);
    const isGone = names.get(above)?.includes(basename(folder)) === true && !(await inside(above)).has(basename(folder));
    return isGone ? new Map() : named(folder, names.get(folder) ?? []);
  };
  const inside = (folder: string): ReturnType<typeof named> => {
    const there = asked.get(folder) ?? ask(folder);
    asked.set(folder, there);
    return there;
  };
  const inFolder = async (folder: string): Promise<readonly There[]> => {
    const there = [...await inside(folder)].sort(([a], [b]) => (a < b ? -1 : 1));
    return Promise.all(there.map(async ([name, kind]) => {
      const path = join(folder, name);
      if (kind !== "link") return { path, is: [kind] };
      const to = await realOf(path);
      return { path, is: [kind, ...(to === undefined ? [] : [relative((await home) ?? root, to)])] };
    }));
  };
  return (await Promise.all([...names.keys()].map(inFolder))).flat();
}

/** What the folder at `path` gives a program: the sources under it, or the packages in it when it is a folder of those. */
const heldIn = async (list: Look["list"], root: string, path: string): Promise<readonly string[]> =>
  isPackaged(path) ? ((await list(resolve(root, path)))?.entries ?? []).map(({ name }) => join(resolve(root, path), name)) : filesUnder(list, resolve(root, path), isSource);

/** All that `files`, `folders` and `looked` give now, and what is above the project, asked side by side. `outputs` are left out: the lock has their hashes. */
async function lookedAt(look: Look, plan: Plan, { files, folders, looked }: Omit<Whole, "digest">, outputs: readonly string[]): Promise<{ readonly seen: Seen; readonly there: readonly There[] }> {
  const { root, show, typesFile, configPath } = plan;
  const above = [...new Set([root, ...(typesFile === undefined ? [] : [dirname(typesFile)])].flatMap(upFrom))];
  const written = new Set(outputs);
  const [texts, locks, there, held] = await Promise.all([
    hashesOf(look.hashOf, files.map((f) => resolve(root, f)), show),
    hashesOf(look.hashOf, above.flatMap((folder) => PACKAGE_LOCKS.map((name) => join(folder, name))), show),
    thereNow(look, root, looked),
    Promise.all(folders.map((folder) => heldIn(look.list, root, folder))),
  ]);
  const sources = [...new Set(held.flat())].filter((f) => !written.has(f)).map(show).sort();
  return { seen: [show(configPath), texts, locks, there.map(({ path, is }) => [show(path), ...is]), sources], there };
}

/** All that the build which recorded `whole` could have looked at, as it is now. */
export const lookAt = async (look: Look, plan: Plan, whole: Omit<Whole, "digest">, outputs: readonly string[]): Promise<Seen> => (await lookedAt(look, plan, whole, outputs)).seen;

/** The one digest of what {@link lookAt} saw, and of the tools. */
export const wholeDigest = (tools: Tools, seen: Seen): string => digestOf([tools, ...seen]);

/** `paths` by the folder each is in, with every folder on the way: one of them may be a link. The folders above the project aren't on it, nor is what is in `left`. */
function byFolder({ root, show }: Plan, paths: Iterable<string>, left: ReadonlySet<string>): Whole["looked"] {
  const above = new Set(upFrom(root));
  const names = new Map<string, Set<string>>();
  const add = (path: string): void => {
    const folder = dirname(path);
    if (folder === path || above.has(path) || left.has(path)) return;
    const known = names.get(folder) ?? new Set();
    if (known.has(basename(path))) return;
    names.set(folder, known.add(basename(path)));
    add(folder);
  };
  for (const path of paths) add(path);
  return Object.fromEntries([...names].map(([folder, held]) => [show(folder), [...held].sort()] as const).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** What a build that read `app` was given: the developer's Bend files ({@link bendInputs}), the files it writes, and when it started reading by the disk's clock, where that is known. */
export type Reading = { readonly bend: readonly string[]; readonly outputs: readonly string[]; readonly since: number | undefined };

/**
 * What the build that read `app` depends on, asked before it writes anything. `look` must see each file as that build read it. Where
 * something changed since it started reading, TypeScript may have seen it before or after, so there is only why the next build can't
 * be skipped, as text.
 */
export async function wholeOf(look: Look & Pick<Disk, "changedAt">, plan: Plan, tools: Tools, { program: { files: program, asked } }: Pick<AppReading, "program">, { bend, outputs, since }: Reading): Promise<Whole | string> {
  const { root, show } = plan;
  if (since === undefined) return "the disk doesn't say when its files change";
  if (!asked.read.length) return "TypeScript doesn't say what it reads";
  const read = [...asked.read, ...program.filter((f) => isAbsolute(f)).map((f) => resolve(f))];
  const written = new Set(outputs);
  // A folder this build will make isn't one the next build finds changed.
  const homes = [...new Set(outputs.flatMap((f) => upFrom(dirname(f))))];
  const made = (await Promise.all(homes.map(async (folder) => ((await look.changedAt(folder)) === undefined ? [folder] : [])))).flat();
  const own = await sourcesOf(look.list, plan);
  const proven = plan.prove.filter(({ kind }) => kind === "folder").map(({ path }) => path);
  const folders = [...new Set([root, ...proven, ...asked.listed])];
  const inputs = {
    files: [...new Set([plan.configPath, ...read, ...own, ...bend])].filter((f) => !written.has(f)).map(show).sort(),
    folders: folders.filter((folder) => !folders.some((other) => other !== folder && isUnder(folder, other))).map(show).sort(),
    looked: byFolder(plan, [...read, ...asked.listed, ...asked.looked, ...bend], new Set([...outputs, ...made])),
  };
  const { seen, there } = await lookedAt(look, plan, inputs, outputs);
  const changed = await Promise.all([root, ...folders, ...there.map(({ path }) => path)].map(async (path) => (((await look.changedAt(path)) ?? 0) > since ? path : undefined)));
  const first = changed.find((path) => path !== undefined);
  return first === undefined ? { ...inputs, digest: wholeDigest(tools, seen) } : `${first === root ? "the project's folder" : show(first)} changed while this build read your project`;
}

/** The tsconfig files TypeScript set the program up by. Of what it reads, only those are neither in the program nor a package.json. */
function tsconfigsOf({ files, asked }: { readonly files: readonly string[]; readonly asked: Asked }): readonly string[] {
  const program = new Set(files.map((f) => resolve(f)));
  return asked.read.filter((f) => !program.has(f) && basename(f) !== "package.json");
}

/** Every input the proofs rest on: the config, the tsconfig files, the types, every file of the app and of its packages the types, functions and laws depend on, the developer's Bend files with what they import, and their own proofs when there are any. */
export function proofInputs(files: Pick<Files, "read">, plan: Plan, app: AppReading, { bend, outputs }: Pick<Reading, "bend" | "outputs">): readonly string[] {
  const isTranslated = app.frontend.targets.length > 0 || app.frontend.lawExports.length > 0;
  const written = new Set(outputs);
  const own = bend.filter((f) => f !== plan.translation.proofs || (isTranslated && files.read(f) !== undefined));
  return [plan.configPath, ...(plan.typesFile === undefined ? [] : [plan.typesFile]), ...app.sources, ...app.packageFiles, ...[...tsconfigsOf(app.program), ...own].filter((f) => !written.has(f))];
}

/** Whether a walk of `parent` reaches `folder`. */
const isUnder = (folder: string, parent: string): boolean => {
  const rest = folder.startsWith(`${parent}/`) || folder.startsWith(`${parent}\\`) ? folder.slice(parent.length + 1).split(/[\\/]/) : undefined;
  return rest !== undefined && !rest.some(isLeftOut);
};

/** The developer's own Bend files, with every file they import. The proofs file is there even when it is missing, as adding it matters. */
export const bendInputs = (files: Pick<Files, "read" | "real">, { laws, modules, translation }: Plan): readonly string[] =>
  [...new Set([...(laws === undefined ? [] : [laws]), ...modules.map((m) => m.bend), translation.proofs].flatMap((f) => [f, ...filesBehind(files, f).keys()]))];
