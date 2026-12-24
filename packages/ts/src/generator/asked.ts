/**
 * What TypeScript asks of the disk while it reads an app: every path it looks at, found or not. That is all its answer can depend on,
 * by its own rules for packages, `paths`, `extends` and the rest, so bend-ts needs none of those rules to tell whether anything changed.
 *
 * @module
 */
import { isAbsolute, resolve } from "node:path";
import { serverFS, type FileSystemCallbacks } from "typescript/fs";

export type Asked = {
  /** The files whose text it read. */
  readonly read: readonly string[];
  /** The folders it listed. */
  readonly listed: readonly string[];
  /** The paths it looked for a file or a folder at, or followed links from. */
  readonly looked: readonly string[];
};

/** The answers for TypeScript, all of which leave the question to the disk, and what was asked so far. */
export function askedOf(): { readonly fs: FileSystemCallbacks; readonly asked: () => Asked } {
  const [read, listed, looked] = [new Set<string>(), new Set<string>(), new Set<string>()];
  const noted = (paths: Set<string>) => (path: string): typeof serverFS.useOS => {
    // The library files inside the compiler have no path on the disk.
    if (isAbsolute(path)) paths.add(resolve(path));
    return serverFS.useOS;
  };
  return {
    fs: {
      readFile: noted(read),
      getAccessibleEntries: noted(listed),
      fileExists: noted(looked),
      directoryExists: noted(looked),
      realpath: noted(looked),
      stat: noted(looked),
      writeFile: serverFS.useOS,
      removeFile: serverFS.useOS,
    },
    asked: () => ({ read: [...read], listed: [...listed], looked: [...looked] }),
  };
}
