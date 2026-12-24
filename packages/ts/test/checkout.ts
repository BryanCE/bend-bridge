// Builds of the examples in any checkout of this repo: fresh copies, the built CLI, and the bend
// starts and step times of each build. The tests build their own checkout; bench/run.ts builds any.
import { chmodSync, cpSync, existsSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";

export type Run = { code: number; out: string };

/** The Bend files a build writes, by name, beside the Bend types. */
export const GENERATED_BEND = ["types", "int", "nat", "string", "list", "map", "proven-ts", "laws-ts", "proofs-ts", "check-ts"];
const GENERATED_BEND_FILE = new RegExp(`[\\\\/]bend[\\\\/](${GENERATED_BEND.join("|")})\\.bend$`);

/** The JSON files a build writes beside bend-ts.json. */
export const GENERATED_JSON = ["bend-ts.lock.json", "bend-ts.report.json"];

/** The folder a build generates into when the config names no other. */
export const GENERATED_FOLDER = "bend-ts";

/** The built command-line program of the checkout at `root`. */
export const cliOf = (root: string): string => join(root, "packages", "ts", "dist", "cli.js");

/** The names of the examples of the checkout at `root`. */
export const examplesOf = (root: string): string[] =>
  readdirSync(join(root, "examples"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();

/**
 * A fresh copy in `dir` of `example` of the checkout at `root`, WITHOUT any generated file, so every
 * build starts from what a developer writes by hand. Its packages are installed in `installedIn`.
 */
export function copyExampleOf(root: string, example: string, dir: string, installedIn = dir): void {
  const source = join(root, "examples", example);
  rmSync(dir, { recursive: true, force: true });
  cpSync(source, dir, {
    recursive: true,
    filter: (src) =>
      !/[\\/]node_modules([\\/]|$)/.test(src) &&
      !/[\\/]src[\\/]bend([\\/]|$)/.test(src) &&
      relative(source, src) !== GENERATED_FOLDER &&
      !GENERATED_BEND_FILE.test(src) &&
      !GENERATED_JSON.some((n) => src.endsWith(n)),
  });
  // The copy sits elsewhere, so repoint its tsconfig at the checkout's base config.
  const ts = join(dir, "tsconfig.json");
  const base = relative(dir, join(root, "tsconfig.base.json")).replace(/\\/g, "/");
  writeFileSync(ts, readFileSync(ts, "utf8").replace('"../../tsconfig.base.json"', JSON.stringify(base)));
  // Installs are isolated per workspace: give the copy the example's dependencies.
  // A junction on Windows: unlike a directory symlink it needs no admin rights (other systems ignore the type).
  symlinkSync(join(source, "node_modules"), join(installedIn, "node_modules"), "junction");
}

/** What one build did: its exit code and output, how long it took, how long each step it printed took, and the arguments of each start of bend. */
export type MeasuredBuild = Run & { readonly ms: number; readonly steps: Readonly<Record<string, number>>; readonly bend: readonly string[] };

/** The installed bend, found as a build finds it. */
function installedBend(): string {
  const found = [process.env.BEND_BIN, Bun.which("bend"), join(homedir(), ".bend", "bin", "bend")].find((p) => p && existsSync(p));
  if (!found) throw new Error("no bend found: install Bend 2 or set BEND_BIN");
  return resolve(found);
}

const quoted = (path: string): string => `'${path.replaceAll("'", `'\\''`)}'`;

/** `bend-ts build` in `dir` by the checkout at `root`, with a bend that notes each of its starts in a file beside `dir`. */
export async function measureBuild(root: string, dir: string): Promise<MeasuredBuild> {
  const bend = `${dir}.bend.sh`;
  const starts = `${dir}.starts`;
  writeFileSync(bend, `#!/bin/sh\nprintf '%s\\n' "$*" >> ${quoted(starts)}\nexec ${quoted(installedBend())} "$@"\n`);
  chmodSync(bend, 0o755);
  writeFileSync(starts, "");
  const started = performance.now();
  const p = Bun.spawn([process.execPath, cliOf(root), "build"], { cwd: dir, env: { ...process.env, BEND_BIN: bend }, stdout: "pipe", stderr: "pipe" });
  const steps: Record<string, number> = {};
  let step = { name: "start", at: started };
  /** Close the running step and start the one called `name`. */
  const next = (name: string): void => {
    const now = performance.now();
    steps[step.name] = (steps[step.name] ?? 0) + Math.round(now - step.at);
    step = { name, at: now };
  };
  const printed = async (): Promise<string> => {
    const lines = new TextDecoder();
    let out = "";
    for await (const bytes of p.stdout) {
      const text = lines.decode(bytes, { stream: true });
      for (const [, name] of text.matchAll(/^\[(\d+)\] /gm)) if (name !== undefined && name !== step.name) next(name);
      out += text;
    }
    return out;
  };
  const [out, err, code] = await Promise.all([printed(), new Response(p.stderr).text(), p.exited]);
  next("end");
  return { code, out: out + err, ms: Math.round(performance.now() - started), steps, bend: readFileSync(starts, "utf8").split("\n").filter((l) => l !== "") };
}
