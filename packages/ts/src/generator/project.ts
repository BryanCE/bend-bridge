/**
 * The composition root of a build on this machine: the real disk, the `bend` binary
 * and the project's own TypeScript, built once from the environment and handed to
 * {@link build}. The CLI runs it; so can your own scripts.
 *
 * @module
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { digestOf, nodeBend, nodeDisk, nodeFiles, type Disk, type Files } from "@bend-bridge/core/host";
import { BuildError } from "./build-error.ts";
import { build, checkBuild, type BuildInput, type BuildResult, type CheckInput } from "./build.ts";
import type { RunTs } from "./checks.ts";
import { CONFIG_FILE, parseConfig } from "./config.ts";
import { fileHashes, type HashOf } from "./file-hashes.ts";
import { filesUnder, PASSING } from "./files-under.ts";
import { hashesOf } from "./lock.ts";
import { NO_TYPESCRIPT, projectTsc } from "./project-typescript.ts";
import { traceOf } from "./trace.ts";

/** The seed of the property runs when BEND_TS_SEED names none. It is fixed, so the same input gives the same build. */
const SEED = 1;

/** The fields of a package.json that are text; none when there is no such file. */
function fieldsOf(packageJson: string): { readonly name?: string; readonly version?: string } {
  if (!existsSync(packageJson)) return {};
  const pkg: unknown = JSON.parse(readFileSync(packageJson, "utf8"));
  if (typeof pkg !== "object" || pkg === null) return {};
  const { name, version }: { name?: unknown; version?: unknown } = pkg;
  return { ...(typeof name === "string" && { name }), ...(typeof version === "string" && { version }) };
}

/** This package's name, which the generated files import the runtime by, and its version. */
export function ownPackage(): { readonly name: string; readonly version: string } {
  const { name = "@bend-bridge/ts", version = "0.0.0" } = fieldsOf(fileURLToPath(new URL("../../package.json", import.meta.url)));
  return { name, version };
}

/** The folder that holds the package `name`, as bend-ts imports it; undefined when it isn't installed. */
function installed(name: string): string | undefined {
  try {
    return dirname(createRequire(import.meta.url).resolve(`${name}/package.json`));
  } catch {
    return undefined;
  }
}

/** The folder Bun gives the files inside a compiled program, on Windows and elsewhere. They are listed there, and can't be read. */
const IN_PROGRAM = /[\\/](?:\$bunfs|~BUN)[\\/]/;

/** Whether a file of a package can change what it does: its declarations, source maps and build records can't. */
const doesRun = (name: string): boolean => !/\.d\.[cm]?ts$|\.map$|\.tsbuildinfo$/.test(name);

/**
 * A digest of the code that runs: a bend-ts rebuilt with no new version is another one. It has this package's code, core's with the
 * Bend it ships, and the version of the TypeScript client. The compiled bend-ts is one file, told apart by its size and time.
 */
async function codeDigest(list: Disk["list"], hashOf: HashOf): Promise<string> {
  const own = fileURLToPath(new URL("..", import.meta.url));
  if (IN_PROGRAM.test(own)) {
    const { size, mtimeMs } = statSync(process.execPath);
    return digestOf([size, mtimeMs]);
  }
  const [core, client] = [installed("@bend-bridge/core"), installed("typescript")];
  const folders = [own, ...(core === undefined ? [] : ["dist", "bend", "vendor"].map((folder) => join(core, folder)))];
  const hashes = folders.map(async (folder) => hashesOf(hashOf, await filesUnder(list, folder, doesRun), (f) => relative(folder, f)));
  return digestOf([client && fieldsOf(join(client, "package.json")).version, ...(await Promise.all(hashes))]);
}

/** The seed BEND_TS_SEED names, else the fixed one. */
function seedFrom(text: string | undefined): number {
  return text !== undefined && /^\d+$/.test(text) ? Number(text) : SEED;
}

/** Where a project's file hashes are kept for its next build: with its installed packages, so git and TypeScript leave them alone. */
const hashesFile = (packages: string, configPath: string): string => join(packages, ".cache", "bend-ts", `${digestOf([configPath])}.json`);

/**
 * The time now by the clock that stamps the files in `folder`: when a file written there now was changed. That clock need not be this
 * machine's. Undefined when no file can be written there.
 */
async function timeOn(files: Pick<Files, "write" | "remove">, disk: Pick<Disk, "stateOf">, folder: string): Promise<number | undefined> {
  const path = join(folder, `${PASSING}time-${process.pid}`);
  try {
    files.write(path, "bend-ts reads the time from this file, and removes it\n");
    const state = await disk.stateOf(path);
    files.remove(path);
    return state?.changed;
  } catch {
    return undefined;
  }
}

