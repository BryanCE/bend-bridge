/**
 * Which files bend-ts.json's "prove" selects. Pure: it compares paths and never reads the disk.
 *
 * @module
 */
import { resolve } from "node:path";

export type ProveEntry = { readonly kind: "file"; readonly path: string } | { readonly kind: "folder"; readonly path: string };

/** What a pattern that selects a folder ends in. */
const FOLDER = "/**";

const slashed = (path: string): string => path.replace(/\\/g, "/");

/** Whether `file` is a laws file, which holds laws and never a function to prove. */
export const isLawsFile = (file: string): boolean => file.endsWith(".laws.ts");

/** bend-ts.json's "prove" patterns, resolved against `root`: the entries, or why one pattern is wrong. */
export function proveEntries(patterns: readonly string[], root: string): { readonly entries: readonly ProveEntry[] } | { readonly problem: string } {
  const entries: ProveEntry[] = [];
  for (const pattern of patterns) {
    const written = slashed(pattern);
    const kind = written.endsWith(FOLDER) ? "folder" : "file";
    const path = kind === "folder" ? written.slice(0, -FOLDER.length) : written;
    if (path.includes("*")) return { problem: `"prove" entry "${pattern}" isn't a file or a folder ending in ${FOLDER}` };
    entries.push({ kind, path: slashed(resolve(root, path)) });
  }
  return { entries };
}

/** Whether the absolute `file` is listed: it is a listed file, or sits under a listed folder at any depth. */
export function listed(entries: readonly ProveEntry[], file: string): boolean {
  if (isLawsFile(file)) return false;
  const path = slashed(resolve(file));
  return entries.some((e) => (e.kind === "file" ? path === e.path : path.startsWith(`${e.path}/`)));
}
