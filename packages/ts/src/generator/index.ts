/**
 * @bend-bridge/ts/generator: reads your TS types and `@bend-ts` functions, translates and proves
 * them, and writes the Bend side, the codecs and the typed bindings. Used by the `bend-ts` CLI;
 * import it to run a build from your own scripts. Needs `typescript` 7 installed.
 *
 * @module
 */
export { build, BuildError, checkBuild, parseConfig, type BuildInput, type BuildResult, type CheckInput, type Config } from "./build.ts";
export type { RunTs } from "./checks.ts";
export { buildProject, checkProject } from "./project.ts";
export { emitBindings, emitCodecs, emitProvenEntry, type EmitOptions } from "./emit.ts";
export { LOCK_FILE } from "./lock.ts";
export { readFunctions, TARGET_TAG } from "./read-functions.ts";
export { readTypes } from "./read-types.ts";
export { withProject } from "./ts-project.ts";