/**
 * Give `use` the disk, the config, the app's TypeScript and bend, for the project whose config is at `named`, or for the current
 * folder's project when none is named. A named config must exist. With `isForced`, no file's hash is taken from an earlier build.
 * Afterwards the hashes it learned are kept, and with BEND_TS_TRACE set, what it asked of the disk is printed. With `isOnlyLooking`
 * it writes nothing, so it learns none.
 */
async function inProject<Result>(named: string | undefined, { isForced, isOnlyLooking }: { readonly isForced: boolean; readonly isOnlyLooking: boolean }, use: (project: CheckInput) => Promise<Result>): Promise<Result> {
  const trace = process.env.BEND_TS_TRACE ? traceOf(() => performance.now()) : undefined;
  const [realFiles, realDisk] = [nodeFiles(process.platform), nodeDisk()];
  const [files, disk] = trace ? [trace.files(realFiles), trace.disk(realDisk)] : [realFiles, realDisk];
  // The config may be missing when none is named: every field then has its default.
  const configPath = named ?? CONFIG_FILE;
  const path = resolve(configPath);
  const text = files.read(path);
  if (text === undefined && named !== undefined) throw new BuildError(`no config at ${configPath} (see the @bend-bridge/ts README for bend-ts.json)`);
  const config = parseConfig(text ?? "{}", configPath);
  const found = projectTsc(path);
  if ("missing" in found) throw new BuildError(NO_TYPESCRIPT, found.missing);
  const keptAt = hashesFile(found.packages, path);
  const hashes = fileHashes(disk, isForced ? Promise.resolve(undefined) : disk.read(keptAt), async () => (isOnlyLooking ? undefined : timeOn(files, disk, dirname(path))));
  try {
    return await use({
      config,
      configPath: path,
      configText: text,
      files,
      disk,
      hashes,
      bend: nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform }),
      tsc: found.tsc,
      typescript: fieldsOf(join(dirname(found.tsc), "..", "package.json")).version ?? found.tsc,
      pkg: { ...ownPackage(), digest: () => codeDigest(disk.list, hashes.now()) },
      seed: seedFrom(process.env.BEND_TS_SEED),
    });
  } finally {
    const learned = hashes.learned();
    if (learned !== undefined) keep(files, keptAt, learned);
    if (trace) console.error(trace.line());
  }
}

/** Write what the next build starts from. Where that can't be written, the next build only reads more. */
function keep(files: Pick<Files, "write">, path: string, text: string): void {
  try {
    files.write(path, text);
  } catch {
    // A folder of packages that can't be written to is no reason to stop.
  }
}

/** Every change since the last build of the project at `configPath`, by default the current folder's (empty when it is current). Throws {@link BuildError} when the config can't be read. */
export const checkProject = (configPath?: string): Promise<string[]> => inProject(configPath, { isForced: false, isOnlyLooking: true }, checkBuild);

/** `log` gets the progress lines, by default none. `isForced` runs every step, whatever the last build left. */
export type BuildOptions = Partial<Pick<BuildInput, "log" | "isForced">>;

/** Build the project whose config is at `configPath`, by default the current folder's. Throws {@link BuildError} when the build stops. */
export const buildProject = (configPath?: string, { log = () => undefined, isForced = false }: BuildOptions = {}): Promise<BuildResult> =>
  inProject(configPath, { isForced, isOnlyLooking: false }, (project) => build({ ...project, runTs: tsRunner(), isForced, log }));

/** One run of `exe` on `file`; undefined when there is no such program on PATH. */
const runWith = (exe: string, file: string, cwd: string): Promise<Awaited<ReturnType<RunTs>> | undefined> =>
  new Promise((done) => {
    const child = spawn(exe, [file], { cwd, stdio: ["ignore", "pipe", "pipe"] });
    const printed = { stdout: "", stderr: "" };
    for (const stream of ["stdout", "stderr"] as const) child[stream].setEncoding("utf8").on("data", (text: string) => { printed[stream] += text; });
    child.on("error", (error) => done("code" in error && error.code === "ENOENT" ? undefined : { ok: false, out: `${printed.stdout}${printed.stderr}\n${error.message}` }));
    child.on("close", (status) => done({ ok: status === 0, out: printed.stdout + printed.stderr }));
  });

/**
 * Runs the property runner with `bun` from PATH, else Node (22.18 or newer runs .ts files; then
 * generated imports need "importExtension": ".ts"). Never with bend-ts's own executable: compiled,
 * it is only bend-ts, and runs no other file.
 */
function tsRunner(): RunTs {
  return async (file, cwd) => (await runWith("bun", file, cwd)) ?? (await runWith("node", file, cwd)) ?? { ok: false, out: "neither bun nor node is on PATH, and bend-ts runs your functions with one of them" };
}
