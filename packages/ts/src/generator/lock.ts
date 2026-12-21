/**
 * The build's fingerprint, `bend-ts.lock.json`: a hash of every input the proof depends on (the
 * config, the types, the translated sources, the laws and proofs, every app file those take a
 * declaration from, the Bend modules, bend's and bend-ts's versions) and of every file it wrote.
 * `bend-ts check` fails when any of them changed since the last build, so an app can't ship a
 * proven module whose sources moved on.
 *
 * @module
 */
import { createHash } from "node:crypto";
import type { Files } from "@bend-bridge/core";

/** The lock file's name, beside bend-ts.json. */
export const LOCK_FILE = "bend-ts.lock.json";

/** What a build depended on and wrote: versions, and a hash per file (paths relative to the config folder). */
export type Lock = { readonly bend: string; readonly bendTs: string; readonly inputs: Readonly<Record<string, string>>; readonly outputs: Readonly<Record<string, string>> };

/** A file's content hash; a missing file hashes as "missing". */
const hashOf = (files: Files, path: string): string => {
  const text = files.read(path);
  return text === undefined ? "missing" : createHash("sha256").update(text).digest("hex");
};

/** The lock for these inputs and outputs (absolute paths), shown relative to the config folder by `show`. */
export function lockOf(files: Files, versions: { readonly bend: string; readonly bendTs: string }, inputs: readonly string[], outputs: readonly string[], show: (f: string) => string): Lock {
  const table = (paths: readonly string[]) => Object.fromEntries([...new Set(paths)].sort().map((f) => [show(f), hashOf(files, f)]));
  return { ...versions, inputs: table(inputs), outputs: table(outputs) };
}

/** The lock file's text. */
export const lockText = (lock: Lock): string => `${JSON.stringify(lock, null, 2)}\n`;

const isTable = (x: unknown): x is Record<string, string> => typeof x === "object" && x !== null && !Array.isArray(x) && Object.values(x).every((v) => typeof v === "string");

/** A lock file's text as a {@link Lock}, or undefined when it isn't one. */
export function parseLock(text: string): Lock | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof raw !== "object" || raw === null || !("bend" in raw) || !("bendTs" in raw) || !("inputs" in raw) || !("outputs" in raw)) return undefined;
  const { bend, bendTs, inputs, outputs } = raw;
  return typeof bend === "string" && typeof bendTs === "string" && isTable(inputs) && isTable(outputs) ? { bend, bendTs, inputs, outputs } : undefined;
}

/** What differs between the last build's lock and now: each changed, added or removed entry, as a line. */
export function lockChanges(last: Lock, now: Lock): string[] {
  const out: string[] = [];
  if (last.bend !== now.bend) out.push(`bend changed: ${last.bend} -> ${now.bend}`);
  if (last.bendTs !== now.bendTs) out.push(`bend-ts changed: ${last.bendTs} -> ${now.bendTs}`);
  for (const [kind, a, b] of [["input", last.inputs, now.inputs], ["output", last.outputs, now.outputs]] as const) {
    for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (a[f] === b[f]) continue;
      out.push(a[f] === undefined ? `new ${kind}: ${f}` : b[f] === undefined ? `${kind} gone: ${f}` : b[f] === "missing" ? `${kind} deleted: ${f}` : `${kind} changed: ${f}`);
    }
  }
  return out;
}
