# Translating TypeScript function bodies into Bend 2: prior art and techniques

Research notes, checked 2026-12-21. Survey material, not a plan.

## Summary

1. Every working tool does the same core move: imperative code becomes pure code by rebinding mutated locals, turning each loop into a recursive function over the loop-carried variables, and folding early exits into return values (Aeneas, hax, ariadne).
2. The closest prior art is ariadne (TS subset to Lean, 2026). It accepts a fixed subset, refuses everything else with a diagnostic, treats `number` as a safe integer with a per-function side condition, and tests its JS model against Bun on 41,700 calls.
3. JS numbers are the main semantic trap. `-`, `/`, `%` and overflow differ between JS doubles and Bend's `Nat`/`U32`, so the translator must either refuse those forms or translate them only where both sides provably agree.
4. Bend shapes the output more than TS shapes the input. Termination is structural and read left to right, there is no `if`, `match` only takes parameters or pattern-bound names, closures are affine, and template callbacks must be closed. Each branch join and each loop therefore becomes its own small def.
5. TS 7's native API already provides everything the reader needs (AST walk, `getTypeAtLocation`, `getContextualType`, `getResolvedSignature`, `getSymbolAtLocation` plus `getAliasedSymbol`). Arithmetic results lose the `Nat` brand, so number kinds must come from declared and contextual types.

## 1. Aeneas and Charon (Rust to Lean, F*, Coq, HOL4)

**The translation.** Charon turns rustc's MIR into ULLBC (still a control-flow graph), then into LLBC, where control flow is rebuilt into structured loops and `if`/`match` "instead of gotos" ([charon usage](https://github.com/AeneasVerif/charon/blob/main/docs/usage.md)). The rebuild is "a Relooper-like control-flow reconstruction". The same passes fold panic desugarings into one statement and pack overflow checks with their arithmetic ([Charon paper §2](https://arxiv.org/pdf/2410.18042)). Aeneas gives LLBC a value-based semantics with "no notion of memory, addresses or pointer arithmetic". It symbolically executes each function and emits pure code as it goes ([Aeneas ICFP 2022](https://arxiv.org/abs/2206.07185)). Each function is translated on its own ([overview](https://github.com/AeneasVerif/aeneas/blob/main/documentation/aeneas-overview.md)).

