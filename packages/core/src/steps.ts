/**
 * The language-neutral build steps every target runs: prove the laws, compile
 * a module, ship int.bend, nat.bend, string.bend, list.bend and map.bend. Each takes the {@link Files} and {@link Bend} (or {@link StartBend}) it uses
 * and returns a result; none exits the process.
 *
 * @module
 */
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { intBendFor } from "./ir.ts";
import { readBendOutcome } from "./bend-failure.ts";
import { bareConstructors, scanBend } from "./bend-source.ts";
import { unprovenLaws } from "./read-module.ts";
import type { Bend, Files, StartBend } from "./workspace.ts";

/** Path of bend-bridge's Int library (bend/int.bend in this package). */
export const INT_BEND_PATH: string = fileURLToPath(new URL("../bend/int.bend", import.meta.url));

/** Path of bend-bridge's lemmas about Nat (bend/nat.bend in this package). */
export const NAT_BEND_PATH: string = fileURLToPath(new URL("../bend/nat.bend", import.meta.url));

/** Path of bend-bridge's lemmas about String (bend/string.bend in this package). */
export const STRING_BEND_PATH: string = fileURLToPath(new URL("../bend/string.bend", import.meta.url));

/** Path of bend-bridge's lemmas about List (bend/list.bend in this package). */
export const LIST_BEND_PATH: string = fileURLToPath(new URL("../bend/list.bend", import.meta.url));

/** Path of bend-bridge's Map library (bend/map.bend in this package). */
export const MAP_BEND_PATH: string = fileURLToPath(new URL("../bend/map.bend", import.meta.url));

/** Where a Bend library of bend-bridge's goes: its path and text, or its path and why it can't go there (a file of the developer's own is already there). */
type LibraryFile = { readonly path: string; readonly text: string } | { readonly path: string; readonly taken: string };

/** The library bend-bridge ships at `shipped`, to go at `path`. Every version of it starts with `mark`: a file at `path` that starts otherwise is the developer's own. */
function libraryAt(files: Files, path: string, shipped: string, mark: string): LibraryFile {
  const name = basename(shipped);
  const text = files.read(shipped);
  if (text === undefined) throw new Error(`bend-bridge: its own ${name} is missing at ${shipped} (reinstall @bend-bridge/core)`);
  const there = files.read(path);
  return there === undefined || there.startsWith(mark) ? { path, text } : { path, taken: `a file of your own is there (bend-bridge's ${name} starts with \`${mark}\`)` };
}

/** The int.bend that goes beside the types file `typesBendFile` (see {@link intBendFor}). */
export const intBendFile = (files: Files, typesBendFile: string): LibraryFile => libraryAt(files, intBendFor(typesBendFile), INT_BEND_PATH, "# bend-bridge Int:");

/** The nat.bend that goes beside the types file `typesBendFile`, for proofs to import. */
export const natBendFile = (files: Files, typesBendFile: string): LibraryFile => libraryAt(files, join(dirname(typesBendFile), "nat.bend"), NAT_BEND_PATH, "# bend-bridge Nat:");

/** The string.bend that goes beside the types file `typesBendFile`, for proofs and map.bend to import. */
export const stringBendFile = (files: Files, typesBendFile: string): LibraryFile => libraryAt(files, join(dirname(typesBendFile), "string.bend"), STRING_BEND_PATH, "# bend-bridge String:");

/** The list.bend that goes beside the types file `typesBendFile`, for proofs to import. */
export const listBendFile = (files: Files, typesBendFile: string): LibraryFile => libraryAt(files, join(dirname(typesBendFile), "list.bend"), LIST_BEND_PATH, "# bend-bridge List:");

/** The map.bend that goes beside the types file `typesBendFile`, for functions and laws that use a map value to import. */
export const mapBendFile = (files: Files, typesBendFile: string): LibraryFile => libraryAt(files, join(dirname(typesBendFile), "map.bend"), MAP_BEND_PATH, "# bend-bridge Map:");

export type ProveResult =
  | { readonly ok: true; readonly status: string; readonly output: string }
  | { readonly ok: false; readonly reason: "unproven"; readonly unproven: readonly string[]; readonly output: string }
  /** Bend's checker accepts every proof, and the kernel ran out of steps on that of `def`, in `file`. */
  | { readonly ok: false; readonly reason: "out-of-steps"; readonly def: string; readonly file: string; readonly output: string }
  | { readonly ok: false; readonly reason: "bare-constructor" | "failed" | "verdict-failed"; readonly output: string };

/** `file` and every Bend file it imports, at any depth, with its source. */
function withImports(files: Files, file: string): ReadonlyMap<string, string> {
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
  if (!res.ok || readBendOutcome(res.out).kind !== "checks") return { ok: false, reason: "failed", output: res.out };
  let status = "ALL PROOFS CHECK";
  let output = res.out;
  if (opts.verdict) {
    const v = bend([basename(lawsFile), "--verdict"], cwd);
    output += `\n${v.out}`;
    const outcome = readBendOutcome(v.out);
    if (outcome.kind === "out-of-steps") return { ok: false, reason: "out-of-steps", def: outcome.def, file: outcome.file === undefined ? lawsFile : join(cwd, outcome.file), output };
    if (!v.ok || outcome.kind !== "checks") return { ok: false, reason: "verdict-failed", output };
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
