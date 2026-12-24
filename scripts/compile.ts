// Compiles the bend-ts CLI ahead of time into this machine's platform package
// (packages/ts-<platform>-<arch>/bend-ts). bun compile builds only for the machine it
// runs on, so the release workflow runs this once per platform.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const id = `ts-${process.platform}-${process.arch}`;
const pkgDir = join(ROOT, "packages", id);
if (!existsSync(pkgDir)) {
  console.error(`compile: bend-ts ships no binary for ${process.platform}-${process.arch} (no packages/${id})`);
  process.exit(1);
}
// Every Bend file core ships: these folders are the list, so a new library is bundled by being there.
const bendIn = (folder: string): readonly string[] => readdirSync(join(ROOT, folder)).filter((f) => f.endsWith(".bend")).flatMap((f) => ["--asset", `${folder}/${f}`]);
const assets = ["packages/core/bend", "packages/core/vendor/bend"].flatMap(bendIn);
// `bun compile` takes one entry and is short for this; the checker's thread is an entry of its own. The CLI holds core's
// built files, and its checker starts the worker beside it, so the entry is the built one too.
const entries = ["packages/ts/src/cli.ts", "packages/core/dist/checker/worker.js"];
const r = spawnSync("bun", ["build", "--compile", "--aot", ...entries, ...assets, "--trim", "--outfile", join(pkgDir, "bend-ts")], { cwd: ROOT, stdio: "inherit" });
process.exit(r.status ?? 1);
