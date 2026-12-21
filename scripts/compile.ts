// Compiles the bend-ts CLI ahead of time into this machine's platform package
// (packages/ts-<platform>-<arch>/bend-ts). bun compile builds only for the machine it
// runs on, so the release workflow runs this once per platform.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const id = `ts-${process.platform}-${process.arch}`;
const pkgDir = join(ROOT, "packages", id);
if (!existsSync(pkgDir)) {
  console.error(`compile: bend-ts ships no binary for ${process.platform}-${process.arch} (no packages/${id})`);
  process.exit(1);
}
const r = spawnSync("bun", ["compile", "packages/ts/src/cli.ts", "--asset", "packages/core/bend/int.bend", "--trim", "--outfile", join(pkgDir, "bend-ts")], { cwd: ROOT, stdio: "inherit" });
process.exit(r.status ?? 1);
