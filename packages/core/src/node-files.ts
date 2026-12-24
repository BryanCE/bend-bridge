/**
 * The {@link Files} and the {@link Disk} a build uses on a real disk.
 *
 * @module
 */
import { lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync, type Dirent } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { atMost } from "./at-most.ts";
import type { Disk, Files, FolderEntry } from "./workspace.ts";

/** How many links one path may pass through before it counts as a loop. */
const MAX_LINKS = 40;

/** Whether this platform's default file systems ignore letter case (Windows, macOS). */
const foldsCase = (platform: NodeJS.Platform): boolean => platform === "win32" || platform === "darwin";

/**
 * The disk, for `platform` (it decides letter case for files not written yet).
 * A file that exists is its device and inode, so hard links and symlinks to it match.
 */
export function nodeFiles(platform: NodeJS.Platform): Files {
  const identity = (path: string, links = 0): string => {
    const p = resolve(path);
    const real = statSync(p, { bigint: true, throwIfNoEntry: false });
    if (real) return `file:${real.dev}:${real.ino}`;
    const link = lstatSync(p, { throwIfNoEntry: false });
    // A dangling link is where writing would put the file: its target.
    if (link?.isSymbolicLink() && links < MAX_LINKS) return identity(resolve(dirname(p), readlinkSync(p)), links + 1);
    const parent = dirname(p);
    const name = foldsCase(platform) ? basename(p).toLowerCase() : basename(p);
    return parent === p ? `root:${p}` : `${identity(parent, links)}/${name}`;
  };
  return {
    read: (path) => (statSync(path, { throwIfNoEntry: false })?.isFile() ? readFileSync(path, "utf8") : undefined),
    write: (path, text) => {
      mkdirSync(dirname(path), { recursive: true });
      if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) rmSync(path);
      writeFileSync(path, text);
    },
    remove: (path) => rmSync(path, { force: true }),
    identity: (path) => identity(path),
  };
}

/** The most questions a {@link nodeDisk} asks at once: enough that a disk slow to answer isn't waited for one file at a time. */
const AT_ONCE = 32;

/** What `ask` gives; undefined when it fails. */
const unlessFails = async <Answer>(ask: () => Promise<Answer>): Promise<Answer | undefined> => {
  try {
    return await ask();
  } catch {
    return undefined;
  }
};

/** The disk, asked side by side. */
export function nodeDisk(): Disk {
  const inTurn = atMost(AT_ONCE);
  const ask = <Answer>(question: () => Promise<Answer>): Promise<Answer | undefined> => unlessFails(() => inTurn(question));
  const entryAt = async (folder: string, entry: Dirent): Promise<FolderEntry | undefined> => {
    const what = entry.isSymbolicLink() ? await ask(() => stat(join(folder, entry.name))) : entry;
    const kind = what?.isDirectory() ? "folder" : what?.isFile() ? "file" : undefined;
    return kind && { name: entry.name, kind };
  };
  return {
    read: (path) => ask(() => readFile(path, "utf8")),
    stateOf: async (path) => {
      const at = await ask(() => stat(path, { bigint: true }));
      // The last time is the system's own, which no program can set back.
      return at?.isFile() ? { stamp: [at.ino, at.size, at.mtimeNs, at.ctimeNs].join(":"), changed: Math.max(Number(at.mtimeMs), Number(at.ctimeMs)) } : undefined;
    },
    list: async (path) => {
      const [at, entries] = await Promise.all([ask(() => stat(path, { bigint: true })), ask(() => readdir(path, { withFileTypes: true }))]);
      if (!at || !entries) return undefined;
      const known = await Promise.all(entries.map((entry) => entryAt(path, entry)));
      return { id: `${at.dev}:${at.ino}`, entries: known.filter((entry) => entry !== undefined) };
    },
  };
}
