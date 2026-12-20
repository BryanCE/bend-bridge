import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
  if ([".work", "node_modules"].includes(n)) return [];
  const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p];
});
for (const root of process.argv.slice(2)) for (const f of statSync(root).isDirectory() ? walk(root) : [root]) {
  if (!/\.(ts|bend|json|md|mjs|mts)$/.test(f)) continue;
  const s = readFileSync(f, "utf8");
  if (s.includes("\r")) { writeFileSync(f, s.replace(/\r\n/g, "\n")); console.log("LF:", f); }
}
