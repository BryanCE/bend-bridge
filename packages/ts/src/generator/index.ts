/**
 * @bend-bridge/ts/generator: reads your TS types and `@bend-ts` functions, translates and proves
 * them, and writes the Bend side, the codecs and the typed bindings. Used by the `bend-ts` CLI;
 * import it to run a build from your own scripts. Needs `typescript` 7 installed.
 *
 * @module
 */
export { BuildError } from "./build-error.ts";
export { build, checkBuild, type BuildInput, type BuildResult, type CheckInput } from "./build.ts";
export type { RunTs } from "./checks.ts";
export { parseConfig, type Config } from "./config.ts";
export { buildProject, checkProject, type BuildOptions } from "./project.ts";
export { emitBindings, emitCodecs, type EmitOptions } from "./emit.ts";
export { fileHashes, type FileHashes } from "./file-hashes.ts";
export { LOCK_FILE } from "./lock.ts";
export { readFunctions, TARGET_TAG } from "./read-functions.ts";
export { readTypes } from "./read-types.ts";
export { withProject } from "./ts-project.ts";
