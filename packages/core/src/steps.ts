/**
 * The language-neutral build steps every target runs: prove the laws, compile
 * a module, ship int.bend. Each returns a result; none exits the process.
 *
 * @module
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { runBend } from "./bend.ts";
import { unprovenLaws } from "./read-module.ts";

/** Path of bend-bridge's Int library (bend/int.bend in this package). */
export const INT_BEND_PATH: string = fileURLToPath(new URL("../bend/int.bend", import.meta.url));

/** Copy int.bend next to the generated types file, so Bend code can `import ./int.bend as I`. */
export function shipIntBend(typesBendFile: string): string {
  const dest = join(dirname(typesBendFile), "int.bend");
  copyFileSync(INT_BEND_PATH, dest);
  return dest;
}

export type ProveResult =
  | { readonly ok: true; readonly status: string; readonly output: string }
  | { readonly ok: false; readonly reason: "unproven"; readonly unproven: readonly string[]; readonly output: string }
  | { readonly ok: false; readonly reason: "failed" | "verdict-failed"; readonly output: string };

/**
 * Check every law in a laws file (each law followed by its proof).
 * With `verdict`, also recheck with Bend's Lean-proven kernel.
 */
export function proveLaws(lawsFile: string, opts: { readonly verdict?: boolean } = {}): ProveResult {
  // Bend reports a law without a proof only as "1 TODO found"; name them first.
  const unproven = unprovenLaws(readFileSync(lawsFile, "utf8"));
  if (unproven.length) return { ok: false, reason: "unproven", unproven, output: "" };
  const cwd = dirname(lawsFile);
  const res = runBend([basename(lawsFile)], cwd);
  if (!res.ok || !res.out.includes("ALL PROOFS CHECK")) return { ok: false, reason: "failed", output: res.out };
  let status = "ALL PROOFS CHECK";
  let output = res.out;
  if (opts.verdict) {
    const v = runBend([basename(lawsFile), "--verdict"], cwd);
    output += `\n${v.out}`;
    if (!v.ok || !v.out.includes("ALL PROOFS CHECK")) return { ok: false, reason: "verdict-failed", output };
    status += " (also --verdict, the Lean-proven kernel)";
  }
  return { ok: true, status, output };
}

/** Compile a Bend module to an ES module with Bend's own compiler (output unmodified). */
export function compileModule(bendFile: string, mjsFile: string): { ok: boolean; output: string } {
  mkdirSync(dirname(mjsFile), { recursive: true });
  const res = runBend([basename(bendFile), "-o", relative(dirname(bendFile), mjsFile)], dirname(bendFile));
  return { ok: res.ok && existsSync(mjsFile), output: res.out };
}
