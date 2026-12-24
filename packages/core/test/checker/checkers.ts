// The two checkers over one translated module, and what the tests ask both of.
import { cpSync, mkdtempSync, readdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { LIST_BEND_PATH, NAT_BEND_PATH, nodeFiles, startNodeBend, STRING_BEND_PATH, type CheckerInput } from "../../src/index.ts";

export const files = nodeFiles(process.platform);
export const installed = startNodeBend({ bendBin: process.env.BEND_BIN, home: homedir(), platform: process.platform });

/** A new folder with the Bend files of `folders`, each in this folder, and the libraries they import. */
export function moduleFolder(...folders: readonly string[]): string {
  const folder = mkdtempSync(join(tmpdir(), "bend-checker-"));
  for (const from of folders) for (const file of readdirSync(join(import.meta.dir, from))) cpSync(join(import.meta.dir, from, file), join(folder, file));
  for (const library of [NAT_BEND_PATH, STRING_BEND_PATH, LIST_BEND_PATH]) cpSync(library, join(folder, library.slice(library.lastIndexOf("/") + 1)));
  return folder;
}

/** What a checker of the module in `folder` is opened on. No check here takes long, so only a runaway one meets the limit. */
export const inputFor = (folder: string, bend = installed, limit = 120_000): CheckerInput => ({
  files,
  bend,
  folder,
  module: "./proven-ts.bend",
  imports: { types: "./types.bend", int: undefined, lemmas: "./nat.bend", strings: "./string.bend", lists: "./list.bend" },
  limit,
});
