/**
 * The composition root of a build on this machine: the real disk, the `bend` binary
 * and the project's own TypeScript, built once from the environment and handed to
 * {@link build}. The CLI runs it; so can your own scripts.
 *
 * @module
 */
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { nodeBend, nodeFiles } from "@bend-bridge/core";
import { build, BuildError, parseConfig, type BuildResult } from "./build.ts";
import { NO_TYPESCRIPT, projectTsc } from "./project-typescript.ts";

/** Build the project whose bend-ts.json is at `configPath`. Progress lines go to `log`. Throws {@link BuildError} when the build stops. */
export async function buildProject(configPath: string, log: (line: string) => void = () => undefined): Promise<BuildResult> {
  const files = nodeFiles(process.platform);
  const path = resolve(configPath);
  const text = files.read(path);
  if (text === undefined) throw new BuildError(`no config at ${configPath} (see the @bend-bridge/ts README for bend-ts.json)`);
  const config = parseConfig(text, configPath);
  const tsc = projectTsc(resolve(dirname(path), config.types));
  if (!tsc) throw new BuildError(NO_TYPESCRIPT);
  const bend = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });
  return build({ config, configPath: path, files, bend, tsc, log });
}
