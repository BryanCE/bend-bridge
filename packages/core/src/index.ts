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
 * - `BEND_LIBRARIES`: the Bend libraries bend-bridge ships, one row each; `neededLibraries` and `libraryFile` say which a build ships and where
 * - `searchProofs` / `proveLaws` / `compileModule`: the build steps every target runs, on the `Files` and the bend they are given;
 *   `bendStepKey` says whether one's inputs are as they were
 * - `nodeFiles` / `listFolder` / `nodeBend`: the real disk and bend binary, for the composition root
 *
 * @module
 */
export * from "./ir.ts";
export { bareConstructors, scanBend, type BendItem } from "./bend-source.ts";
export { printDef, printExpr, printLaw, proofStub, usesOf, type Arm, type BendDef, type BendLaw, type DefRole, type Expr, type LiftedRole, type Param, type Tail } from "./bend-term.ts";
export { bendTypeOf, declsByName, emitBend } from "./emit-bend.ts";
export { BEND_LIBRARIES, bendLibrary, INT_ALIAS, neededLibraries, shippedPath, TRANSLATION_ALIASES, type BendLibrary, type LibraryKey } from "./bend-libraries.ts";
export { exportsOfMjs, lawsOf, readBindings, unprovenLaws, type BendFile, type Binding, type Identity, type Skipped } from "./read-module.ts";
export { atMost, type Limiter } from "./at-most.ts";
export { BendNotFoundError, checksAtOnce, nodeBend, type BendPlace, type InstalledBend } from "./bend.ts";
export { listFolder, nodeFiles } from "./node-files.ts";
export type { BendRun, Files, FolderEntry, StartBend } from "./workspace.ts";
export { bendFilesFrom, checkText, compileModule, libraryFile, proveLaws, provenStatus, type CompileResult, type LibraryFile, type ProveResult } from "./steps.ts";
export { bendStepKey, digestOf, digestOfText } from "./step-key.ts";
export { armOf, callsIn, innerOf, kindOf, lawAsFn, opened, optionalOf, overKind, presentOf, readsOf, type HeldCase, type HostFn, type HostLaw, type Kinds, type Stmt, type Value, type Where } from "./host-ir.ts";
export { hostFromJson, hostToJson } from "./host-json.ts";
export { loopBounds, type LoopBounds } from "./loop-bounds.ts";
export { OPS, type Op, type OpName } from "./ops.ts";
export { checkLawRanges, checkRanges, lawLimits } from "./ranges.ts";
export { SAFE_MAX, type Range } from "./ranges/intervals.ts";
export type { Limit, RangeFinding } from "./ranges/path.ts";
export { isBendName } from "./bend-names.ts";
export { casesOfType, tagsOf, type Case } from "./cases.ts";
export { lowerFunctions, lowerLaws } from "./lower-host.ts";
export type { DefName, Signature } from "./lower/values.ts";
export { emitAttempt, emitFoundProofs, emitLawStatements, emitProofsEntry, emitTranslatedModule, readFoundProofs, TRANSLATED_MARK, usesAlias, type TranslationImports } from "./emit-translation.ts";
export { findProofs, type Search, type SearchInput } from "./find-proof.ts";
export { helperLaws, searchProofs, type ProofSearch, type Searched } from "./search-proofs.ts";
export type { Disproof, FoundProof, How, Refutation } from "./proof.ts";
export { lemmasOf, type Lemma } from "./bend-read.ts";
export { OUTCOME, threw, withOutcomes, type Outcomes } from "./outcomes.ts";
export { hostProgram, hostValue, runHost, type HostProgram, type HostRun, type HostValue } from "./run-host.ts";
export { mutantCode, mutantsOf, type Mutant } from "./mutate.ts";
export { readBendOutcome, type BendOutcome } from "./bend-failure.ts";
export type { CheckAnswer, CheckerInput, GoalsAnswer, OpenGoal, ProofChecker, Refused } from "./proof-checker.ts";
export { openBendChecker } from "./checker/bend-checker.ts";
export { openLoadedChecker } from "./checker/loaded-checker.ts";
export { VENDORED_BEND_VERSION } from "./checker/version.ts";
