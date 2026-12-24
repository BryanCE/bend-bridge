# How bend-bridge is built

A developer tags a TypeScript function and writes laws about it. `bend-ts build` reads the function,
translates it to [Bend](https://github.com/bendlang/bend), finds a proof of each law, has Bend check the
proofs, and compares the translation with the original. The app keeps running its own TypeScript.
[PROVE-TS.md](PROVE-TS.md) has the rules a translation must keep and what comes next. This page says where
things are and why.

## Layers

An import points down this list, never up.

| Layer | Where | What it knows |
|---|---|---|
| Command line and composition root | `packages/ts/src/cli.ts`, `generator/project.ts` | The environment. The only place that builds the real disk, the real `bend` and the app's TypeScript, and hands them down. |
| TypeScript target | `packages/ts/src/generator/` | TypeScript: reads types, functions and laws into core's IR, writes codecs and bindings, words the report. |
| App runtime | `packages/ts/src/runtime/` | What generated code imports. The codecs have no dependencies. |
| Core | `packages/core/src/` | Host IR, its meaning in Bend, number ranges, the proof search, the build steps every language shares. No host language. |
| Bend libraries | `packages/core/bend/` | `Int` and the lemmas found proofs use, each proven in Bend. |

Core code that reads a file or starts a program takes it as a parameter. The lint rules in `.oxlintrc.json` refuse
`node:fs`, `node:child_process` and `process` everywhere but the adapters.

## Seams

| Seam | Type | What fills it |
|---|---|---|
| Disk | `Files` | `nodeFiles`, or a map in memory in tests |
| Installed Bend | `InstalledBend`: `run`, `version`, `baseNames` | `nodeBend`, or a stub in tests |
| Checking a guess | `ProofChecker` | `openLoadedChecker`: Bend's own checker, loaded once in a worker thread, used when the installed Bend is the same version. `openBendChecker`: one run of the installed `bend` a check. |
| Host language | `HostFn`, `HostLaw`, `TypeSet` | The TypeScript reader today. A second language reads into the same IR. |

The checker seam exists because the two sides have different trust. The loaded checker answers in milliseconds
and gives hints. The installed Bend decides.

## Steps of a build

1. **Read.** TypeScript's own errors stop the build first. Then types, functions and laws are read into the IR,
   and everything that can't be translated is listed with a fix.
2. **Run the laws** on the developer's own functions. A false law ends here with a small counterexample.
3. **Translate** functions and laws to Bend.
4. **Prove.** The last build's proofs are tried first, then the search looks for the rest. The installed Bend
   checks every proof in one file, with `--verdict` also by its kernel, which is itself proven in Lean.
5. **Compile** the translation with Bend's own compiler, output untouched. This runs beside the proving.
6. **Compare** original, core's reading of it and compiled Bend on the same inputs, and try the laws on
   deliberately broken copies of each function. Then write the report and the lock.

The Bend files are written before the proof, because Bend reads them. Files the app sees are written only after
every proof and compile passed, and are put back if the comparison fails.

The proofs found are saved even when a law stays open, so the next build searches only for the rest.

A build with nothing changed ends before step 1. "Nothing" means every source file, every tsconfig in the
chain, the package lock file, the config, the seed, the versions of Bend, TypeScript and bend-ts, and the hash of every
output. Where something did change, proving and compiling still keep their last result when the Bend files they read are
the same.

## What is trusted

A passing build claims two things: the Bend translation obeys the laws, and it agreed with the original on every
input compared. It rests on:

- **The reader and the translator.** Nothing proves them. The comparison in step 6 tests them in every build, and
  `bench/fuzz.ts` tests them on random functions.
- **The codecs**, which check every value on its way into Bend and out.
- **The installed Bend**, its compiler and its kernel.

The loaded checker, the search and the saved proofs are not on that list. A bug in one can lose a proof or waste
time. It can't make a false law pass, because the installed Bend checks the finished file. For the same reason a law
is called false only after the installed Bend confirms it, and a timeout or a crash never counts as an answer.

## Numbers and text

| | Bend | JavaScript |
|---|---|---|
| `Nat` | whole, 0 to 2^48 - 1 when compiled; stops past that | exact to 2^53 - 1 |
| `Int` | bend-bridge's `int.bend`, same limit either side of 0 | same |
| `U32` | 32 bits, wraps | needs `>>> 0` |
| `String` | a list of characters | UTF-16 units |

Every operation whose JavaScript meaning differs is refused with a fix, or its limit is printed under the law. An
unknown tag passed to compiled Bend runs the last branch in silence, which is why the codecs check everything first.

## How it is tested

| What | Where |
|---|---|
| Each form that is read, refused and lowered | `packages/*/test`, no Bend where none is needed |
| Whole builds | `packages/ts/test/*.test.ts` on fresh copies of `examples/`, and every example in `examples.test.ts` |
| Both checkers answer alike | `packages/core/test/checker/parity.test.ts`, on recorded checks of two examples |
| Wrong translations | `translation-fuzz.test.ts` on a fixed seed, `bun bench/fuzz.ts` for long runs |
| Codecs against hostile input | `fuzz.test.ts` |
| Speed | `speed.test.ts` limits how often a build starts Bend. `bun run bench` measures every example, and `bun run bench:compare` fails when one got slower or lost a proof. |
