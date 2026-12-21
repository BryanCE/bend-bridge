/**
 * @bend-bridge/ts/generator: reads your TS types and writes the Bend types,
 * codecs and typed bindings. Used by the `bend-ts` CLI; import it to run a
 * build from your own scripts. Needs `typescript` 7 installed.
 *
 * @module
 */
export { build, BuildError, parseConfig, type BuildInput, type BuildResult, type Config } from "./build.ts";
export { buildProject } from "./project.ts";
export { emitBindings, emitCodecs, type EmitOptions } from "./emit.ts";
export { readTypes } from "./read-types.ts";
