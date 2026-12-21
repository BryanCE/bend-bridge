/**
 * @bend-bridge/core: the language-neutral half of bend-bridge.
 *
 * - `ir`: the type description targets read host types into
 * - `emitBend`: IR -> Bend data types (+ Map builders)
 * - `readBindings`: compiled Bend module -> callable defs typed in the IR, with their laws
 * - `proveLaws` / `compileModule` / `shipIntBend`: the build steps every target runs
 * - `runBend` / `findBend` / `bendVersion` / `bendBaseNames`: the bend binary
 *
 * @module
 */
export * from "./ir.ts";
export { scanBend, type BendItem } from "./bend-source.ts";
export { bendTypeOf, declsByName, emitBend, INT_ALIAS } from "./emit-bend.ts";
export { exportsOfMjs, lawsOf, readBindings, unprovenLaws, type BendFile, type Binding, type Skipped } from "./read-module.ts";
export { BendNotFoundError, bendBaseNames, bendVersion, findBend, runBend, type BendCommand } from "./bend.ts";
export { compileModule, INT_BEND_PATH, proveLaws, shipIntBend, type ProveResult } from "./steps.ts";
