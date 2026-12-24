// Shared by the end-to-end tests: fresh copies of an example, running
// the built CLI and tsc, and fingerprints of generated files (to prove a failed
// build wrote nothing). They run the built dist/, i.e. what ships.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { atMost } from "@bend-bridge/core";
import { nodeBend } from "@bend-bridge/core/host";
import type { FunctionReport } from "../src/generator/report.ts";
import { cliOf, copyExampleOf, GENERATED_BEND, GENERATED_FOLDER, GENERATED_JSON, type Run } from "./checkout.ts";

export const PKG = resolve(import.meta.dir, "..");
export const REPO = resolve(PKG, "..", "..");
/** Where the running test file builds its copies: a folder of its own, so that test files run side by side share none. */
export const WORK = join(import.meta.dir, ".work", basename(Bun.main, ".test.ts"));
const CLI = cliOf(REPO);
const TSC = join(REPO, "node_modules", "typescript", "bin", "tsc");

if (!existsSync(CLI)) throw new Error("run `bun run build` first: the tests use the built dist/");

/** The real bend, built once from the environment (these tests are a composition root). */
export const BEND = nodeBend({ bendBin: process.env.BEND_BIN, path: process.env.PATH, home: homedir(), platform: process.platform });

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

/** A fresh copy of `example` in `dir`, without any generated file, with its packages installed in `installedIn`. */
export const copyExample = (example: string, dir: string, installedIn = dir): void => copyExampleOf(REPO, example, dir, installedIn);

/** A fresh copy of `example` in {@link WORK}, by `name`. */
export function workCopy(name: string, example = "payments"): string {
  const dir = join(WORK, name);
  copyExample(example, dir);
  return dir;
}

/** A copy named `name` of the work copy `dir` as it is now, generated files included: a test that changes a built project takes one, and builds the first state only once. */
export function copyOf(dir: string, name: string): string {
  const to = join(WORK, name);
  rmSync(to, { recursive: true, force: true });
  cpSync(dir, to, { recursive: true, verbatimSymlinks: true });
  return to;
}

/** A project whose only source is src/`file`.ts, every function of it selected, with `laws` beside it. */
export function projectOf(name: string, file: string, source: string, laws: string): string {
  const dir = workCopy(name, "access");
  const src = join(dir, "src");
  rmSync(src, { recursive: true, force: true });
  mkdirSync(src);
  writeFileSync(join(dir, "bend-ts.json"), `{ "prove": ["src/${file}.ts"] }\n`);
  writeFileSync(join(src, `${file}.ts`), source);
  writeFileSync(join(src, `${file}.laws.ts`), laws);
  return dir;
}

const run = (args: string[], cwd: string, env = process.env): Run => {
  const r = spawnSync(process.execPath, args, { cwd, env, encoding: "utf8" });
  return { code: r.status ?? -1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};

/** `bend-ts build` (the built CLI), in `dir`. */
export const build = (dir: string): Run => run([CLI, "build"], dir);

/** Each build runs several programs of its own, and `bun test --parallel` runs several files, so few builds of one file run side by side. */
const inTurn = atMost(3);

/** The same build without blocking, so that others run beside it. It waits for its turn. `seed` fixes the inputs its property checks draw. */
export const buildBeside = (dir: string, seed?: number): Promise<Run> => inTurn(async () => {
  const env = seed === undefined ? process.env : { ...process.env, BEND_TS_SEED: String(seed) };
  const p = Bun.spawn([process.execPath, CLI, "build"], { cwd: dir, env, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out: out + err };
});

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

/** How many of a function's inputs the translation agreed on, or could not be asked about: those past the whole numbers compiled Bend holds, and those it ran out of call stack on. After a good build that is every input that stays exact. */
export const agreedOrPastBend = ({ agreed, beyondBend, beyondStack }: FunctionReport["compared"]): number => agreed + beyondBend + beyondStack;
