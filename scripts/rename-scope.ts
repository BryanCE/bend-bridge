// bun scripts/rename-scope.ts <new-scope>
// Renames the npm scope (@bend-bridge -> @<new-scope>) in every package.json,
// source file, test and doc. Run it before the first publish, then rebuild.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const to = process.argv[2]?.replace(/^@/, "");
if (!to || !/^[a-z0-9][a-z0-9._-]*$/.test(to)) {
  console.error("usage: bun scripts/rename-scope.ts <new-scope>   (lowercase, e.g. bryance)");
  process.exit(2);
}
const ROOT = resolve(import.meta.dir, "..");
const SKIP = new Set(["node_modules", "dist", ".pack", ".work", "experiments", ".git"]);
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => (SKIP.has(n) ? [] : statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
let n = 0;
for (const f of walk(ROOT).filter((f) => /\.(ts|json|md|bend)$/.test(f))) {
  const s = readFileSync(f, "utf8");
  if (s.includes("@bend-bridge/")) {
    writeFileSync(f, s.replaceAll("@bend-bridge/", `@${to}/`));
    console.log(`  ${f.slice(ROOT.length + 1)}`);
    n++;
  }
}
console.log(`renamed @bend-bridge -> @${to} in ${n} files; now run the install in CONTRIBUTING.md, then: bun run build && bun run test`);
