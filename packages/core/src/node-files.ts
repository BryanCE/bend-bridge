/**
 * The {@link Files} a build uses on a real disk.
 *
 * @module
 */
import { lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import type { Files } from "./workspace.ts";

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
