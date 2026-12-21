/**
 * The composition root of a build on this machine: the real disk, the `bend` binary
 * and the project's own TypeScript, built once from the environment and handed to
 * {@link build}. The CLI runs it; so can your own scripts.
 *
 * @module
 */
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { nodeBend, nodeFiles } from "@bend-bridge/core";
import { build, BuildError, checkBuild, parseConfig, type BuildResult, type CheckInput } from "./build.ts";
import type { RunTs } from "./checks.ts";
import { NO_TYPESCRIPT, projectTsc } from "./project-typescript.ts";

/** The config file read when none is named. It may be missing: every field then has its default. */
const CONFIG_FILE = "bend-ts.json";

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
  const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
  return { config, configPath: path, files, bend, tsc: found.tsc };
}

/** Every change since the last build of the project at `configPath`, by default the current folder's (empty when it is current). Throws {@link BuildError} when the config can't be read. */
export const checkProject = (configPath?: string): Promise<string[]> => checkBuild(projectAt(configPath));

/** Build the project whose config is at `configPath`, by default the current folder's. Progress lines go to `log`. Throws {@link BuildError} when the build stops. */
export async function buildProject(configPath?: string, log: (line: string) => void = () => undefined): Promise<BuildResult> {
  const project = projectAt(configPath);
  const seedText = process.env.BEND_TS_SEED;
  const seed = seedText !== undefined && /^\d+$/.test(seedText) ? Number(seedText) : Math.floor(Math.random() * 2 ** 31);
  return build({ ...project, runTs: tsRunner(), seed, log });
}

/**
 * Runs the property runner the way the app runs TypeScript: under Bun when bend-ts runs under Bun
 * (a compiled bend-ts is Bun too, so BUN_BE_BUN makes it act as `bun`), else `bun` from PATH, else
 * Node (22.18 or newer runs .ts files; then generated imports need "importExtension": ".ts").
 */
function tsRunner(): RunTs {
  const viaBun = process.versions.bun !== undefined;
  const hasBun = viaBun || !spawnSync("bun", ["--version"], { encoding: "utf8" }).error;
  const exe = viaBun ? process.execPath : hasBun ? "bun" : "node";
  return (file, cwd) => {
    const r = spawnSync(exe, [file], { cwd, encoding: "utf8", env: { ...process.env, BUN_BE_BUN: "1" }, maxBuffer: 64 * 1024 * 1024 });
    return { ok: !r.error && r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}${r.error ? `\n${r.error.message}` : ""}` };
  };
}
