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
// Every Bend file core ships: this folder is the list, so a new library is bundled by being there.
const BEND = "packages/core/bend";
const assets = readdirSync(join(ROOT, BEND)).filter((f) => f.endsWith(".bend")).flatMap((f) => ["--asset", `${BEND}/${f}`]);
const r = spawnSync("bun", ["compile", "packages/ts/src/cli.ts", ...assets, "--trim", "--outfile", join(pkgDir, "bend-ts")], { cwd: ROOT, stdio: "inherit" });
process.exit(r.status ?? 1);
