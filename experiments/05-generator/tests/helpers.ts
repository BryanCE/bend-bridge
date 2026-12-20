// Shared by the tests: fresh copies of the example, running the CLI and tsc, and
// fingerprints of generated files (to prove a failed build wrote nothing).
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

export const ROOT = resolve(import.meta.dir, "..");
export const EXAMPLE = join(ROOT, "example");
export const WORK = join(import.meta.dir, ".work");
const RUNTIME = join(ROOT, "bend-ts", "runtime.ts");

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

/**
 * A fresh copy of the example in tests/.work/<name>, WITHOUT any generated file,
 * so every test starts from what a developer writes by hand.
 */
export function workCopy(name: string): string {
  const dir = join(WORK, name);
  rmSync(dir, { recursive: true, force: true });
  cpSync(EXAMPLE, dir, {
    recursive: true,
    filter: (src) => !/[\\/]src[\\/]bend([\\/]|$)/.test(src) && !/[\\/]bend[\\/](types|int)\.bend$/.test(src),
  });
  // The copy sits deeper than the example, so point its runtime imports at the real file.
  for (const f of walk(join(dir, "src")).filter((f) => f.endsWith(".ts"))) {
    const rel = relative(dirname(f), RUNTIME).replace(/\\/g, "/");
    writeFileSync(f, readFileSync(f, "utf8").replace(/"(\.\.\/)+bend-ts\/runtime\.ts"/g, JSON.stringify(rel)));
  }
  return dir;
}

export type Run = { code: number; out: string };
const run = (args: string[], cwd: string): Run => {
  const r = spawnSync(process.execPath, args, { cwd, encoding: "utf8" });
  return { code: r.status ?? -1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};

/** bend-ts build, in `dir`. */
export const build = (dir: string): Run => run([join(ROOT, "bend-ts", "cli.ts"), "build"], dir);

/** tsc (TypeScript 7) on the project in `dir`. */
export const tsc = (dir: string): Run => run(["--bun", join(ROOT, "node_modules", ".bin", "tsc"), "-p", dir], ROOT);

/** Replace text that must occur exactly once (so a fixture edit can't silently miss). */
export function edit(file: string, from: string, to: string): void {
  const s = readFileSync(file, "utf8");
  const n = s.split(from).length - 1;
  if (n !== 1) throw new Error(`edit: expected 1 match in ${file}, found ${n}: ${from}`);
  writeFileSync(file, s.replace(from, to));
}

/** Path -> contents of every generated file, to compare before and after a build. */
export function generated(dir: string): Record<string, string> {
  const files = [join(dir, "bend", "types.bend"), join(dir, "bend", "int.bend")];
  if (existsSync(join(dir, "src", "bend"))) files.push(...walk(join(dir, "src", "bend")));
  const out: Record<string, string> = {};
  for (const f of files) if (existsSync(f)) out[relative(dir, f).replace(/\\/g, "/")] = readFileSync(f, "utf8");
  return out;
}
