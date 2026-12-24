# What language the compiler should be in

Research only: not a task, a decision or a direction. The plan is docs/PROVE-TS.md, and it wins.

The question: should the compiler move from TypeScript to C, with SDKs for TypeScript, Go and Java on top, and should today's code go?

**What I found.** A shared core does not need another language. It needs a fixed format between the core and each language's reader.
If our core took no time at all, a from-scratch build would be 1.10 to 1.36 times as fast. Bend's checker and the installed `bend`
take about half of the build, and neither is ours. No other full build of Bend's checker turned up.

## 1. Where the time goes

Measured 2026-12-24 on copies of three examples, on the Linux disk, with the built packages copied from the working tree that morning
(one missing export added by hand). `flags` is the usual yardstick, `access` has the most source of the examples that build, `seats` took
longest of those in a single pass over all of them.
**The machine was loaded** (load 11 to 17 on 24 cores), so wall times are too high. Each app was built four times and the fastest run is
broken down below.

How: timers added to the copy around each step and each question to the checker thread, on the steady clock. A small wrapper around `bend`,
`tsc` and `bun` logged each program's time. The best untimed runs were 3.35 s, 2.20 s and 3.13 s.

| Share of a from-scratch build | flags, 4.56 s | access, 2.88 s | seats, 3.87 s |
|---|---|---|---|
| **Our core**: search, without the checker | 1.135 s, 24.9% | 0.182 s, 6.3% | 0.895 s, 23.1% |
| **Our core**: lowering and ranges | 0.053 s, 1.2% | 0.052 s, 1.8% | 0.032 s, 0.8% |
| Bend's checker in our thread, with the wait for its answers | 1.584 s, 34.7% | 0.829 s, 28.8% | 1.294 s, 33.4% |
| Installed `bend --verdict` | 0.809 s, 17.7% | 0.655 s, 22.8% | 0.737 s, 19.0% |
| TypeScript's process and our reader | 0.350 s, 7.7% | 0.436 s, 15.2% | 0.374 s, 9.7% |
| Running the app's laws | 0.175 s, 3.8% | 0.231 s, 8.0% | 0.151 s, 3.9% |
| Comparing: the app again, beside our broken copies | 0.208 s, 4.6% | 0.249 s, 8.7% | 0.155 s, 4.0% |
| Start, hashes, writing files, report | 0.248 s, 5.4% | 0.243 s, 8.4% | 0.235 s, 6.1% |

More detail:

- **The reader step.** Our main thread worked for 0.22, 0.27 and 0.23 s of it. The rest was waiting for TypeScript. In Bun's CPU profile our
  reader and TypeScript's own JavaScript client cost about the same: 114 and 139 ms on flags.
- **Lowering against ranges.** The profile gives 42 and 24 ms on flags, 44 and 31 on access, 33 and 26 on seats. The profiler slows the code,
  so read these as proportions.
- **The checker.** 462 questions on flags for 12 laws, 198 on access, 437 on seats. It worked for 1.43 of the 1.58 s we waited on flags.
  The other 0.15 s was handing questions over and back.
- **`--verdict`.** Run alone, best of three: 0.80 s on flags against 0.49 s for `--check-only`. So most of it is Bend's JavaScript checker again,
  and the kernel's part is the smaller one (0.67 against 0.51 on access, 0.73 against 0.40 on seats).
- **Bend's compile** takes 0.34 to 0.39 s but runs beside the search, so nothing waits for it.
- **Disk.** 0.05 to 0.07 s of waiting in the best runs. It overlaps the steps above. `/mnt/c` is slower: the lead's own figures there are 6.1 s from scratch and
  0.33 s unchanged.
- **Unchanged build**: 0.06 s, of which `bend version` is 0.03 to 0.04 s.

### If our code took no time

Subtraction from the table, plus the few hundredths by which our broken copies outlast the app run beside them.

| | flags | access | seats |
|---|---|---|---|
| Today | 4.56 s | 2.88 s | 3.87 s |
| Core takes no time | 3.36 s (1.36x) | 2.62 s (1.10x) | 2.94 s (1.32x) |
| Core, reader and all other code of ours take no time | 2.76 s (1.65x) | 2.04 s (1.41x) | 2.35 s (1.65x) |
| Core and the checker thread take no time | 1.78 s (2.56x) | 1.79 s (1.61x) | 1.65 s (2.35x) |

These are ceilings. A real port lands below them. The last row needs a new checker, not a new core.

## 2. Facts that bind the choice

