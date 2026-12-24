/**
 * What a build needs from the outside world, as the build steps call it. The
 * composition root (the CLI, or your own script) builds the real ones once
 * (`nodeFiles`, `nodeBend`, `startNodeBend`); tests pass in-memory ones.
 *
 * @module
 */

/** The files a build reads and writes. Paths are absolute. */
export type Files = {
  /** A file's text, or undefined when there is no file there. */
  readonly read: (path: string) => string | undefined;
  /** Write text, making folders as needed. A link at `path` is replaced, never followed. */
  readonly write: (path: string, text: string) => void;
  /** Delete a file; nothing happens when there is none. */
  readonly remove: (path: string) => void;
  /**
   * The same string for the same file: through hard links, symlinks (dangling ones too) and
   * letter case where the file system ignores it. A path with no file yet is its folder's
   * identity plus its name, so two spellings of one future file still match.
   */
  readonly identity: (path: string) => string;
};

/** One run of the bend binary: whether it succeeded, and what it printed. `isStopped` is there when the run was stopped at its time limit: Bend gave no answer, so it isn't `ok` and `out` is empty. */
export type BendRun = { readonly ok: boolean; readonly out: string; readonly isStopped?: true };

/** Run the bend binary with `args` in `cwd`: whether it succeeded, and what it printed. */
export type Bend = (args: readonly string[], cwd: string) => BendRun;

/** Start the bend binary as {@link Bend} runs it, without waiting: what that returns, once it is done. A run that takes longer than `limit`, in milliseconds, is stopped; without one it may take for ever. */
export type StartBend = (args: readonly string[], cwd: string, limit?: number) => Promise<BendRun>;
