// Fails if any tracked-looking text file has CRLF line endings (Bend and the generator expect LF).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
const ROOT = resolve(import.meta.dir, "..");
const SKIP = new Set(["node_modules", "dist", ".pack", ".work", ".git"]);
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => (SKIP.has(n) ? [] : statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
const bad = walk(ROOT).filter((f) => /\.(ts|mts|mjs|js|json|md|bend|ya?ml)$|^\.git(ignore|attributes)$|\.editorconfig$/.test(f) && readFileSync(f, "utf8").includes("\r\n"));
for (const f of bad) console.log(`CRLF: ${f.slice(ROOT.length + 1)}`);
if (process.argv.includes("--fix")) for (const f of bad) await Bun.write(f, readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
process.exit(bad.length && !process.argv.includes("--fix") ? 1 : 0);