**Bend's checker exists in JavaScript only.** It is [`bend2/bend.ts`](https://github.com/bendlang/bend/blob/main/bend2/bend.ts), 4,021 lines
of TypeScript. The installed `bend` is that same code packed with Bun in an 80 MB program, so calling it is running JavaScript too.
A search of GitHub found no port. The Rust language server [bend2-lsp-rs](https://github.com/IlyaGulya/bend2-lsp-rs) and
[bolt](https://github.com/Emerging-Patterns/bolt) both run the installed `bend` for checking.

**The kernel behind `--verdict` is separate, and native.** [`bendtt.lean`](https://github.com/bendlang/bend/blob/main/bend2/bendtt.lean) is
Lean, compiled through C. It reads a finished translation of a proof. It can't stand in for the checker in the search: it doesn't read Bend,
and [`safe.ts`](https://github.com/bendlang/bend/blob/main/bend2/safe.ts), which writes what it reads, starts from a file the JavaScript checker accepted.

**TypeScript 7 is another process whatever we pick.** The async API we use sends JSON-RPC to `tsc --api`. The TypeScript team says clients can
do this ["regardless of the consuming language"](https://devblogs.microsoft.com/typescript/announcing-typescript-native-previews/). The
ready-made clients are for JavaScript. The Go code sits under `internal/`, which Go does not let other modules import. There is an experimental
[WebAssembly build](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/).

**A JavaScript engine stays.** The comparison runs the app's own TypeScript, the generated code runs in the app, and the checker is JavaScript.
A C core would have to start an engine or embed one.

## 3. What others chose, and what they said

| Project | Written in | Their reason |
|---|---|---|
| TypeScript 7 | Go | It was a port, and Go code could keep the old structure. Languages that need "fundamental rethinking of memory management, mutation, data structuring" fit a rewrite better ([Why Go?](https://github.com/microsoft/typescript-go/discussions/411)). |
| Same, on Rust | | ["we didn't see a significant performance difference between Go and Rust"](https://github.com/microsoft/typescript-go/discussions/411#discussioncomment-12468031) |
| Same, on C# | | They made a C# prototype. ["In a green field, this would have been a totally different conversation"](https://github.com/microsoft/typescript-go/discussions/411#discussioncomment-12466988). |
| Lean 4 | Lean | ["the frontend and compiler are written in Lean itself"](https://github.com/leanprover/lean4/blob/master/doc/dev/bootstrap.md). C is what its compiler writes out. |
| CompCert, a C compiler | Rocq (Coq) and OCaml | ["written mostly within the specification language of the Coq proof assistant"](https://compcert.org/doc/), so that it could be proven. |
| Strata, a core shared by many languages | Lean | ["to enable both verification of its own implementation"](https://github.com/strata-org/Strata/blob/main/docs/Architecture.md) and reasoning about programs. It generates the tree types and readers for other languages. |

I found no statement from these four against C by name. None of them wrote its compiler in C.

By GitHub's count of each repo's main language: CakeML is Standard ML, Dafny and Boogie are C#, Creusot and Charon are Rust, Aeneas is OCaml, and
hax is Rust and OCaml, with its OCaml engine
[being replaced by Rust piece by piece](https://github.com/cryspen/hax/blob/main/rust-engine/README.md).

How the languages fit this program. The cells are my judgement, except where the text above gives a source.

| | Trees with checked cases | Memory safe | Runs Bend's checker |
|---|---|---|---|
| C | No. Tagged unions by hand, no check that a case is missing | No | Needs an engine or another process |
| Go | Weak. No sum types, no check for a missing case | Yes | Another process |
| Rust | Yes, but shared trees become indexes into arenas | Yes | Needs an engine or another process |
| OCaml | Yes, the closest fit | Yes | Another process |
| Lean | Yes, and lowering could be proven | Yes | Another process |
| TypeScript | Yes, with lint and `never` checks | Yes | In the same program, as now |

**What a memory bug would mean here.** The installed Bend rechecks every finished proof, so a bug in the search costs a proof and can't pass a
false law. Lowering has no such net. It is on the trusted list in `docs/DESIGN.md`, and it is 1 to 2% of the time. So C would add risk
where trust matters and gain nothing there. C code bases carry real cost:
[60 to 70% of iOS and macOS vulnerabilities](https://www.memorysafety.org/docs/memory-safety/) in one study were memory bugs.

## 4. Rewrite or rebuild in place

| Case | How | Result |
|---|---|---|
| [TypeScript to Go](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) | Port that kept structure and logic | Shipped. Announced March 2025, released July 2026. About 10x faster. |
| [React Compiler, TypeScript to Rust](https://github.com/facebook/react/pull/36173) | Pass by pass, comparing the tree after every pass, 1,725 fixtures | Merged as experimental. The transformation is about 10x faster, and 3x with the cost of passing trees across as a Babel plugin. The author calls these early numbers. |
| [Turborepo, Go to Rust](https://vercel.com/blog/finishing-turborepos-migration-from-go-to-rust) | Piece by piece, running both and comparing hashes | Finished. The comparison found bugs they say they would have struggled to find otherwise. Mixing the two languages hit a limit near the end. |
| [Flow, OCaml to Rust](https://github.com/facebook/flow) | Port held to the existing end-to-end tests | The README now says Flow is written in Rust. |
| [stc, a TypeScript checker in Rust](https://github.com/kdy1/stc) | From scratch | Last push September 2023, README still says "early stage". |
| [ts-rust](https://github.com/pingdotgg/ts-rust) | Port by AI models | One attempt wrote 1.3 million lines and stopped near 84% compatible. A second, started again from the Go code, cost about $24,000 in tokens. The author has read none of it. |

React's compiler is closest to ours. The ports that worked had an old version to compare with at each step. Throwing ours out removes that.

### What today's tests give a new core

Counted by `test(` calls, so a table of cases counts once. Sorted by what each file imports, not test by test.

| Group | Tests | With a core in another language |
|---|---|---|
| ts: files that run the built `bend-ts` | 96 | Work as they are. A few also load the built generator |
| ts: speed and start-up | 4 | Work if the command keeps its shape |
| ts: runtime of generated code | 51 | Work, that code stays TypeScript |
| core: lemmas in the `.bend` files | 23 | The lemmas stay; the tests call our TypeScript helper to run Bend |
| ts: reader | 445 | Work while the reader is TypeScript. Those that lower in process need a bridge. 14 run the built command |
| ts: other generator parts | 105 | Tied to today's code |
| core: `translate`, `ranges`, `run-host`, `mutate`, `search/` | 545 | None run as they are. Their inputs are trees, so they could become data files |
| core: the rest | 171 | Tied to today's code |

So of 1,440 tests about 151 survive any core, and 445 more survive with the TypeScript reader. The 29 examples are outside tests as well. In my copy 27
built, `notes` stopped at its one law listed as open, and `payments` failed because I didn't copy its `bend/` folder. The 64 recorded checker questions with
their answers would test any other checker.

## 5. Options

**A. Keep TypeScript, and make the core's edge a versioned format.** Each language's reader writes the host tree as JSON, and one core program
takes it. `packages/core/src/host-json.ts` already writes and reads functions this way. A Go reader is written in Go, a Java reader in Java.
- Stays: all 12,645 lines of core, the reader, every test. Goes: build steps in `packages/ts` that any language would need, which move into core.
- Cost: a schema with a version, laws and types in it as well as functions, and one move of the shared build steps.
- Faster: nothing by itself. The search can still ask the checker fewer questions, which cuts both of the largest rows.
- Risk: the format takes on TypeScript's habits. A second reader early on is the test.

**B. Do A, then port the core to Rust one pass at a time.** The JSON is the seam, and the TypeScript pass is the check for each new one.
- Stays: the reader, the app runtime, Bend's checker as JavaScript. Goes: the 12,645 lines, one part at a time: lowering 1,631, ranges 1,224,
  search 2,947, then the rest. The 545 tree tests become data first.
- Faster: at most 1.36x, 1.10x and 1.32x, less what trees cost to pass across. The checker would then sit across a process or an embedded engine.
- Risk: two cores to keep equal for as long as it takes, to save 1.2 s at most on these three apps.

**C. A new core in C.**
- Stays: the reader, the runtime, the `.bend` files, about 596 tests. Goes: all of core, and its tests as code.
- Cost: the same 12,645 lines, plus memory handling and trees by hand, plus an engine for the checker.
- Faster: the same ceiling as B.
- Risk: a memory bug in lowering, the one part nothing rechecks.

**My recommendation is A.** It gives Go and Java the shared core, and it is the first step of B and C anyway. Port a pass only when a measurement
shows that pass is what people wait for. If a part ever moves for the sake of trust and not speed, lowering in Lean is the one to look at,
for the reason Strata gives.

## Not done

- Why3's language and the reasons given by CakeML, Dafny, Boogie, Creusot, Charon and hax.
- How the checker would run in another engine, or across a process.
- Calling a core from Go and Java SDKs, and its size as WebAssembly.
- What the extra processor time in the Bun process is. It used 6.4 s of processor time on flags, 1.6 s of it on the main thread. Turning off Bun's top
  optimiser cut total processor time on flags and seats but gave no steady gain in wall time.
