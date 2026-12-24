// Writes the licences of all third-party code in the bend-ts binaries (scripts/third-party.ts) into every platform package:
// `bun scripts/licenses.ts`. Run it after a new version of TypeScript, or of Bun in .github/workflows/release.yml. It fetches Bun's licence once a version.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { BUN_LICENSE, BUN_VERSION, LICENSES_FOLDER, platformFolders, platformLicenses } from "./third-party.ts";

const ROOT = resolve(import.meta.dir, "..");
const write = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

if (!existsSync(join(ROOT, BUN_LICENSE))) {
  const url = `https://raw.githubusercontent.com/oven-sh/bun/bun-v${BUN_VERSION}/LICENSE.md`;
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`licenses: ${url} answered ${answer.status}`);
  const text = await answer.text();
  rmSync(join(ROOT, "scripts/licenses"), { recursive: true, force: true });
  write(join(ROOT, BUN_LICENSE), text);
}
const licenses = platformLicenses();
for (const folder of platformFolders()) {
  rmSync(join(ROOT, folder, LICENSES_FOLDER), { recursive: true, force: true });
  for (const [path, text] of licenses) write(join(ROOT, folder, path), text);
}
