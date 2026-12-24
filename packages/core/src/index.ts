/**
 * @bend-bridge/core: the language-neutral half of bend-bridge.
 *
 * - `ir`: the type description targets read host types into
 * - `emitBend`: IR -> Bend data types (+ Map builders)
 * - host IR (`HostFn`, `HostLaw`) -> Bend: `lowerFunctions` / `lowerLaws`, printed by `emitTranslatedModule`
 *   and `emitLawStatements`; every language frontend reads its functions into the same host IR
 * - `findProofs`: tries candidate proofs of each law; `emitFoundProofs` and `emitProofsEntry` write what the gate checks
 * - `readBindings`: compiled Bend module -> callable defs typed in the IR, with their laws
 * - `lemmasOf`: the laws of a Bend file, as facts `findProofs` may rewrite with
 * - `proveLaws` / `compileModule` / `intBendFile` / `natBendFile` / `stringBendFile` / `listBendFile` / `mapBendFile`: the build steps every target runs,
 *   on the `Files` and `Bend` they are given
 * - `nodeFiles` / `nodeBend` / `startNodeBend`: the real disk and bend binary, for the composition root
 * - `bendVersion` / `bendBaseNames`: what bend-bridge asks bend
 *
 * @module
 */
export * from "./ir.ts";
export { bareConstructors, scanBend, type BendItem } from "./bend-source.ts";
export { printDef, printExpr, printLaw, proofStub, usesOf, type Arm, type BendDef, type BendLaw, type Expr, type Param, type Tail } from "./bend-term.ts";
export { bendTypeOf, declsByName, emitBend, INT_ALIAS } from "./emit-bend.ts";
export { exportsOfMjs, lawsOf, readBindings, unprovenLaws, type BendFile, type Binding, type Identity, type Skipped } from "./read-module.ts";
export { atMost, type Limiter } from "./at-most.ts";
export { BendNotFoundError, bendBaseNames, bendVersion, checksAtOnce, nodeBend, startNodeBend, type BendPlace } from "./bend.ts";
export { nodeFiles } from "./node-files.ts";
export type { Bend, BendRun, Files, StartBend } from "./workspace.ts";
export { checkText, compileModule, INT_BEND_PATH, intBendFile, LIST_BEND_PATH, listBendFile, MAP_BEND_PATH, mapBendFile, NAT_BEND_PATH, natBendFile, proveLaws, STRING_BEND_PATH, stringBendFile, type CompileResult, type ProveResult } from "./steps.ts";
export { armOf, callsIn, innerOf, kindOf, lawAsFn, opened, optionalOf, overKind, presentOf, readsOf, type HeldCase, type HostFn, type HostLaw, type Kinds, type Stmt, type Value, type Where } from "./host-ir.ts";
export { hostFromJson, hostToJson } from "./host-json.ts";
export { loopBounds, type LoopBounds } from "./loop-bounds.ts";
export { OPS, type Op, type OpName } from "./ops.ts";
export { checkLawRanges, checkRanges, lawLimits, SAFE_MAX, type Limit, type Range, type RangeFinding } from "./ranges.ts";
export { casesOfType, isBendName, lowerFunctions, lowerLaws, tagsOf, type Case, type DefName, type Signature } from "./lower-host.ts";
export { emitAttempt, emitFoundProofs, emitLawStatements, emitProofsEntry, emitTranslatedModule, readFoundProofs, TRANSLATED_MARK, TRANSLATION_ALIASES, usesAlias, type TranslationImports } from "./emit-translation.ts";
export { findProofs, type Disproof, type FoundProof, type How, type Search, type SearchInput } from "./find-proof.ts";
export { lemmasOf, type Lemma } from "./bend-read.ts";
export { OUTCOME, threw, withOutcomes, type Outcomes } from "./outcomes.ts";
export { evalHost, runHost, type HostRun } from "./run-host.ts";
export { mutantsOf, type Mutant } from "./mutate.ts";
export { readBendOutcome, type BendOutcome } from "./bend-failure.ts";
export type { CheckAnswer, CheckerInput, GoalsAnswer, OpenGoal, ProofChecker, Refused } from "./proof-checker.ts";
export { openBendChecker } from "./checker/bend-checker.ts";
export { openLoadedChecker } from "./checker/loaded-checker.ts";
