/**
 * @bend-bridge/core: the language-neutral half of bend-bridge.
 *
 * - `ir`: the type description targets read host types into
 * - `emitBend`: IR -> Bend data types (+ Map builders)
 * - `readBindings`: compiled Bend module -> callable defs typed in the IR, with their laws
 * - `proveLaws` / `compileModule` / `intBendFile`: the build steps every target runs, on the
 *   `Files` and `Bend` they are given
 * - `nodeFiles` / `nodeBend`: the real disk and bend binary, for the composition root
 * - `bendVersion` / `bendBaseNames`: what bend-bridge asks bend
 *
 * @module
 */
export * from "./ir.ts";
export { scanBend, type BendItem } from "./bend-source.ts";
export { bendTypeOf, declsByName, emitBend, INT_ALIAS } from "./emit-bend.ts";
export { exportsOfMjs, lawsOf, readBindings, unprovenLaws, type BendFile, type Binding, type Identity, type Skipped } from "./read-module.ts";
export { BendNotFoundError, bendBaseNames, bendVersion, nodeBend, type BendPlace } from "./bend.ts";
export { nodeFiles } from "./node-files.ts";
export type { Bend, Files } from "./workspace.ts";
export { compileModule, INT_BEND_PATH, intBendFile, proveLaws, type CompileResult, type ProveResult } from "./steps.ts";
