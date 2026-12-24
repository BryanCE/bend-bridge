/**
 * @bend-bridge/core/host: the machine a build runs on, and what tells whether a build has anything to do.
 *
 * - `Files` / `Disk` / `StartBend`: what the build steps need from the outside world
 * - `nodeFiles` / `nodeDisk` / `nodeBend`: the real disk and bend binary, for the composition root
 * - `bendFilesFrom` / `TRANSLATED_MARK`: which Bend files a file imports, and which bend-bridge wrote
 * - `digestOf` / `digestOfText` / `bendStepKey`: whether a build's or a step's inputs are as they were
 *
 * A command loads this at once, and the rest of the package only when there is something to build: nothing here may import the
 * translation, the search or the checker.
 *
 * @module
 */
export { bendFilesFrom, TRANSLATED_MARK } from "./bend-files.ts";
export { BendNotFoundError, checksAtOnce, nodeBend, type BendPlace, type InstalledBend } from "./bend.ts";
export { nodeDisk, nodeFiles } from "./node-files.ts";
export { bendStepKey, digestOf, digestOfText } from "./step-key.ts";
export type { BendRun, Disk, Files, FileState, Folder, FolderEntry, StartBend } from "./workspace.ts";
