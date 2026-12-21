// `bun check`: Bun's type checker, then Bun's linter (.oxlintrc.json), with Bun's status marks
// spelled in ASCII so the output reads the same in any terminal or redirected file.
// Exits 1 when either finds a problem.
import { spawnSync } from "node:child_process";

const STEPS: readonly (readonly string[])[] = [["check", "--no-script"], ["lint", "--no-script"]];
const ascii = (s: string): string => s.replace(/✓ /g, "ok: ").replace(/[✗✖] /g, "error: ");

let failed = false;
for (const args of STEPS) {
  const r = spawnSync(process.execPath, args, { encoding: "utf8" });
  process.stdout.write(ascii(`${r.stdout}${r.stderr}`));
  failed ||= r.status !== 0;
}
process.exit(failed ? 1 : 0);
