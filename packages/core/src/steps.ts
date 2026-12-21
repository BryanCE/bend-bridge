/**
 * The language-neutral build steps every target runs: prove the laws, compile
 * a module, ship int.bend. Each takes the {@link Files} and {@link Bend} it uses
 * and returns a result; none exits the process.
 *
 * @module
 */
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { intBendFor } from "./ir.ts";
import { bareConstructors, scanBend } from "./bend-source.ts";
import { unprovenLaws } from "./read-module.ts";
import type { Bend, Files } from "./workspace.ts";

/** Path of bend-bridge's Int library (bend/int.bend in this package). */
export const INT_BEND_PATH: string = fileURLToPath(new URL("../bend/int.bend", import.meta.url));

/** The first line of every int.bend bend-bridge ships: a file there that starts otherwise is the developer's own. */
const INT_BEND_MARK = "# bend-bridge Int:";

/**
 * The int.bend that goes beside the types file `typesBendFile` (see {@link intBendFor}): its path
 * and text, or its path and why it can't go there (a file of the developer's own is already there).
 */
export function intBendFile(files: Files, typesBendFile: string): { readonly path: string; readonly text: string } | { readonly path: string; readonly taken: string } {
  const path = intBendFor(typesBendFile);
  const text = files.read(INT_BEND_PATH);
  if (text === undefined) throw new Error(`bend-bridge: its own int.bend is missing at ${INT_BEND_PATH} (reinstall @bend-bridge/core)`);
  const there = files.read(path);
  return there === undefined || there.startsWith(INT_BEND_MARK) ? { path, text } : { path, taken: "a file of your own is there (bend-bridge's int.bend starts with `# bend-bridge Int:`)" };
}

export type ProveResult =
  | { readonly ok: true; readonly status: string; readonly output: string }
  | { readonly ok: false; readonly reason: "unproven"; readonly unproven: readonly string[]; readonly output: string }
  | { readonly ok: false; readonly reason: "bare-constructor" | "failed" | "verdict-failed"; readonly output: string };

/** `file` and every Bend file it imports, at any depth, with its source. */
function withImports(files: Files, file: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  const visit = (path: string): void => {
    const source = found.has(path) ? undefined : files.read(path);
    if (source === undefined) return;
    found.set(path, source);
    for (const item of scanBend(source)) if (item.kind === "import") visit(resolve(dirname(path), item.path));
  };
  visit(resolve(file));
  return found;
}

/** Bend's own verdict line, first in its output, so text a program prints is never taken for it. */
const allCheck = (r: { readonly ok: boolean; readonly out: string }): boolean => r.ok && r.out.split("\n", 1)[0]!.trim() === "ALL PROOFS CHECK";

/**
 * Check every law in a laws file (each law followed by its proof), without running its `main`.
 * With `verdict`, also recheck with Bend's Lean-proven kernel.
 */
export function proveLaws(files: Files, bend: Bend, lawsFile: string, opts: { readonly verdict?: boolean } = {}): ProveResult {
  // Bend reports a law without a proof only as "1 TODO found"; name them first.
  const unproven = unprovenLaws(files.read(lawsFile) ?? "");
  if (unproven.length) return { ok: false, reason: "unproven", unproven, output: "" };
  const cwd = dirname(lawsFile);
  const bare = [...withImports(files, lawsFile)].flatMap(([path, source]) =>
    bareConstructors(source).map((b) => `${relative(cwd, path)}:${b.line}: \`case ${b.name}\` matches every case; write the constructor with braces and its import's name, e.g. \`T.${b.name}{}\``),
  );
  if (bare.length) return { ok: false, reason: "bare-constructor", output: bare.join("\n") };
  const res = bend([basename(lawsFile), "--check-only"], cwd);
  if (!allCheck(res)) return { ok: false, reason: "failed", output: res.out };
  let status = "ALL PROOFS CHECK";
  let output = res.out;
  if (opts.verdict) {
    const v = bend([basename(lawsFile), "--verdict"], cwd);
    output += `\n${v.out}`;
    if (!allCheck(v)) return { ok: false, reason: "verdict-failed", output };
    status += " (also --verdict, the Lean-proven kernel)";
  }
  return { ok: true, status, output };
}

export type CompileResult = { readonly ok: true; readonly js: string; readonly output: string } | { readonly ok: false; readonly output: string };

/**
 * Compile a Bend module to an ES module with Bend's own compiler (output unmodified), and return its text.
 * Bend writes it to a hidden file beside the module, which is removed: the caller writes the text
 * where it belongs, once every step has succeeded.
 */
export function compileModule(files: Files, bend: Bend, bendFile: string): CompileResult {
  const staged = `.${basename(bendFile, ".bend")}.bend-bridge-staged.mjs`;
  const at = join(dirname(bendFile), staged);
  try {
    const res = bend([basename(bendFile), "-o", staged], dirname(bendFile));
    const js = res.ok ? files.read(at) : undefined;
    return js === undefined ? { ok: false, output: res.out } : { ok: true, js, output: res.out };
  } finally {
    files.remove(at);
  }
}
