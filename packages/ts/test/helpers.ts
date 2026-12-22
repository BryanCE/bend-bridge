// Shared by the end-to-end tests: fresh copies of an example, running
// the built CLI and tsc, and fingerprints of generated files (to prove a failed
// build wrote nothing). They run the built dist/, i.e. what ships.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { nodeBend } from "@bend-bridge/core";

export const PKG = resolve(import.meta.dir, "..");
export const REPO = resolve(PKG, "..", "..");
/** Where the running test file builds its copies: a folder of its own, so that test files run side by side share none. */
export const WORK = join(import.meta.dir, ".work", basename(Bun.main, ".test.ts"));
const CLI = join(PKG, "dist", "cli.js");
const TSC = join(REPO, "node_modules", "typescript", "bin", "tsc");

if (!existsSync(CLI)) throw new Error("run `bun run build` first: the tests use the built dist/");

/** The real bend, built once from the environment (these tests are a composition root). */
export const BEND = nodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

/** The Bend files a build writes, by name, in the example's bend/. */
const GENERATED_BEND = ["types", "int", "nat", "proven-ts", "laws-ts", "proofs-ts", "check-ts"];
const GENERATED_BEND_FILE = new RegExp(`[\\\\/]bend[\\\\/](${GENERATED_BEND.join("|")})\\.bend$`);

/** The JSON files a build writes beside bend-ts.json. */
const GENERATED_JSON = ["bend-ts.lock.json", "bend-ts.report.json"];

/** The folder a build generates into when the config names no other. */
const GENERATED_FOLDER = "bend-ts";

/**
 * A fresh copy of `example` in `dir`, WITHOUT any generated file, so every test starts from what
 * a developer writes by hand. Its packages are installed in `installedIn`.
 */
export function copyExample(example: string, dir: string, installedIn = dir): void {
  const source = join(REPO, "examples", example);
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
  // The copy sits elsewhere, so repoint its tsconfig at the repo's base config.
  const ts = join(dir, "tsconfig.json");
  const base = relative(dir, join(REPO, "tsconfig.base.json")).replace(/\\/g, "/");
  writeFileSync(ts, readFileSync(ts, "utf8").replace('"../../tsconfig.base.json"', JSON.stringify(base)));
  // Installs are isolated per workspace: give the copy the example's dependencies.
  // A junction on Windows: unlike a directory symlink it needs no admin rights (other systems ignore the type).
  symlinkSync(join(source, "node_modules"), join(installedIn, "node_modules"), "junction");
}

/** A fresh copy of `example` in {@link WORK}, by `name`. */
export function workCopy(name: string, example = "payments"): string {
  const dir = join(WORK, name);
  copyExample(example, dir);
  return dir;
}

export type Run = { code: number; out: string };
const run = (args: string[], cwd: string, env = process.env): Run => {
  const r = spawnSync(process.execPath, args, { cwd, env, encoding: "utf8" });
  return { code: r.status ?? -1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};

/** `bend-ts build` (the built CLI), in `dir`. */
export const build = (dir: string): Run => run([CLI, "build"], dir);

/** The same build without blocking, so that others can run beside it. */
export const buildBeside = async (dir: string): Promise<Run> => {
  const p = Bun.spawn([process.execPath, CLI, "build"], { cwd: dir, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out: out + err };
};

/** The built CLI with any arguments, and with only the programs in the folder `path` on PATH when it is given. */
export const cli = (args: string[], dir: string, path?: string): Run => run([CLI, ...args], dir, path === undefined ? process.env : { ...process.env, PATH: path });

/** The built CLI under Node, with the typescript package unresolvable. */
export const cliWithoutTypescript = (args: string[], dir: string): Run => {
  const r = spawnSync("node", ["--import", pathToFileURL(join(import.meta.dir, "fixtures", "no-typescript.mjs")).href, CLI, ...args], { cwd: dir, encoding: "utf8" });
  return { code: r.status ?? -1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};

/** A module the build generated in a work copy, typed as the test uses it (it exists only after the build). */
export const importGenerated = async <M>(file: string): Promise<M> => (await import(file)) as M;

/** tsc (TypeScript 7) on the project in `dir`. */
export const tsc = (dir: string): Run => run([TSC, "-p", dir], REPO);

/** Replace text that must occur exactly once (so a fixture edit can't silently miss). */
export function edit(file: string, from: string, to: string): void {
  const s = readFileSync(file, "utf8");
  const n = s.split(from).length - 1;
  if (n !== 1) throw new Error(`edit: expected 1 match in ${file}, found ${n}: ${from}`);
  writeFileSync(file, s.replace(from, to));
}

/** Replace the copy's bend-ts.json with one that only says where the types are, so every other field has its default. */
export const onlyTypesConfig = (dir: string): void => writeFileSync(join(dir, "bend-ts.json"), '{ "types": "src/types.ts" }\n');

/** Path -> contents of every generated file, to compare before and after a build. */
export function generated(dir: string): Record<string, string> {
  const files = GENERATED_BEND.map((n) => join(dir, "bend", `${n}.bend`));
  files.push(...GENERATED_JSON.map((n) => join(dir, n)));
  for (const folder of [join(dir, "src", "bend"), join(dir, GENERATED_FOLDER)]) if (existsSync(folder)) files.push(...walk(folder));
  const out: Record<string, string> = {};
  for (const f of files) if (existsSync(f)) out[relative(dir, f).replace(/\\/g, "/")] = readFileSync(f, "utf8");
  return out;
}
