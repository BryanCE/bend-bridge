/**
 * The composition root of a build on this machine: the real disk, the `bend` binary
 * and the project's own TypeScript, built once from the environment and handed to
 * {@link build}. The CLI runs it; so can your own scripts.
 *
 * @module
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { digestOf, listFolder, nodeBend, nodeFiles } from "@bend-bridge/core";
import { BuildError } from "./build-error.ts";
import { build, checkBuild, type BuildInput, type BuildResult, type CheckInput } from "./build.ts";
import type { RunTs } from "./checks.ts";
import { parseConfig } from "./config.ts";
import { NO_TYPESCRIPT, projectTsc } from "./project-typescript.ts";

/** The config file read when none is named. It may be missing: every field then has its default. */
const CONFIG_FILE = "bend-ts.json";

/** The seed of the property runs when BEND_TS_SEED names none. It is fixed, so the same input gives the same build. */
const SEED = 1;

/** A package.json's field, when it has one that is text. */
function fieldOf(packageJson: string, field: "name" | "version"): string | undefined {
  if (!existsSync(packageJson)) return undefined;
  const pkg: unknown = JSON.parse(readFileSync(packageJson, "utf8"));
  const value: unknown = typeof pkg === "object" && pkg !== null ? Object.entries(pkg).find(([key]) => key === field)?.[1] : undefined;
  return typeof value === "string" ? value : undefined;
}

/** This package's name, which the generated files import the runtime by, and its version. */
export function ownPackage(): { readonly name: string; readonly version: string } {
  const packageJson = fileURLToPath(new URL("../../package.json", import.meta.url));
  return { name: fieldOf(packageJson, "name") ?? "@bend-bridge/ts", version: fieldOf(packageJson, "version") ?? "0.0.0" };
}

/** Every file under `folder` with its text, in a fixed order. */
const textsUnder = (folder: string): readonly (readonly [string, string])[] =>
  readdirSync(folder, { withFileTypes: true })
    .toSorted((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((e) => (e.isDirectory() ? textsUnder(join(folder, e.name)) : [[e.name, readFileSync(join(folder, e.name), "utf8")] as const]));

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

/**
 * A digest of the code that runs: a bend-ts rebuilt with no new version is another one. It has this package's code, core's with the
 * Bend it ships, and the version of the TypeScript client. The compiled bend-ts is one file, told apart by its size and time.
 */
function codeDigest(): string {
  const own = fileURLToPath(new URL("..", import.meta.url));
  if (IN_PROGRAM.test(own)) {
    const { size, mtimeMs } = statSync(process.execPath);
    return digestOf([size, mtimeMs]);
  }
  const [core, client] = [installed("@bend-bridge/core"), installed("typescript")];
  const folders = [own, ...(core === undefined ? [] : ["dist", "bend", "vendor"].map((folder) => join(core, folder)))];
  return digestOf([client && fieldOf(join(client, "package.json"), "version"), ...folders.map((folder) => (existsSync(folder) ? textsUnder(folder) : []))]);
}

/** The seed BEND_TS_SEED names, else the fixed one. */
function seedFrom(text: string | undefined): number {
  return text !== undefined && /^\d+$/.test(text) ? Number(text) : SEED;
}

/**
 * The disk, the config, the app's TypeScript and bend, for the project whose config is at `named`,
 * or for the current folder's project when none is named. A named config must exist.
 */
function projectAt(named: string | undefined): CheckInput {
  const files = nodeFiles(process.platform);
  const configPath = named ?? CONFIG_FILE;
  const path = resolve(configPath);
  const text = files.read(path);
  if (text === undefined && named !== undefined) throw new BuildError(`no config at ${configPath} (see the @bend-bridge/ts README for bend-ts.json)`);
  const config = parseConfig(text ?? "{}", configPath);
  const found = projectTsc(path);
  if ("missing" in found) throw new BuildError(NO_TYPESCRIPT, found.missing);
  return {
    config,
    configPath: path,
    files,
    list: listFolder,
    bend: nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform }),
    tsc: found.tsc,
    typescript: fieldOf(join(dirname(found.tsc), "..", "package.json"), "version") ?? found.tsc,
    pkg: { ...ownPackage(), digest: codeDigest() },
    seed: seedFrom(process.env.BEND_TS_SEED),
  };
}

/** Every change since the last build of the project at `configPath`, by default the current folder's (empty when it is current). Throws {@link BuildError} when the config can't be read. */
export const checkProject = (configPath?: string): Promise<string[]> => checkBuild(projectAt(configPath));

/** `log` gets the progress lines, by default none. `isForced` runs every step, whatever the last build left. */
export type BuildOptions = Partial<Pick<BuildInput, "log" | "isForced">>;

/** Build the project whose config is at `configPath`, by default the current folder's. Throws {@link BuildError} when the build stops. */
export const buildProject = (configPath?: string, { log = () => undefined, isForced = false }: BuildOptions = {}): Promise<BuildResult> =>
  build({ ...projectAt(configPath), runTs: tsRunner(), isForced, log });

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
