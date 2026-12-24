/**
 * The one walk of a folder's files, and which of them are sources of the app.
 *
 * @module
 */
import { join } from "node:path";
import { PASSING, writerOf, type Disk, type Files, type Folder } from "@bend-bridge/core/host";
import { CONFIG_FILE } from "./config.ts";
import type { Plan } from "./plan.ts";

/** The folders a walk stays out of: packages, and hidden ones. TypeScript leaves them out too. */
export const isLeftOut = (name: string): boolean => name === "node_modules" || name.startsWith(".");

/**
 * Every file under `folder`, at any depth, whose name `isWanted`. Each level's folders are listed side by side. A folder reached twice
 * counts where it is met first, by depth and then by name: a link can lead back to a folder above it. A folder below `folder` that
 * `isSkipped` is left out, with all it holds.
 */
export async function filesUnder(list: Disk["list"], folder: string, isWanted: (name: string) => boolean, isSkipped: (held: Folder) => boolean = () => false): Promise<readonly string[]> {
  const seen = new Set<string>();
  const found: string[] = [];
  for (let level: readonly string[] = [folder]; level.length > 0; ) {
    const listed = await Promise.all(level.map(async (at) => ({ at, held: await list(at) })));
    const next: string[] = [];
    for (const { at, held } of listed) {
      if (!held || seen.has(held.id)) continue;
      seen.add(held.id);
      if (at !== folder && isSkipped(held)) continue;
      for (const { name, kind } of held.entries) {
        if (kind === "folder" && !isLeftOut(name)) next.push(join(at, name));
        if (kind === "file" && isWanted(name)) found.push(join(at, name));
      }
    }
    level = next.sort();
  }
  return found.sort();
}

/** A TypeScript file that can hold a function to prove, or a law. */
const TS_SOURCE = /(?<!\.d)\.[cm]?tsx?$/;

/** Every TypeScript source under the app's folder and in the folders `prove` lists, whether or not the project has it. A folder below the app's with a config of its own is another app. */
export async function sourcesOf(list: Disk["list"], { root, prove }: Pick<Plan, "root" | "prove">): Promise<readonly string[]> {
  const isSource = (name: string): boolean => TS_SOURCE.test(name) && !name.startsWith(PASSING);
  const found = await Promise.all([
    filesUnder(list, root, isSource, ({ entries }) => entries.some(({ name }) => name === CONFIG_FILE)),
    ...prove.map(async ({ kind, path }) => (kind === "folder" ? filesUnder(list, path, isSource) : [])),
  ]);
  return [...new Set(found.flat())];
}

/** Remove from `folders` what a build that was killed left there: files that one writes for a moment, of a process that isn't running. */
export async function sweep(list: Disk["list"], { remove }: Pick<Files, "remove">, folders: Iterable<string>, isRunning: (id: number) => boolean): Promise<void> {
  const isLeft = (name: string): boolean => {
    const writer = writerOf(name);
    return name.startsWith(PASSING) && (writer === undefined || !isRunning(writer));
  };
  await Promise.all([...new Set(folders)].map(async (folder) => {
    for (const { name, kind } of (await list(folder))?.entries ?? []) if (kind === "file" && isLeft(name)) remove(join(folder, name));
  }));
}
