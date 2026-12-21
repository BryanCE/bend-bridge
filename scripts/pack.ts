// Packs every publishable workspace package into .pack/ with `bun pm pack`
// (which rewrites `workspace:` ranges to real versions), then checks each
// tarball: required files present, no workspace: ranges, no test or source
// files leaking in. Publishes nothing.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

/** The package.json fields this check reads. */
type Manifest = {
  readonly name: string;
  readonly version: string;
  readonly private?: boolean;
  readonly os?: readonly string[];
  readonly cpu?: readonly string[];
  readonly bin?: Readonly<Record<string, string>>;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
};
const manifestOf = (json: string): Manifest => JSON.parse(json) as Manifest;

const ROOT = resolve(import.meta.dir, "..");
const OUT = join(ROOT, ".pack");
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);

let failed = false;
for (const dir of readdirSync(join(ROOT, "packages"))) {
  const pkgDir = join(ROOT, "packages", dir);
  const pkg = manifestOf(readFileSync(join(pkgDir, "package.json"), "utf8"));
  if (pkg.private) continue;
  if (pkg.os && !existsSync(join(pkgDir, "bend-ts"))) {
    console.log(`- ${pkg.name}: no bend-ts binary here (bun run compile builds it on ${pkg.os.join(",")}-${(pkg.cpu ?? []).join(",")}; the release workflow builds every platform)`);
    continue;
  }
  const r = spawnSync("bun", ["pm", "pack", "--destination", OUT, "--quiet"], { cwd: pkgDir, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`pack failed for ${pkg.name}:\n${r.stdout}${r.stderr}`);
  const tgz = join(OUT, readdirSync(OUT).find((f) => f.startsWith(pkg.name.replace("@", "").replace("/", "-")) && f.endsWith(".tgz"))!);
  const list = spawnSync("tar", ["-tzf", tgz], { encoding: "utf8" }).stdout.trim().split("\n").map((f) => f.replace(/^package\//, ""));
  const manifest = manifestOf(spawnSync("tar", ["-xzOf", tgz, "package/package.json"], { encoding: "utf8" }).stdout);
  const problems: string[] = [];
  for (const need of ["package.json", "README.md", "LICENSE", "CHANGELOG.md", ...Object.values(pkg.bin ?? {}).map((b) => b.replace(/^\.\//, "")), ...(pkg.os ? ["bend-ts"] : [])])
    if (!list.includes(need)) problems.push(`missing ${need}`);
  for (const f of list) if (/(^|\/)(test|src)\//.test(f) || f.endsWith(".test.ts") || f.endsWith(".tsbuildinfo")) problems.push(`should not ship ${f}`);
  for (const [dep, range] of Object.entries({ ...manifest.dependencies, ...manifest.optionalDependencies, ...manifest.peerDependencies }))
    if (range.startsWith("workspace:")) problems.push(`${dep} still has range ${range}`);
  const deps = Object.entries(manifest.dependencies ?? {}).map(([d, v]) => `${d}@${v}`).join(", ") || "none";
  console.log(`${problems.length ? "FAIL" : "ok"} ${manifest.name}@${manifest.version}  ${list.length} files  deps: ${deps}\n  ${tgz.replace(ROOT + "/", "")}`);
  for (const p of problems) console.log(`    ${p}`);
  failed ||= problems.length > 0;
}
if (failed) process.exit(1);
