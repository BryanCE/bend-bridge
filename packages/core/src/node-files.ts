/**
 * The {@link Files} and the {@link Disk} a build uses on a real disk.
 *
 * @module
 */
import { lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, type BigIntStats, type Dirent, type Stats } from "node:fs";
import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { atMost } from "./at-most.ts";
import { passingName } from "./passing-files.ts";
import type { Disk, Files, FolderEntry, NameKind } from "./workspace.ts";

/** How many links one path may pass through before it counts as a loop. */
const MAX_LINKS = 40;

/** Whether this platform's default file systems ignore letter case (Windows, macOS). */
const foldsCase = (platform: NodeJS.Platform): boolean => platform === "win32" || platform === "darwin";

/** A file's bytes as text, decoded as TypeScript does: UTF-16 where they start with that byte order mark, else UTF-8. The mark is no part of the text. */
export function textOf(bytes: Uint8Array): string {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(encoding).decode(bytes);
}

/** How many passing files this process has named. */
let named = 0;
const passing = (path: string): string => join(dirname(path), passingName(process.pid, ++named, basename(path)));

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
    read: (path) => (statSync(path, { throwIfNoEntry: false })?.isFile() ? textOf(readFileSync(path)) : undefined),
    write: (path, text) => {
      mkdirSync(dirname(path), { recursive: true });
      const whole = passing(path);
      try {
        writeFileSync(whole, text);
        // This takes the place of a link too.
        renameSync(whole, path);
      } catch (error) {
        rmSync(whole, { force: true });
        throw error;
      }
    },
    remove: (path) => rmSync(path, { force: true }),
    identity: (path) => identity(path),
    real: (path) => (statSync(path, { throwIfNoEntry: false }) ? realpathSync(path) : path),
    passing,
  };
}

/** The most questions a {@link nodeDisk} asks at once: enough that a disk slow to answer isn't waited for one file at a time. */
const AT_ONCE = 32;

/** Up to this many names, a {@link nodeDisk} asks about each: a folder above the project can hold thousands. */
const FEW_NAMES = 3;

const kindOf = (at: Dirent | Stats): NameKind => (at.isSymbolicLink() ? "link" : at.isDirectory() ? "folder" : "file");

/** When a file last changed. The second time is the system's own, which no program can set back. */
const lastChange = ({ mtimeMs, ctimeMs }: BigIntStats): number => Math.max(Number(mtimeMs), Number(ctimeMs));

const isNotThere = (error: unknown): boolean => error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");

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
  /** What each of `names` is, asked one by one. */
  const askedEach = async (folder: string, names: readonly string[]): Promise<ReadonlyMap<string, NameKind>> => {
    const asked = await Promise.all(names.map(async (name) => ({ name, at: await ask(() => lstat(join(folder, name))) })));
    return new Map(asked.flatMap(({ name, at }) => (at ? [[name, kindOf(at)] as const] : [])));
  };
  return {
    read: (path) => ask(async () => textOf(await readFile(path))),
    stateOf: async (path) => {
      const at = await ask(() => stat(path, { bigint: true }));
      return at?.isFile() ? { stamp: [at.ino, at.size, at.mtimeNs, at.ctimeNs].join(":"), changed: lastChange(at) } : undefined;
    },
    list: async (path) => {
      const [at, entries] = await Promise.all([ask(() => stat(path, { bigint: true })), ask(() => readdir(path, { withFileTypes: true }))]);
      if (!at || !entries) return undefined;
      const known = await Promise.all(entries.map((entry) => entryAt(path, entry)));
      return { id: `${at.dev}:${at.ino}`, entries: known.filter((entry) => entry !== undefined) };
    },
    named: async (folder, names) => {
      if (names.length <= FEW_NAMES) return askedEach(folder, names);
      try {
        const held = await inTurn(() => readdir(folder, { withFileTypes: true }));
        const [exact, anyCase] = [new Map(held.map((entry) => [entry.name, entry])), new Map(held.map((entry) => [entry.name.toLowerCase(), entry]))];
        return new Map(names.flatMap((name) => {
          const entry = exact.get(name) ?? anyCase.get(name.toLowerCase());
          return entry ? [[name, kindOf(entry)] as const] : [];
        }));
      } catch (error) {
        // A folder that may not be listed can still be asked about each name.
        return isNotThere(error) ? new Map() : askedEach(folder, names);
      }
    },
    realOf: (path) => ask(() => realpath(path)),
    changedAt: async (path) => {
      const at = await ask(() => lstat(path, { bigint: true }));
      return at && lastChange(at);
    },
  };
}
