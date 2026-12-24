/**
 * The language-neutral build steps every target runs: prove the laws, compile
 * a module, place a Bend library of bend-bridge's. Each takes the {@link Files} and {@link StartBend} it uses
 * and returns a result; none exits the process.
 *
 * @module
 */
import { basename, dirname, join, relative } from "node:path";
import { isKernelRefusal, readBendOutcome } from "./bend-failure.ts";
import { pathBesideTypes, shippedPath, type BendLibrary } from "./bend-libraries.ts";
import { bareConstructors, scanBend } from "./bend-source.ts";
import { unprovenLaws } from "./read-module.ts";
import type { Files, StartBend } from "./workspace.ts";

/** Where a Bend library of bend-bridge's goes: its path and text, or its path and why it can't go there (a file of the developer's own is already there). */
export type LibraryFile = { readonly path: string; readonly text: string } | { readonly path: string; readonly taken: string };

/** The library that goes beside the types file `typesBendFile`. A file there that doesn't start with the library's mark is the developer's own. */
export function libraryFile(files: Files, library: BendLibrary, typesBendFile: string): LibraryFile {
  const shipped = shippedPath(library);
  const text = files.read(shipped);
  if (text === undefined) throw new Error(`bend-bridge: its own ${library.file} is missing at ${shipped} (reinstall @bend-bridge/core)`);
  const path = pathBesideTypes(library, typesBendFile);
  const there = files.read(path);
  return there === undefined || there.startsWith(library.mark) ? { path, text } : { path, taken: `a file of your own is there (bend-bridge's ${library.file} starts with \`${library.mark}\`)` };
}

/** The longest one run of the gate or the compiler may take, in milliseconds: far longer than any should, so that one that never ends is told. */
const RUN_LIMIT = 30 * 60_000;

export type ProveResult =
  | { readonly ok: true; readonly status: string; readonly output: string }
  | { readonly ok: false; readonly reason: "unproven"; readonly unproven: readonly string[]; readonly output: string }
  /** Bend's checker accepts every proof, and the kernel ran out of steps on that of `def`, in `file`. */
  | { readonly ok: false; readonly reason: "out-of-steps"; readonly def: string; readonly file: string; readonly output: string }
  | { readonly ok: false; readonly reason: "bare-constructor" | "failed" | "verdict-failed" | "timed-out"; readonly output: string };

/** `file` and every Bend file it imports, at any depth, with its source. */
export function bendFilesFrom(files: Pick<Files, "read">, file: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  const visit = (path: string): void => {
    const source = found.has(path) ? undefined : files.read(path);
    if (source === undefined) return;
    found.set(path, source);
    for (const item of scanBend(source)) if (item.kind === "import") visit(join(dirname(path), item.path));
  };
  visit(file);
  return found;
}

/** Check `text` as a Bend file at `at` (written, checked without running, removed), without blocking: undefined when every proof checks, else Bend's output. */
export async function checkText(files: Files, start: StartBend, at: string, text: string): Promise<string | undefined> {
  try {
    files.write(at, text);
    const res = await start([basename(at), "--check-only"], dirname(at));
    return res.ok && readBendOutcome(res.out).kind === "checks" ? undefined : res.out;
  } finally {
    files.remove(at);
  }
}

/**
 * Check every law in a laws file (each law followed by its proof), without running its `main`, in one run of Bend.
 * With `verdict`, that run also rechecks with Bend's Lean-proven kernel: it does all that a check without it does, and prints the same of a proof the checker refuses.
 */
export async function proveLaws(files: Files, bend: StartBend, lawsFile: string, { verdict = false }: { readonly verdict?: boolean } = {}): Promise<ProveResult> {
  // Bend reports a law without a proof only as "1 TODO found"; name them first.
  const unproven = unprovenLaws(files.read(lawsFile) ?? "");
  if (unproven.length) return { ok: false, reason: "unproven", unproven, output: "" };
  const cwd = dirname(lawsFile);
  const bare = [...bendFilesFrom(files, lawsFile)].flatMap(([path, source]) =>
    bareConstructors(source).map((b) => `${relative(cwd, path)}:${b.line}: \`case ${b.name}\` matches every case; write the constructor with braces and its import's name, e.g. \`T.${b.name}{}\``),
  );
  if (bare.length) return { ok: false, reason: "bare-constructor", output: bare.join("\n") };
  const { ok, out: output, isStopped } = await bend([basename(lawsFile), verdict ? "--verdict" : "--check-only"], cwd, RUN_LIMIT);
  if (isStopped) return { ok: false, reason: "timed-out", output: `Bend was still checking after ${RUN_LIMIT / 60_000} minutes and was stopped. It gave no answer: the laws are neither proven nor false.` };
  const outcome = readBendOutcome(output);
  if (outcome.kind === "out-of-steps") return { ok: false, reason: "out-of-steps", def: outcome.def, file: outcome.file === undefined ? lawsFile : join(cwd, outcome.file), output };
  if (!ok || outcome.kind !== "checks") return { ok: false, reason: isKernelRefusal(output) ? "verdict-failed" : "failed", output };
  return { ok: true, status: provenStatus(verdict), output };
}

/** What a build says of laws that are all proven: with `verdict`, by the kernel too. */
export const provenStatus = (verdict: boolean): string => `ALL PROOFS CHECK${verdict ? " (also --verdict, the Lean-proven kernel)" : ""}`;

export type CompileResult = { readonly ok: true; readonly js: string; readonly output: string } | { readonly ok: false; readonly output: string };

/**
 * Compile a Bend module to an ES module with Bend's own compiler (output unmodified), and return its text.
 * Bend writes it to a hidden file beside the module, which is removed: the caller writes the text
 * where it belongs, once every step has succeeded.
 */
export async function compileModule(files: Files, bend: StartBend, bendFile: string): Promise<CompileResult> {
  const staged = `.${basename(bendFile, ".bend")}.bend-bridge-staged.mjs`;
  const at = join(dirname(bendFile), staged);
  try {
    const res = await bend([basename(bendFile), "-o", staged], dirname(bendFile), RUN_LIMIT);
    if (res.isStopped) return { ok: false, output: `Bend was still compiling after ${RUN_LIMIT / 60_000} minutes and was stopped.` };
    const js = res.ok ? files.read(at) : undefined;
    return js === undefined ? { ok: false, output: res.out } : { ok: true, js, output: res.out };
  } finally {
    files.remove(at);
  }
}