**Mutation as state passing.** A `&mut T` parameter becomes a plain `T`, and the updated value comes back in the result. `fn incr(x: &mut i32)` becomes `def incr (x : I32) : Result I32` ([overview](https://github.com/AeneasVerif/aeneas/blob/main/documentation/aeneas-overview.md)). Returning a mutable borrow produces a value plus a "backward function" that puts an updated value back, which works like a lens. In 2022 these were separate `_fwd`/`_back` functions ([paper §2](https://arxiv.org/pdf/2206.07185)). A pure TS subset that never returns a mutable view does not need backward functions.

**Loops.** The 2024 paper adds a join operation so the symbolic interpreter handles loops. It computes a fixpoint and fails after a fixed number of steps if that fixpoint does not converge ([arxiv 2404.02680](https://arxiv.org/abs/2404.02680)). Current Lean output uses one of two shapes ([overview §2.4](https://github.com/AeneasVerif/aeneas/blob/main/documentation/aeneas-overview.md)):
- a `_loop` function that calls itself, marked `partial_fixpoint`;
- a body of type `state -> Result (ControlFlow state result)` driven by a generic `loop` combinator ([Primitives.lean](https://github.com/AeneasVerif/aeneas/blob/main/backends/lean/Aeneas/Std/Primitives.lean)).

The loop state is exactly the tuple of mutated locals. For `while i < max { s += i; i += 1 }` the body returns `ok (cont (i1, s1))` or `ok (done s)`. A `return` inside the loop, and the code after it, fold into the loop function's result ([Loops.lean](https://github.com/AeneasVerif/aeneas/blob/main/tests/lean/Loops.lean), [loops.rs](https://github.com/AeneasVerif/aeneas/blob/main/tests/src/loops.rs)).

**Termination.** `Result` has a `div` case for divergence, so a loop can be defined partially and its termination proved later in the spec theorem (`termination_by`) ([overview §2.3](https://github.com/AeneasVerif/aeneas/blob/main/documentation/aeneas-overview.md)). The CLI also offers `-use-fuel` and `-decreases-clauses` ([Main.ml](https://github.com/AeneasVerif/aeneas/blob/main/src/Main.ml)). Bend has no partial definitions in proven code, so only the fuel and decreasing-argument options carry over.

**Panics and integers.** Arithmetic is checked. `Result` is `ok | fail e | div`, where `Error` covers `integerOverflow`, `divisionByZero`, `arrayOutOfBounds`, `panic` and others ([Primitives.lean](https://github.com/AeneasVerif/aeneas/blob/main/backends/lean/Aeneas/Std/Primitives.lean)). `U32` and its siblings are `BitVec` wrappers, and `tryMk` fails with `integerOverflow`. Wrapping operations are pure ([Scalar/Core.lean](https://github.com/AeneasVerif/aeneas/blob/main/backends/lean/Aeneas/Std/Scalar/Core.lean)).

**Closures.** Charon represents closures as structs that implement the `Fn*` traits ([what charon does](https://github.com/AeneasVerif/charon/blob/main/docs/what_charon_does_for_you.md)). Iterator adaptors such as `Iterator.map` are axioms with external models ([Closures.lean](https://github.com/AeneasVerif/aeneas/blob/main/tests/lean/Closures.lean)). `FnMut` closures that mutate captures are not supported yet ([closures.rs](https://github.com/AeneasVerif/aeneas/blob/main/tests/src/closures.rs)).

**Subset and refusal.**
- Out of scope by design: unsafe code and interior mutability ([paper](https://arxiv.org/abs/2206.07185)).
- Not supported yet: `return` in nested loops, `break`/`continue` to outer loops, and `&mut` as a generic argument ([README](https://github.com/AeneasVerif/aeneas/blob/main/README.md)).
- Charon marks a declaration it cannot translate "as missing" and goes on with the rest. A body is `Result<Body, Opaque>` ([Charon paper §2.3](https://arxiv.org/pdf/2410.18042)).
- Aeneas leaves "holes" by default. `-abort-on-error` makes it stop instead ([Config.ml](https://github.com/AeneasVerif/aeneas/blob/main/src/Config.ml)).
- The messages are specific, for example "Nested loops are not supported yet" ([src](https://github.com/AeneasVerif/aeneas/tree/main/src)).

**Specs.** Specs are not written in Rust: "no annotations should be added to the Rust code" ([paper §6](https://arxiv.org/pdf/2206.07185)). Specs are Lean theorems about the generated functions, `f args ⦃ r => post r ⦄`. Each loop gets its own theorem carrying the invariant. Generated `Funs.lean` is separate from user-kept `FunsExternal.lean`, which Aeneas never overwrites ([overview §3-4](https://github.com/AeneasVerif/aeneas/blob/main/documentation/aeneas-overview.md)).

**Trust.** In 2022 the implementation was trusted and checked by runtime invariant checks ([paper §6](https://arxiv.org/pdf/2206.07185)). The 2024 paper proves LLBC sound against a lower-level pointer language and proves the symbolic semantics a correct borrow checker. It leaves "the correctness of the Aeneas functional translation to future work" ([arxiv 2404.02680](https://arxiv.org/abs/2404.02680)).

## 2. hax, Creusot, Verus, Prusti

### hax (Rust to F*, Rocq, ProVerif; Lean via Aeneas)

The repo moved from `cryspen/hax` to [pereq-dev/hax](https://github.com/pereq-dev/hax). The hax paper (ePrint 2025/142) returned 403, so these notes come from the repo.

**Pipeline.** A rustc driver exports THIR to JSON for an OCaml engine. The engine's AST is indexed by type-level "features". A phase maps AST(F) to AST(F') and switches features off: "If `F.loop` is an empty type, constructing a `loop` expression is prohibited" ([architecture](https://github.com/pereq-dev/hax/blob/main/docs/dev/architecture.md)). The F* backend runs, in order ([fstar_backend.ml](https://github.com/pereq-dev/hax/blob/main/engine/backends/fstar/fstar_backend.ml)):

`Reconstruct_for_loops`, `Direct_and_mut`, `Drop_references`, `Hoist`, `Local_mutation`, `Rewrite_control_flow`, `Drop_return_break_continue`, `Functionalize_loops`, plus `Reject.*` phases.

hax now recommends Charon + Aeneas for its Lean output ([README](https://github.com/pereq-dev/hax/blob/main/README.md)).

**Mutation.** `Local_mutation` turns mutable variables into state passing ([phase](https://github.com/pereq-dev/hax/blob/main/engine/lib/phases/phase_local_mutation.mli)). A `&mut` argument is returned in a result tuple, and the caller rebinds it: `let (tmp0, out1) = i x in let x = tmp0` ([snapshot](https://github.com/pereq-dev/hax/blob/main/tests/snapshots/legacy/mut-ref-functionalization/lib/fstar-xfail/New_tests.Legacy__mut_ref_functionalization__lib.fst)). There are no backward functions. Assigning through anything other than locals, fields and indexes is rejected ("ArbitraryLHS") ([diagnostics](https://github.com/pereq-dev/hax/blob/main/hax-types/src/diagnostics/mod.rs)).

**Early exits.**
- `Rewrite_control_flow` rewrites a branch containing `return` by "replicating what comes after in all the branches" ([phase](https://github.com/pereq-dev/hax/blob/main/engine/lib/phases/phase_rewrite_control_flow.mli)).
- Inside loops, `return`, `break` and `continue` become a `ControlFlow` value ([phase](https://github.com/pereq-dev/hax/blob/main/engine/lib/phases/phase_drop_return_break_continue.mli)). A `return` in a loop is `ControlFlow_Break (ControlFlow_Break v)` ([snapshot](https://github.com/pereq-dev/hax/blob/main/tests/snapshots/legacy/loops/lib/fstar-xfail/New_tests.Legacy__loops__lib.Control_flow.fst)).

**Loops as folds.** `Functionalize_loops` picks a combinator from the iterator shape: `fold_range`, `fold_enumerated_slice`, `Iterator::fold`, or `while_loop`. Each comes in plain, `_cf` (break) and `_return` variants ([phase](https://github.com/pereq-dev/hax/blob/main/engine/lib/phases/phase_functionalize_loops.ml)). Termination is proved once, in the library. `fold_range` decreases on `end - start` ([Folds.fsti](https://github.com/pereq-dev/hax/blob/main/proof-libs/fstar/rust_primitives/Rust_primitives.Hax.Folds.fsti)). `while_loop` takes a `fuel: acc -> nat` that each iteration must shrink. The exception, `while_loop_return`, is an `assume val` ([Hax.fst](https://github.com/pereq-dev/hax/blob/main/proof-libs/fstar/rust_primitives/Rust_primitives.Hax.fst)). A bare `loop {}` is emitted as a `failure` ([snapshot](https://github.com/pereq-dev/hax/blob/main/tests/snapshots/rustc-coverage/let_else_loop/fstar-xfail/New_tests.Rustc_coverage__let_else_loop.fst)).

**Integers and panics.** In F*, `panic` has `requires false`, so reaching a panic becomes a proof obligation ([Panicking](https://github.com/pereq-dev/hax/blob/main/proof-libs/fstar/core/Core_models.Panicking.Internal.fsti)). `+!` requires `range (v a + v b) t`, `+.` wraps, and `div` requires a non-zero divisor ([Integers.fsti](https://github.com/pereq-dev/hax/blob/main/proof-libs/fstar/rust_primitives/Rust_primitives.Integers.fsti)). The tutorial fixes "the multiplication `x * x` [may not] fit the range of `u8`" with `#[hax_lib::requires(x < 16)]` ([tutorial](https://github.com/pereq-dev/hax/blob/main/docs/manual/fstar/tutorial/panic-freedom.md)).

**Contracts in the source language.** `#[hax_lib::requires]`, `#[hax_lib::ensures(|result| ...)]`, `loop_invariant!`, `loop_decreases!` and `#[decreases]` are written in Rust and do nothing outside `--cfg hax` ([hax-lib](https://github.com/pereq-dev/hax/blob/main/hax-lib/README.md), [macros](https://github.com/pereq-dev/hax/blob/main/hax-lib/macros/src/lib.rs)). Each contract expands to a sibling Rust function over the original arguments and the result. That sibling has its own UID, which the engine links to the function, and rustc type-checks it like any other Rust ([utils.rs](https://github.com/pereq-dev/hax/blob/main/hax-lib/macros/src/utils.rs)). This is the model for "laws written in TS, checked by tsc".

**Refusal.** Diagnostics are typed (`UnsafeBlock`, `ClosureMutatesParentBindings`, `ArbitraryLHS`, `Unimplemented{issue_id}`) and link to an issue ([diagnostics](https://github.com/pereq-dev/hax/blob/main/hax-types/src/diagnostics/mod.rs)). A subterm that fails is emitted as `failure "<msg>"`, typed `Pure t False`, so the output cannot verify until the problem is fixed ([Hax.fst](https://github.com/pereq-dev/hax/blob/main/proof-libs/fstar/rust_primitives/Rust_primitives.Hax.fst)).

**Trust.** The translation, the macros and the `core` models are all trusted. The `core` models are written in Rust and extracted ([trust FAQ](https://github.com/pereq-dev/hax/blob/main/docs/manual/faq/trust.md)).

### Creusot, Verus, Prusti

Not yet checked. The sub-study on these three (contracts, loop invariants and variants, Creusot's prophecies, Verus's `spec fn` and `exec fn`, Prusti's `#[pure]`) did not finish before this file was written.

## 3. JavaScript and TypeScript

### Formal JS semantics

**KJS.** An executable ES5.1 semantics in K that passes all 2,782 core Test262 tests. Specs are `//@requires`/`//@ensures` comments ([PLDI 2015](https://formal-systems-laboratory.github.io/fsl/papers/2015/park-stefanescu-rosu-2015-pldi/park-stefanescu-rosu-2015-pldi.pdf)). Its AVL proof needs `tree_height(T) < INT_MAX` so that `h + 1` stays exact, "because JavaScript only provides floating-point arithmetic". The authors say most of their effort "went into finding the JavaScript specific part of the specifications" (same PDF). Numbers are IEEE binary64 (`Float{11,53}`) ([repo](https://github.com/kframework/javascript-semantics)).

**JSCert / JSRef.** A Coq formalisation of ES5. JSRef is an interpreter extracted to OCaml with a Coq proof that it matches JSCert. It passes 1,796 of 2,782 Test262 tests, and numbers use Flocq's IEEE 754 model ([POPL 2014](https://www.doc.ic.ac.uk/~mbodin/esplorado/popl14.pdf)).

**JaVerT.** Covers ES5 Strict only. It compiles JS to JSIL, a small goto language. The authors argue that a logic over JS directly is "not feasible" because one assignment has "hundreds of possible pathways through the standard". Correctness of the compiler rests on testing, "passing all 8797 applicable [Test262] tests". A full proof would be "beyond our manpower". Getters/setters, higher-order functions and `for-in` were left out ([POPL 2018](https://www.doc.ic.ac.uk/~pg/publications/FragosoSantos2018JaVerT.pdf)). I could not fetch the JaVerT 2.0 full text.

**Gillian-JS.** Reuses JS-2-JSIL, then compiles JSIL to GIL. It passes 9,005 of 9,013 applicable Test262 tests, and the failures are Unicode handling ([PLDI 2020](https://www.doc.ic.ac.uk/~sja3417/publications/GillianPLDI2020.pdf)). Its SMT encoding treats JS numbers as reals, not floating point ([smt.ml](https://github.com/GillianPlatform/Gillian/blob/master/GillianCore/smt/smt.ml)).

These tools model all of JS. bend-bridge needs the opposite: a small subset where JS and Bend agree. The lesson that carries over is the list of features that blew up their models: coercions, prototypes, getters, `this`, exceptions and `for-in`. A pure subset refuses all of them.

### Refinement types for TypeScript

**Refined TypeScript (Vekris, Cosman, Jhala, PLDI 2016).** Refinements over TS types (`{v: number | 0 ≤ v}`), checked by SMT with liquid inference ([arxiv 1604.02480](https://arxiv.org/abs/1604.02480)).
- Imperative code goes to SSA first, and loop invariants are inferred for the φ-variables.
- Mutation is tracked with Immutable/Mutable/ReadOnly/Unique modifiers, and refinements may depend only on immutable fields.
- The paper calls non-linear integer arithmetic in SMT "brittle" ([PDF](https://arxiv.org/pdf/1604.02480)).
- Whether `number` is modelled as Int or Real was not found.
- The repo was last pushed in 2019 ([refscript](https://github.com/UCSD-PL/refscript)).

**Understanding TypeScript (Bierman, Abadi, Torgersen, ECOOP 2014).** Shows TS is "not statically type sound, by design" (`any`, bivariant function and array subtyping) ([PDF](https://gavinbierman.github.io/assets/pdf/ecoop2014.pdf)). A translator cannot treat a TS type as a proof about a value. That is why bend-bridge checks every value at the boundary.

### TypeScript to proof languages

All of these date from 2026 except esverify and coq-of-ts.

**ariadne** ([repo](https://github.com/nathsou/ariadne), v0.4.0) is the closest prior art.
- It translates a TS subset into readable Lean 4 definitions, plus one theorem proved once: running the TS "in a small, executable model of JavaScript" gives what the definitions compute.
- Each function has a safety condition: "integer arithmetic stays within ±(2^53 − 1)".
- Trusted: the Lean kernel, the JS model ("tested against Bun on 41,700 calls", `scripts/differential.mjs`), and the parser and converter.
- `ariadne validators FILE` prints TS guards for values that enter from outside the subset ([README](https://github.com/nathsou/ariadne)).
- Accepted forms ([LANGUAGE.md](https://github.com/nathsou/ariadne/blob/main/docs/LANGUAGE.md)):
  - `const`/`let`, `if`, `switch` on a tag, `for...of`, and counted `for` loops with a constant bound;
  - `while` with a condition free of arithmetic;
  - `break`/`continue`/`return` anywhere;
  - `map`/`filter`/`some`/`every`/`find` with expression-bodied arrow callbacks;
  - `Math.floor(a / b)`.
- Refused forms (same file):
  - recursion, `throw`, `try`, `async`;
  - `/` outside `Math.floor`, bitwise operators and `**`, non-integer literals;
  - in-place change of a parameter or of anything aliased;
  - shadowing, and block-bodied arrows.
- Mutation is accepted only on an owned local, meaning one created fresh in the function and never aliased. Then `xs.push(a)` is rewritten to `xs = [...xs, a]`.

**LemmaScript** ([repo](https://github.com/midspiral/LemmaScript), Tech Preview) translates TS with `//@ requires/ensures/invariant/decreases` comments into Dafny, or into Lean via Velvet.
- `number` maps to `int`. Its spec states the gap: "no 53-bit precision bound (`2**53 + 1 !== 2**53` is provable in the model, false at runtime)", and `NaN`/`Infinity`/`-0` "have no representation" ([SPEC.md](https://raw.githubusercontent.com/midspiral/LemmaScript/HEAD/SPEC.md)).
- It generates `foo.dfy.gen` and a user-owned `foo.dfy`. The diff between them "must be additions-only", and law files are registered per TS source in `lemmascript.json` ([README](https://github.com/midspiral/LemmaScript)).

**Smaller efforts.**
- tolean: pure TS to Lean, generic over the number type ([repo](https://github.com/shihangw/tolean)).
- ts2lean: models UTF-16 strings as `JSString`; general `number` is unsupported ([repo](https://github.com/fyuuki0jp/ts2lean)).
- jscore: a proof of concept ([repo](https://github.com/spolu/jscore)).
- esverify: JS with `requires`/`ensures` pseudo-calls on Z3; a research prototype ([repo](https://github.com/levjj/esverify)).
- coq-of-ts: "a mostly functional subset"; its repo is gone ([docs](https://formal.land/docs/verification/typescript)).
- No TS or JS front end for Why3 or Viper was found.

### The reverse direction: proof language to JS

**Dafny.** Compiles `int` to `BigNumber` (Euclidean modulo) and `real` to a BigNumber rational ([DafnyRuntime.js](https://github.com/dafny-lang/dafny/blob/master/Source/DafnyRuntime/DafnyRuntimeJs/DafnyRuntime.js)). A `{:nativeType "number"}` newtype uses a raw JS number, and the compiler rejects it unless it can prove the range fits in 53 bits ([DafnyRef](https://dafny.org/latest/DafnyRef/DafnyRef)).

**Other backends.**
- Idris 2 uses `BigInt` for `Integer` and a 32-bit `Number` for `Int` ([docs](https://idris2.readthedocs.io/en/latest/backends/javascript.html)).
- js_of_ocaml and ReScript use 32-bit ints on JS numbers ([jsoo](https://ocsigen.org/js_of_ocaml/latest/js_of_ocaml/runtime-representation.html), [ReScript](https://rescript-lang.org/docs/manual/v12.0.0/primitive-types)).
- F* has no current JS extraction ([FStar](https://github.com/FStarLang/FStar)), and Lean 4 has no official JS backend ([Zulip](https://leanprover-community.github.io/archive/stream/270676-lean4/topic/Ideas.20about.20a.20JS.20backend.html)).

Every backend either pays for mathematical integers with a boxed big-number type or limits the range. Bend's choice is the second: Nat is a JS number up to 2^48−1, and the runtime stops past it (see [DESIGN.md](../DESIGN.md)).

## 4. Techniques

**SSA, ANF and functions.** Appel shows that SSA's φ-nodes "correspond (in an inside-out way) to the real functions" ([SSA is Functional Programming, 1998](https://www.cs.princeton.edu/~appel/papers/ssafun.pdf)). Each basic block becomes a function whose parameters are the variables live into it. Refined TypeScript also converts to SSA before checking ([arxiv 1604.02480](https://arxiv.org/pdf/1604.02480)). For Bend this is the natural lowering, because Bend needs a separate def at every place control flow joins (section 6).

**Loops to recursion.** The loop becomes a function of its carried state (Aeneas `_loop`, hax folds), and that state is the set of locals assigned in the body. Termination is handled one of three ways:
- defined partially, with termination proved afterwards (Aeneas `partial_fixpoint`, which Bend cannot do for proven code);
- a library combinator with termination proved once (hax `fold_range`);
- a decreasing measure or fuel per loop (hax `while_loop`, Aeneas `-use-fuel`, ariadne's safety condition for `while`).

**Mutation to state passing.** Locals are rebound (hax `Local_mutation`). In-place change of a fresh, unaliased local is rewritten as a functional update (ariadne). Everything else is refused (ariadne, hax `ArbitraryLHS`).

**Early return, break, continue.** One option copies the continuation into each branch (hax `Rewrite_control_flow`). The other returns a `ControlFlow` value from the loop body (Aeneas, hax). Copying is simpler, but code grows with nesting. `ControlFlow` keeps code size linear.

**Exceptions.** Aeneas keeps code executable with a `Result` monad. hax F* turns `panic` into `requires false` proof obligations. ariadne refuses `throw` and `try`.

**Closures and higher-order functions.** hax lowers iterator chains to folds and rejects closures that mutate captures. Aeneas models closures as structs and treats adaptors as opaque axioms. ariadne accepts expression-bodied callbacks to `map`/`filter`/`some`/`every`/`find` only.

**Numbers.**
- Checked machine integers that fail on overflow (Aeneas).
- Range-refined integers with separate wrapping operators (hax).
- Safe integers with a ±(2^53−1) side condition (ariadne).
- Unbounded `int`, unsound past 2^53 (LemmaScript).
- Reals in the solver (Gillian).
- Exact IEEE doubles (KJS, JSCert).

**Strings.** JS strings are UTF-16 code units ([ECMA-262](https://tc39.es/ecma262/)). Only ts2lean models code units, and Gillian-JS's Test262 failures are all Unicode. Bend's `String` is a list of `Char{code: U32}` (Base, below). The bridge turns lone surrogates into U+FFFD ([DESIGN.md](../DESIGN.md)), which suggests Bend holds code points. So JS `s.length` and `s[i]` disagree with Bend for characters outside the BMP. How the bridge encodes `Char` was not checked in the runtime source.

## 5. Trusting the translator

- **Proved once, model tested** (ariadne). Adequacy is proved once in Lean over typed syntax. The JS model is trusted and differentially tested against Bun on 41,700 calls. The parser is cross-checked by an independent implementation of its rewrites (`scripts/crosscheck.mjs`). A bug in the untrusted printer or type checker makes a per-file check fail, never a wrong theorem ([README](https://github.com/nathsou/ariadne)).
- **Conformance testing** (JaVerT, Gillian-JS). The compiler to the IL is trusted, follows the spec line by line, and is tested on Test262 ([JaVerT](https://www.doc.ic.ac.uk/~pg/publications/FragosoSantos2018JaVerT.pdf), [Gillian](https://www.doc.ic.ac.uk/~sja3417/publications/GillianPLDI2020.pdf)).
- **Proved interpreter** (JSRef). The interpreter is extracted from Coq with a proof against the formal semantics ([POPL 2014](https://www.doc.ic.ac.uk/~mbodin/esplorado/popl14.pdf)).
- **Partly proved** (Aeneas). The semantics and the borrow checker are proved, but not the translation ([arxiv 2404.02680](https://arxiv.org/abs/2404.02680)).
- **Trusted** (hax). The trust FAQ lists everything it relies on ([trust FAQ](https://github.com/pereq-dev/hax/blob/main/docs/manual/faq/trust.md)).

Not yet checked: translation validation (Pnueli et al. 1998, Necula 2000), CompCert, CakeML, AutoCorres (C to Isabelle with a proof of each abstraction), Csmith-style differential compiler testing, and QuickChick or Lean `plausible`.

bend-bridge has one advantage over every tool above: production runs the Bend output, not the TS. The proven code is the running code no matter what the translator did. A translator bug therefore changes what the developer *thinks* was proven (the TS they read), not the guarantee itself (the laws hold of the code that runs). Validation has to catch the cases where the TS function and its Bend translation disagree.

## 6. Bend 2 as the target

Sources: the guide ([GUIDE.md](https://github.com/bendlang/bend/blob/main/guide/GUIDE.md), identical to the local `~/.bend/guide/GUIDE.md`) and Base ([base.bend](https://github.com/bendlang/bend/blob/main/bend2/base.bend), local `~/.bend/bend2/base.bend`). The latest release is 2.0.41 ([CHANGELOG](https://github.com/bendlang/bend/blob/main/CHANGELOG.md)), and bend-bridge pins 2.0.40.

What the translation maps onto:
- **Datatypes and `match`.** bend-bridge already generates these from the TS types.
- **No `if` yet.** Use `match` on `True{}`/`False{}`. `Bool.pick` exists in Base.
- **`do` blocks** work for any type with `bind`/`pure` (`Maybe`, `Result`). This is a ready target for `?.`/`??` chains and for checked operations that can fail.
- **Laws.**
  - `law name: for x: A ... {lhs == rhs : T}`, proved by a def of the same name. Matching gives case analysis, and a recursive call is the induction hypothesis.
  - `for y: B where P(y)` gives a precondition, and `exs` asks for a witness.
  - A law left open in one file can be proved in another as `def M.name(..)`.
  - Equality of values in code is `T.is_eq(a, b)`, while `==` exists only at the type level.
- **Base.**
  - Numbers: `Nat` (unary in theory, a JS number at run time), `U32` (a 32-bit `Word` whose arithmetic wraps and is provable), `F32` (axiomatic).
  - Containers: `List`, `Maybe`, `Result`, a string-keyed `Map`, `String` (a list of `Char{code: U32}`).
  - Higher-order: `List.map`, `List.filter`, `List.foldl`, `List.foldr` as templates.

What constrains the translation:
- **Termination.** It is mandatory and structural. A recursive call must pass smaller parts obtained by pattern matching, and arguments are read left to right: "each must be passed unchanged until one is a smaller part of its parameter". Mutual recursion is not allowed. A loop bounded by the outside world "counts down a `Nat` fuel argument". `@unsafe` defs fall outside the proofs, and `--verdict` refuses them.
- **Where `match` and `let` may appear.** `match` takes a parameter or a pattern-bound variable, "never a computed value", and "a `let` may not precede a `match` on a parameter". To match on a computed value, pass it to a helper. Every `if (expr)` and every `switch (computed)` therefore becomes a call to a generated def.
- **Affine values.** A variable is used at most once unless marked `+`, which requires `Data`. bend-bridge's generated types are all `is Data` (`examples/payments/bend/types.bend`), so the translator can count uses and add `+` where needed.
- **Closures and templates.** A closure is affine (called at most once). Template `~` arguments must be closed: "it may mention top-level defs, but no local variable of the caller". `List.map(~f)` cannot take a callback that captures a local, so a capturing `xs.map(x => x + k)` needs its own generated recursive def with `k` as a parameter.
- **Numbers disagree with JS.**
  - `Nat.sub` truncates at `0n`.
  - `Nat.div(a, 0n)` is `0n` and `Nat.mod(a, 0n)` is `a`, where JS gives `Infinity` and `NaN`.
  - `U32.div` by zero is `0`.
  - `U32` wraps, and JS doesn't.
  - Operators need a type, `(a + b : U32)`, and are refused without one.
  - Hand-written recursion on big Nats is slow. Base's `Nat.add/sub/mul/div/mod` compile to single JS operations ([DESIGN.md](../DESIGN.md) gap 7).
- **No CSE.** "Two calls of `f(p)` run twice." The translator should bind repeated subexpressions once ([WONTFIX](https://github.com/bendlang/bend/blob/main/WONTFIX.txt)).

## 7. TypeScript 7 native API for reading bodies

Development moved from microsoft/typescript-go (closed, being archived) back to [microsoft/TypeScript](https://github.com/microsoft/TypeScript). The API source is `packages/typescript/src/api/async/api.ts` there. The names below come from the installed 7.1.2 typings (`node_modules/typescript/dist/api/async/api.d.ts`, `dist/ast/ast.d.ts`, `dist/ast/is.generated.d.ts`). I checked them with a probe script run under Bun against a sample file.

- **Getting the AST.** `new API({ cwd })`, `api.createSnapshot({ openFiles })`, `snapshot.getDefaultProjectForFile(file)`, then `project.program.getSourceFile(file)` and `project.checker`. That is the same path `read-types.ts` already uses.
- **Walking.** `Node.forEachChild(visitor)`, `node.getChildren()`, `node.getText(sourceFile)`, `node.getSourceFile()`. The guards are in `typescript/ast/is`: `isFunctionDeclaration`, `isArrowFunction`, `isIfStatement`, `isSwitchStatement`, `isForOfStatement`, `isForStatement`, `isWhileStatement`, `isReturnStatement`, `isBreakStatement`, `isContinueStatement`, `isThrowStatement`, `isTryStatement`, `isVariableStatement`, `isBinaryExpression`, `isConditionalExpression`, `isCallExpression`, and 328 in all. `SyntaxKind` comes from `typescript/ast`, not from `typescript/async`.
- **Types.** `checker.getTypeAtLocation(node)`, `checker.getContextualType(expr)`, `checker.getTypeOfSymbol`, `checker.getTypeOfSymbolAtLocation(symbol, node)` (narrowed types), `checker.getNonNullableType`, `checker.typeToString`.
- **Calls.** `checker.getResolvedSignature(call)` gives a `Signature` with `getParameters()`, `getReturnType()`, `getTypeArguments()` and `declaration`. Then `checker.getSymbolAtLocation(call.expression)`. For an imported function that symbol is an alias, so call `checker.getAliasedSymbol(sym)` next. Finally `symbol.valueDeclaration.resolve(project)` gives the `FunctionDeclaration` node, and `.getSourceFile().fileName` says where it lives.
- **Also useful.** `checker.getSignatureFromDeclaration`, `checker.getReferencesToSymbolInFile`, `languageService.getReferencedSymbolsForNode`, and `checker.getConstantValue` for enum members.

What the probe showed:
- In `function double(x: Nat): Nat { return x + x; }`, `getTypeAtLocation(x + x)` is plain `number`, while `getContextualType` on the returned expression is `Nat`. `let total = 0` is `number`.
- A call `double(x)` gets type `Nat`, because the declared return type wins.
- In a laws file, `sum(xs)` resolved through `getAliasedSymbol` to the `FunctionDeclaration` in `lib.ts`.

Arithmetic drops soft brands, so the translator has to infer each expression's number kind from its operands' declared types and its contextual type. It cannot read the kind straight off `getTypeAtLocation`.

## Recommended techniques for bend-bridge

**Pipeline.** Use the shape hax and Charon share: read TS, lower in small passes that each remove one feature, then print Bend.
1. **Read** with the TS 7 API (section 7). Resolve every call to its declaration, every identifier to its symbol, and every number expression to a kind (`Nat`/`U32`/`Int`), from declared and contextual types.
2. **Refuse** with the existing `Problem` list (`where`, `problem`, `fix`), every problem at once, as `read-types.ts` does now. Each message names the form and the fix (hax's typed diagnostics, ariadne's refusal table). Refuse per function, so other functions still translate (Charon's "marked as missing"). A refused function gets no `.proven.ts` and no laws.
3. **Lower to a small core IR.** ANF with explicit join points: each `if`, `switch` and loop becomes a named block whose parameters are its live variables (Appel's SSA-as-functions). Bend demands this structure anyway, since `match` only takes parameters and a `let` cannot precede one.
4. **Print Bend.** Each join point is a def. Count each variable's uses and add `+` where a variable is used more than once (all bridge types are `Data`). Bind repeated subexpressions once (Bend has no CSE).

**The subset for a first version.** Start from ariadne's accepted list, cut to what Bend can express with structural termination.
- Accept:
  - Functions whose parameters and result are types bend-bridge already translates.
  - `const`/`let` and assignment to locals.
  - `if`/`else`, `?:`, `&&`/`||`/`!`.
  - `switch` on a union tag or literal union, and `x.kind === "a"` narrowing.
  - `return` anywhere.
  - Field reads, object literals, `{...r, f: v}`, array literals.
  - `===`/`!==` on primitives and tags.
  - Calls to other translated functions and to a fixed table of TS built-ins with Bend equivalents (`xs.length`, `xs.map/filter/some/every/find/reduce` with expression-bodied arrows, `Map.get/has/set` on a fresh local).
- Loops:
  - `for (const x of xs)` over an array is structural recursion on the list, with the list as the first argument.
  - `for (let i = 0; i < n; i++)` becomes recursion on a `Nat` count of remaining iterations, placed first.
  - `break`/`continue` inside a loop.
- Refuse, each with a fix:
  - `while`, `do...while`, `for...in`.
  - `throw`/`try`, `async`, classes and `this`, getters.
  - In-place change of a parameter or an aliased value.
  - Closures used as values, block-bodied callbacks, callbacks that assign.
  - Recursion other than structural recursion on a field of a matched parameter, and all mutual recursion (Bend forbids it).
  - Shadowing, and `F32` arithmetic.

Add `while` later as hax's `while_loop`: the developer writes a decreasing `Nat` measure (a `// @decreases expr` comment, or a `bend.decreases(expr)` call that erases to nothing). The loop compiles to recursion on fuel. Termination is then exactly Bend's structural check, and the proof that the measure shrinks becomes a generated law.

**Loops.** Use Aeneas's shape. A loop becomes a generated def `f.loop0(shrinking, ...carried)`, where `carried` is the set of locals the body assigns and the shrinking argument comes first, as Bend's left-to-right rule requires. The code after the loop becomes the def's base case, or a continuation def that the base case calls. Loop-local early exits return a generated `Step` value (`Continue{state}`, `Break{state}`, `Return{value}`), following Aeneas and hax `ControlFlow`. Nested loops nest the defs, so `return` from an inner loop is `Return` passed outward. That shape covers the nested-loop cases Aeneas does not support yet.

**Mutation.** Rebind locals (hax `Local_mutation`). `xs.push(a)` on a fresh, unaliased local becomes `xs = append(xs, [a])`, and `r.f = v` on a fresh object becomes a rebuilt constructor (ariadne's owned-local rule). Everything else is refused.

**Early return outside loops.** Copy the rest of the block into each branch (hax `Rewrite_control_flow`), up to a size limit. Past the limit, join through a continuation def, which also keeps Bend's checker fast.

**Higher-order calls.** Use Base's `List.map`/`List.filter`/`List.foldl` templates only when the callback captures no local, since `~` arguments must be closed. A callback that does capture locals becomes a generated recursive def with the captured values as extra leading parameters (specialisation). Bend closures are affine and templates are closed, so a closure can never be passed through.

**Numbers.** Prove the Bend semantics, and refuse every TS form whose JS meaning differs from it. This is ariadne's approach, made stricter because Bend's numbers are narrower than safe integers.
- **`Nat` `+`, `*`** map to `Nat.add`/`Nat.mul`. Past 2^48−1 the Bend runtime stops, which bend-bridge already surfaces as `BendRuntimeError`, so this never returns a wrong value.
- **`Nat` `a - b`** is accepted only on a path where the translator sees `a >= b` (an enclosing `if` or a narrowing). Otherwise it is an error with the fix "use `Int`, or guard with `if (a >= b)`", because `Nat.sub` truncates at 0 and JS goes negative. `Int` arithmetic maps to `int.bend`'s proven ops.
- **`/`** is accepted only as `Math.floor(a / b)` with `b` known non-zero (ariadne), mapped to `Nat.div`. Bend's division by zero gives 0 where JS gives `Infinity`. `%` follows the same rule.
- **`U32`** arithmetic is accepted only when the TS spells the wrap (`(a + b) >>> 0`). Bend wraps and JS doesn't, and hax likewise keeps a separate wrapping operator.
- **Mixed kinds** must be converted explicitly, and **`F32`** is refused in translated bodies.

**Strings.** Accept `===`, `+`, `startsWith`, `endsWith` and `includes`, which mean the same over code points and code units. Refuse `.length`, indexing, `slice` and `charCodeAt` until the bridge's `Char` encoding is confirmed to match UTF-16.

**Laws in TypeScript.** Use hax's model: a law is an ordinary TS function that tsc checks, linked to the code it talks about. A law file exports functions that return `boolean`, built from the same subset and calling the real imported functions (resolved with `getAliasedSymbol`):
- `export const refunded_is_final = (events: PaymentEvent[], n: Nat) => deepEqual(replay(events, { status: "refunded", amountCents: n }), { status: "refunded", amountCents: n })`
  becomes `law refunded_is_final: for +events: ... for +n: Nat {P.replay(events, T.Refunded{n}) == T.Refunded{n} : T.PaymentState}`.
- A body `a === b` (primitives) or `deepEqual(a, b)` (structures) becomes `{a == b : T}`, and any other boolean body `e` becomes `{e == True{} : Bool}`.
- `implies(pre, post)` (a bend-bridge helper) becomes `for x: A where pre` in the law.

Proofs stay in Bend. Bend lets a law open in one file be proved in another as `def M.name(..)`. So bend-bridge writes the generated law statements to one file it regenerates, and the developer (or an AI) owns the proofs in a separate file it never touches. This follows Aeneas's `FunsExternal.lean` and LemmaScript's `.gen` files. Changing a TS law changes the generated statement, and the old proof stops checking.

**Validating the translator.**
1. **Differential testing.** This is ariadne's main defence, applied to the translator itself. For every translated function, generate random valid inputs from the IR (the codecs already exist and are fuzzed), run the original TS and the `.proven.ts`, and require equal outputs or a `BendRuntimeError`. Run it in `bend-ts build` with a fixed seed, so a divergence stops the build like a failed proof.
2. **Laws as property tests.** The TS law functions run as property tests against the original TS function. A law that fails in TS but proves in Bend points to a translator bug.
3. **A negative fixture for every refusal,** as ariadne's `Tests/negative` and bend-bridge's `unsupported.test.ts` already do for types.
4. **A shape test for each lowering pass:** a TS input, the expected Bend, and a Bend check that it compiles.

A proved adequacy theorem like ariadne's is out of reach while Bend has no JS model. These checks are the trust story for now, and the doc should say so.

## Not yet checked

- Creusot, Verus and Prusti: how contracts, loop variants, `&mut` and pure or spec functions work there.
- Translation validation, CompCert, CakeML, AutoCorres, Csmith, QuickChick and Lean `plausible`.
- Answered since (from the compiled `.mjs`): a Bend `String` is a JS string read by code point; a `Char` is a
  code point, and a Char that isn't a Unicode scalar is packed as 4 units starting with a lone `\uDC00`. So
  `.length` (UTF-16 units) differs from Bend's length (code points) for text outside the BMP, and a JS string
  with a lone surrogate would be misread. The runtime now refuses lone surrogates both ways.
- The hax paper (ePrint 2025/142, 403) and the JaVerT 2.0 full text.
