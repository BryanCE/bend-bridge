/**
 * What a build needs from the outside world, as the build steps call it. The
 * composition root (the CLI, or your own script) builds the real ones once
 * (`nodeFiles`, `nodeBend`); tests pass in-memory ones.
 *
 * @module
 */

/** The files a build reads and writes. Paths are absolute. */
export type Files = {
  /** A file's text, or undefined when there is no file there. */
  readonly read: (path: string) => string | undefined;
  /** Write text, making folders as needed: all of it, or nothing when the build is stopped half way. A link at `path` is replaced, never followed. */
  readonly write: (path: string, text: string) => void;
  /** Delete a file; nothing happens when there is none. */
  readonly remove: (path: string) => void;
  /**
   * The same string for the same file: through hard links, symlinks (dangling ones too) and
   * letter case where the file system ignores it. A path with no file yet is its folder's
   * identity plus its name, so two spellings of one future file still match.
   */
  readonly identity: (path: string) => string;
  /** The path of the file itself, past every link on the way; `path` when nothing is there. */
  readonly real: (path: string) => string;
  /** A path in the folder of `path` for a file that is written for a moment and removed. No other call gives the same one. */
  readonly passing: (path: string) => string;
};

/** A file or a folder, as the folder that holds it names it. */
export type FolderEntry = { readonly name: string; readonly kind: "file" | "folder" };

/** What a folder holds, and `id`, the same string for the same folder however it is reached. */
export type Folder = { readonly id: string; readonly entries: readonly FolderEntry[] };

/** What a name in a folder is, before any link is followed. */
export type NameKind = FolderEntry["kind"] | "link";

/** How a file stood when it was looked at. `stamp` moves with every write to it, one that puts its size and time back too; `changed` is when it last did, in milliseconds. */
export type FileState = { readonly stamp: string; readonly changed: number };

/** The disk, asked about many files side by side. Nothing here throws: what is not there, or can't be opened, is undefined. */
export type Disk = {
  /** A file's text. */
  readonly read: (path: string) => Promise<string | undefined>;
  /** How the file at `path` stands, without reading it. */
  readonly stateOf: (path: string) => Promise<FileState | undefined>;
  /** What the folder at `path` holds, each link as what it leads to. A link that leads nowhere, round in a circle, or to what can't be opened is left out. */
  readonly list: (path: string) => Promise<Folder | undefined>;
  /** Which of `names` the folder at `path` has, and what each is. A name that differs only in letter case counts, as some disks take it for the same. */
  readonly named: (path: string, names: readonly string[]) => Promise<ReadonlyMap<string, NameKind>>;
  /** The path of what is at `path`, past every link on the way. */
  readonly realOf: (path: string) => Promise<string | undefined>;
  /** When what is at `path` last changed, in milliseconds. A folder changes when a name in it comes or goes, a link when it is made. */
  readonly changedAt: (path: string) => Promise<number | undefined>;
};

/** One run of the bend binary: whether it succeeded, and what it printed. `isStopped` is there when the run was stopped at its time limit: Bend gave no answer, so it isn't `ok` and `out` is empty. */
export type BendRun = { readonly ok: boolean; readonly out: string; readonly isStopped?: true };

/** Run the bend binary with `args` in `cwd`: whether it succeeded, and what it printed. A run that takes longer than `limit`, in milliseconds, is stopped; without one it may take for ever. */
export type StartBend = (args: readonly string[], cwd: string, limit?: number) => Promise<BendRun>;
