/**
 * The `bend-ts build` pipeline, usable from code as well as from the CLI. Each step is a file of its own; `run-build.ts` runs them in order.
 *
 *   plan     every path, from the config                                                  plan.ts
 *   same?    end at once when nothing the last build looked at changed                    build.ts, whole-inputs.ts, file-hashes.ts
 *   read     [1] stop at TypeScript's own errors, then read your types, functions, laws   read-app.ts
 *   sample   [2] run the laws against your own functions                                  checks.ts
 *   lower    [3] write the types, the functions and the laws as Bend                      translation.ts, bend-side.ts
 *   prove    [4] prove the laws file, then find a proof of each TS law and check them all prove.ts
 *   compile  [5] each Bend module with Bend's own compiler, beside the proving            compile.ts
 *   compare  [6] your functions with bend-ts's reading of them and with the translation,
 *            and find the changes no law catches                                          checks.ts, weak-laws.ts
 *   write    the report and the lock                                                      report.ts, lock.ts
 *
 * No TS file is written before every law is proven and every module compiled.
 *
 * @module
 */
import { resolve } from "node:path";
import type { Disk, Files, InstalledBend } from "@bend-bridge/core/host";
import { BuildError } from "./build-error.ts";
import type { RunTs } from "./checks.ts";
import type { Config } from "./config.ts";
import type { FileHashes } from "./file-hashes.ts";
import { hashesOf, lockChanges, parseLock, type Lock } from "./lock.ts";
import { planOf, type Plan } from "./plan.ts";
import { NO_TYPESCRIPT } from "./project-typescript.ts";
import type * as ReadApp from "./read-app.ts";
import { foundBy, lookAt, proofInputs, toolsOf, wholeDigest, type Package, type Tools } from "./whole-inputs.ts";

/** What a build gives. `written` is empty for one that found nothing to do. */
export type BuildResult = { readonly proofStatus: string; readonly bendVersion: string; readonly written: readonly string[]; readonly isUnchanged: boolean };

/** What `bend-ts check` reads: a build's input, without what proving, comparing or writing takes. */
export type CheckInput = {
  readonly config: Config;
  /** The config file's absolute path; every path in the config is relative to its folder. */
  readonly configPath: string;
  /** The text `config` was read from; undefined when there is no such file. */
  readonly configText: string | undefined;
  readonly files: Files;
  /** The disk, asked for many files side by side. */
  readonly disk: Pick<Disk, "list" | "read">;
  /** The hash of each file, read only when it may have changed. */
  readonly hashes: Pick<FileHashes, "now" | "beforeReading">;
  readonly bend: InstalledBend;
  /** The app's own TypeScript compiler binary (`projectTsc`), and its version. */
  readonly tsc: string;
  readonly typescript: string;
  /** This package. */
  readonly pkg: Package;
  /** The property runs' seed (printed with every failure, so it replays). */
  readonly seed: number;
};

/** What one build uses. */
export type BuildInput = CheckInput & {
  /** Runs the property runner with the app's module resolution. */
  readonly runTs: RunTs;
  /** Run every step, whatever the last build left. */
  readonly isForced: boolean;
  readonly log: (line: string) => void;
};

/** The step that needs the `typescript` package, an optional peer, loaded when there is something to read. */
async function loadReader(): Promise<typeof ReadApp> {
  try {
    return await import("./read-app.ts");
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ERR_MODULE_NOT_FOUND" && e.message.includes("typescript")) throw new BuildError(NO_TYPESCRIPT);
    throw e;
  }
}

/** The last good build's lock, when it is one. */
const lastLock = (files: Files, { lock }: Plan): Lock | undefined => parseLock(files.read(lock) ?? "");

/** The files the build of `last` wrote. */
const writtenBy = (last: Lock, { root }: Plan): readonly string[] => Object.keys(last.outputs).map((f) => resolve(root, f));

/** What this build runs with, and whether the last one had all that is there now and all it wrote is as it left it. Bend and the disk are asked side by side. */
async function standing(input: CheckInput, plan: Plan, last: Lock | undefined): Promise<{ readonly tools: Tools; readonly isUnchanged: boolean }> {
  if (!last?.whole) return { tools: await toolsOf(input), isUnchanged: false };
  const { hashes, disk: { list } } = input;
  const outputs = writtenBy(last, plan);
  const hashOf = hashes.now();
  const [tools, written, seen] = await Promise.all([toolsOf(input), hashesOf(hashOf, outputs, plan.show), lookAt({ hashOf, list }, plan, last.whole, outputs)]);
  return { tools, isUnchanged: Object.entries(last.outputs).every(([f, hash]) => written[f] === hash) && wholeDigest(tools, seen) === last.whole.digest };
}

/** Run the whole pipeline for one config, or nothing of it when nothing changed since the last good build. Progress lines go to `log`. Throws {@link BuildError} when the build stops. */
export async function build(input: BuildInput): Promise<BuildResult> {
  const { config, configPath, files, isForced, log } = input;
  const plan = planOf(config, configPath);
  const last = isForced ? undefined : lastLock(files, plan);
  const { tools, isUnchanged } = await standing(input, plan, last);
  if (last && isUnchanged) {
    log("nothing changed since the last build, so there is nothing to do (--force runs every step)");
    return { proofStatus: last.proofStatus, bendVersion: tools.bend, written: [], isUnchanged: true };
  }
  const [{ runBuild }, reader] = await Promise.all([import("./run-build.ts"), loadReader()]);
  return runBuild(input, { plan, tools, last }, reader);
}

/**
 * Every change since the last build that its proof could rest on: an input or output edited, added or deleted, or another bend,
 * bend-ts or TypeScript. Empty when the build is current. Where nothing at all changed, it says so without opening TypeScript.
 */
export async function checkBuild(input: CheckInput): Promise<string[]> {
  const { config, configPath, files, hashes, bend, tsc, pkg } = input;
  const plan = planOf(config, configPath);
  const { show, lock } = plan;
  if (files.read(lock) === undefined) return [`no ${show(lock)}: run bend-ts build`];
  const last = lastLock(files, plan);
  if (!last) return [`${show(lock)} isn't a lock of this bend-ts: run bend-ts build`];
  const { tools, isUnchanged } = await standing(input, plan, last);
  if (isUnchanged) return [];
  const { readApp } = await loadReader();
  const app = await readApp({ files, disk: input.disk, plan, tsc, runtime: pkg.name, baseNames: bend.baseNames() }, { strict: false });
  const outputs = writtenBy(last, plan);
  const hashOf = hashes.now();
  const [inputs, written] = await Promise.all([hashesOf(hashOf, proofInputs(files, plan, app, foundBy(files, plan, app), outputs), show), hashesOf(hashOf, outputs, show)]);
  return lockChanges(last, { bend: tools.bend, bendTs: pkg.version, typescript: tools.typescript, inputs, outputs: written });
}
