# One host IR for many languages: prior art for a language-neutral bridge

Research notes, checked 2026-12-21. Survey material, not a plan.

This file builds on [ts-to-bend-translation.md](ts-to-bend-translation.md), called "the TS doc" below. The TS doc already covers Aeneas and Charon, hax, ariadne, the JS semantics work (KJS, JSCert, JaVerT, Gillian-JS), Appel's "SSA is Functional Programming", Bend 2's constraints and the TS 7 API. None of that is repeated here.

PDF text could not be extracted in this session. Where a paper is only a PDF, claims come from its abstract page, the project's docs or its source, and the entry says so.

## Summary

1. Every multi-language verifier splits the work the same way. A frontend owns parsing, name and type resolution, and what its language's operations mean. The shared language owns only things with one meaning everywhere: mathematical integers, immutable collections, records and control flow. Viper's `Int` is unbounded, and Prusti and Gobra each add their own integer bounds.
2. Host semantics never enter the core as hidden behaviour. They arrive either as a named operation the frontend picks (checked or wrapping add, truncated or floor division) or as a proof obligation. bend-bridge's host IR has no operator nodes yet, and this is the rule they need.
3. ANF with join points is the core form Bend forces. Lean's own compiler IR, LCNF, has exactly that shape (`let`, `jp`, `jmp`, `cases`, `return`). The core should own SSA renaming, join points and match compilation, so no frontend writes its own.
4. Frontends should read ASTs plus the host compiler's types, never a control-flow graph. TS, Go and Python bodies are already structured. Reading `go/ssa` or bytecode would force a Relooper-style rebuild, which Charon needs only because MIR is a CFG. For Go use `go/packages` plus `go/types`, as Goose does. For Python use `ast` plus mypy's build API, as Nagini does, and refuse `Any`.
5. Trust comes from differential testing split at the IR. Run the host function, a core-owned host-IR interpreter and the Bend output on inputs generated from the type IR. If the host and the interpreter disagree, the frontend is wrong. If the interpreter and Bend disagree, the core is wrong.
6. `packages/core/src/ir.ts` still carries TS-specific fields (`Field.ts`, `Decl.tsExpr`, `tagKey`, `maybe.style`, `map.style`, `array.readonly`). Go and Python need unions told apart by type rather than by a tag field, fixed-width integers, loops, and a way to return errors.

## 1. Multi-language verification through one shared language

### Viper (Prusti for Rust, Gobra for Go, Nagini for Python, VerCors)

**The IL.** Viper is "a simple sequential, object-based, imperative programming language". Methods carry `requires`/`ensures`, and Viper "supports permissions natively and uses them to express ownership of heap locations" ([tutorial](https://viper.ethz.ch/tutorial/)). Its built-in types are `Ref`, `Bool`, `Int` "for mathematical (unbounded) integers", `Perm`, and immutable `Seq`, `Set`, `Multiset` and `Map`. "Additional types can be defined via domains" ([built-in types](https://viper.ethz.ch/tutorial/language-types.html)). Nothing in Viper names Rust, Go or Python ([VMCAI 2016 paper](https://doi.org/10.1007/978-3-662-49122-5_2)).

**Prusti (Rust).**
- Reads rustc through `rustc_driver` callbacks. It replaces the `mir_borrowck` query "with one that also stores the MIR bodies". Specs expand from proc macros, and "The compiler does the type-checking" ([pipeline](https://github.com/viperproject/prusti-dev/blob/master/docs/dev-guide/src/pipeline/rust.md)).
- Owns integer meaning. "Overflow checks are enabled by default", and "Prusti models integers as bounded values with a range that depends on the type of the integer". With `check_overflows` off, signed integers become unbounded ([overflow](https://github.com/viperproject/prusti-dev/blob/master/docs/user-guide/src/verify/overflow.md)).
- Owns the type encoding. "Snapshots use Viper domains to model each Rust type as a new (heap-independent) type", with one constructor `cons$T` per type ([snapshots](https://github.com/viperproject/prusti-dev/blob/master/docs/dev-guide/src/encoding/types-snap.md)).

**Gobra (Go).**
- Parses Go itself with its own ANTLR grammars, `GoParser.g4` and `GobraParser.g4` ([src/main/antlr4](https://github.com/viperproject/gobra/tree/master/src/main/antlr4)), and has its own `parseAndTypeCheckMode` setting ([Config.scala](https://github.com/viperproject/gobra/blob/master/src/main/scala/viper/gobra/frontend/Config.scala)). It does not use `go/types`.
- "By default, Gobra performs no overflow checking." `--overflow` turns checks on, Gobra "assumes that `int`s have 64 bits by default", and `--int32` changes that ([Gobra book](https://viperproject.github.io/gobra-book/01/overflow.html)).
- Covers goroutines, channels, interfaces and slices, the slices through permissions such as `acc(&s[k])` ([tutorial](https://github.com/viperproject/gobra/blob/master/docs/tutorial.md)).

**Nagini (Python).** "an automatic verifier for statically typed Python programs" ([README](https://github.com/marcoeilers/nagini)). Section 6 below covers how it gets types from mypy.

**VerCors (Java, C, OpenCL, OpenMP, PVL)** ([README](https://github.com/utwente-fmt/vercors)). Its internal language is COL, and the developer book states the frontend/core rule directly ([VerCors book](https://pieter-bos.github.io/vercors-doc/print.html)):
- "there is a corresponding COL node for each parse node"
- "Your converter should contain no logic."
- "each transformation reduces the number of _features_ in the program"
- "Add rewriters in `vct.rewrite` that compile away your new features to existing features."
- Where a new language needs something new, "consider adding them to the "core" of COL by adding a nice abstraction".
- Language nodes such as `JavaLocal` and `JavaDeref` exist during name resolution and are rewritten away before the backend.

**How host semantics stay out.** Viper's types are mathematical. Bit widths, overflow and heap layout are encodings each frontend writes, controlled by frontend flags.

### Boogie (Dafny, VCC, Corral, SMACK)

**The IL.** Boogie is "a modeling language, intended as a layer on which to build program verifiers for other languages" ([README](https://github.com/boogie-org/boogie)). Its reference manual is "This is Boogie 2" ([MSR](https://www.microsoft.com/en-us/research/publication/this-is-boogie-2-2/), PDF not read here). From the manual: mathematical `int`, `bool`, bit-vectors, polymorphic maps, uninterpreted types, functions with axioms, and procedures with `requires`/`modifies`/`ensures` whose implementations are basic blocks joined by `goto`.

**Frontends.**
- Dafny's verifier translates programs into Boogie 2, and Boogie generates the conditions for Z3 ([LPAR 2010](https://www.microsoft.com/en-us/research/publication/dafny-automatic-program-verifier-functional-correctness/)).
- VCC verifies concurrent C and was used on Hyper-V ([TPHOLs 2009](https://www.microsoft.com/en-us/research/publication/vcc-a-practical-system-for-verifying-concurrent-c/)).
- SMACK translates LLVM bitcode to Boogie, so it covers any language LLVM compiles. Its stated aim is "to decouple the implementations of verification algorithms from the details of source languages" ([CAV 2014](https://software.imdea.org/~mje/papers/conf-cav-RakamaricE14.pdf), from the abstract).
- Corral is a back end, not a frontend. It is a reachability solver over Boogie programs, built on stratified inlining ([MSR](https://www.microsoft.com/en-us/research/publication/corral-a-solver-for-reachability-modulo-theories/)).

**Lesson.** Each Boogie frontend writes its own heap and type axioms, so all of a language's meaning sits in the frontend's prelude. SMACK shows the cost of sharing at the compiler-IR level. One frontend reaches many languages, but the source structure is gone and everything is machine integers and memory. bend-bridge states laws about source functions, so it needs the source level.

### Why3, WhyML and Coma (Frama-C WP, SPARK, Creusot)

**The IL.** Why3 offers "a rich language for specification and programming, called WhyML". "WhyML is also used as an intermediate language for the verification of C, Java, Rust, and Ada programs" ([foreword](https://www.why3.org/doc/foreword.html)).

**Frontends.**
- Frama-C's WP plug-in "is based on weakest-precondition calculus" and lists "all other provers supported by the Why3 platform" ([WP](https://frama-c.com/fc-plugins/wp.html)).
- SPARK's GNATprove builds from `gnat2why` plus "the AdaCore fork of Why3" ([spark2014](https://github.com/AdaCore/spark2014)). Its proof files "for Alt-Ergo are in Why3 format" ([SPARK UG](https://docs.adacore.com/spark2014-docs/html/ug/en/source/how_to_investigate_unproved_checks.html)).
- Creusot now targets Coma, not WhyML: "Creusot works by translating Rust code to Coma" ([README](https://github.com/creusot-rs/creusot)).
  - Program code: "The translation of program functions occurs statement-by-statement from the MIR to coma."
  - Specs: a proc macro lifts contracts into separate functions, rustc type-checks them, and "Once that happens we recover the THIR for translation."
  - "Each function is translated as a standalone Why module containing a single coma function" ([ARCHITECTURE.md](https://github.com/creusot-rs/creusot/blob/master/ARCHITECTURE.md)).

**Coma.** "Coma (which stands for Continuation Machine) is an Intermediate Verification Language." "Continuation-passing style allows us to devise an extremely economical abstract syntax." A function receives its exits as named continuations: `let add (x y: int) (return (z: int)) = return {x+y}`. An abstraction barrier `(! e)` splits what callers see from what is checked once at the definition ([Coma docs](https://coma.paulpatault.fr/print.html); paper [DOI 10.1007/978-3-031-91121-7_8](https://doi.org/10.1007/978-3-031-91121-7_8), abstract only). The Why3 team moved its Rust frontend to an IL whose only control flow is named continuations, which are join points under another name (section 2).

### Gillian (GIL for JS, C, Rust)

- "Gillian is underpinned by GIL, a simple goto language parametric on the memory model of the target language" (§1).
- A language instantiation supplies two things, "a compiler from the target language to GIL" and "a memory model that provides an action-level implementation of the corresponding analysis" (§1). The core gives "built-in reasoning about the variable store" (§2.3).
- Soundness is "proven in general once and for all" (§1). The only proof left to an instantiation concerns its memory and its actions (§3).
- Gillian-JS reuses JS-2-JSIL, and trust "rests on the correctness of JSIL-to-GIL" (§6.1). Gillian-C compiles through CompCert to C#minor: "We inherit the concrete memory model of C from CompCert" (§6.2) ([PLDI 2020, arXiv 2001.05059](https://arxiv.org/abs/2001.05059)).
- Current instantiations are Gillian-C, Gillian-JS, Gillian-C2, Gillian-Rust and WISL ([docs](https://gillianplatform.github.io/intro.html)).

**Lesson.** Gillian draws the line as core = control flow, store and logic, and language = memory model plus compiler. bend-bridge has no memory. Its language-specific part is the meaning of each operation on numbers and strings, so that is what the host IR should make explicit, the way Gillian makes actions explicit.

### The K framework (KJS, K-Java, KEVM)

K has no shared IR. Each language gets a full executable semantics, and a verifier is generated from it. The OOPSLA 2016 framework "can be instantiated with an operational semantics", and it was tested on KernelC and on "three recent semantics of real-world languages, C, Java, and JavaScript" ([abstract](https://formal-systems-laboratory.github.io/fsl//papers/2016/stefanescu-park-yuwen-li-rosu-2016-oopsla.html)).
- K-Java covers Java 1.4, split into a static semantics that preprocesses the program and a dynamic semantics that runs it ([POPL 2015](https://fsl.cs.illinois.edu/publications/bogdanas-rosu-2015-popl.html)).
- KEVM passes the official 40,683-test EVM suite ([CSF 2018](https://fsl.cs.illinois.edu/publications/hildenbrandt-saxena-zhu-rodrigues-daian-guth-moore-zhang-park-rosu-2018-csf.html)).
- KJS is in the TS doc.

The only thing shared is the proof system. A full semantics per language is far more than a subset translator needs. One habit is worth copying: conformance against the language's own test suite.

### Goose (Go to Coq, for Perennial)

- "Goose is a subset of Go equipped with a semantics in Coq", given "via a translation to GooseLang, an untyped lambda calculus with references and concurrency" ([README](https://github.com/goose-lang/goose)).
- "Assignments are not supported, only bindings." "Mutable variables can still be emulated using pointers and heap allocation." Goose "uses a carefully-selected subset of Go" (same README).
- It reads Go with `golang.org/x/tools/go/packages` and `go/types`, and it reports refusals through `ctx.unsupported(e, "unexpected expr")`, `futureWork`, `nope` and `todo` ([goose.go](https://github.com/goose-lang/goose/blob/master/goose.go)).
- Integers are fixed-width unsigned only. `uint64`/`uint32`/`uint8` literals and conversions map to `to_u64`/`to_u32`/`to_u8`, and plain `int` has no handling of its own (same file).
- Structs are "represented shallowly in GooseLang as tuples of individual fields". Slices are a library "(using raw pointers)", maps a library "(using general sums)", and loops "must be translated to anonymous recursive definitions" ([implementation.md](https://github.com/goose-lang/goose/blob/master/docs/implementation.md)).

Goose is the closest Go precedent. It is a Go program built on the Go toolchain's own type checker, it accepts a fixed subset, and it sorts refusals into "never" and "later".

### CN and Cerberus (C)

- Cerberus's thread-local semantics is "factored via an elaboration into a simpler Core language" ([project page](https://www.cl.cam.ac.uk/~pes20/cerberus/)). `cerberus --exec` will "elaborate to Core, link, look for a `main()` function" ([repo](https://github.com/rems-project/cerberus)).
- CN is "a separation-logic refinement type system for C systems software, aimed at predictable proof automation, based on a realistic semantics of ISO C". It "reduces refinement typing to decidable propositional logic reasoning" ([POPL 2023](https://www.cl.cam.ac.uk/~cp526/popl23.html)).
- CN "builds on the Cerberus semantics for C" and checks that code "does not raise C undefined behaviour" ([tutorial](https://rems-project.github.io/cn-tutorial/)).

**Lesson.** Elaborating into a small explicit core is how a messy language gets a checkable meaning. bend-bridge's frontends do the same job: every host behaviour that differs from Bend is spelled out in the IR or refused.

### Lean-based efforts

- **LCNF, Lean 4's compiler IR.** `inductive Code` has `let`, `fun`, `jp` (declare a join point), `jmp` (jump to it with arguments), `cases`, `return` and `unreach`. The module says LCNF "is based on the A-normal form" and cites "Compiling without continuations" ([Basic.lean](https://github.com/leanprover/lean4/blob/master/src/Lean/Compiler/LCNF/Basic.lean)). This is the shape bend-bridge's core lowering wants.
- **LeanMLIR.** "Theory of static single assignment developed in the Lean proof assistant" ([repo](https://github.com/opencompl/lean-mlir)). Its ITP 2024 calculus is "generic over the IR and covers so-called regions" ([arXiv 2407.03685](https://arxiv.org/abs/2407.03685)). It shows that an SSA IR parametric in its dialect can be mechanised, but it targets verified compiler rewrites, not source translation.
- **PastaLean (Python to Lean, 2026)** ([arXiv 2610.34205](https://arxiv.org/abs/2610.34205)).
  - It works from Python's AST, and its TypeInfer engine computes a type lattice fixpoint. When no single type fits, it boxes the value as `PyAny` (§2.4).
  - It uses "a monadic translation" with `StateT` and `ExceptT` for loops, state and exceptions, and renames a variable SSA-style when its type changes (§2.2).
  - `str` maps to Lean `String` and `int` to Lean `Int` (§2.5).
  - It does not support dynamic dispatch (§2.2), and it uses "differential testing to enhance trust in the translation" (§1).
- Aeneas and ariadne also target Lean (TS doc). No source titled "Lean 4 as a compiler target" turned up.

### Who owns what

| Tool | Shared language holds | Frontend owns | How host meaning stays out of the core |
|---|---|---|---|
| Viper | unbounded `Int`, immutable collections, permissions, methods, functions, predicates | parsing, typing (rustc, its own ANTLR parser, mypy), type encodings as domains, integer bounds | each frontend writes its encodings and flags |
| Boogie | `int`, `bool`, bit-vectors, maps, procedures, `goto` blocks | heap model, type axioms | axioms live in each frontend's prelude |
| Why3 / Coma | WhyML or Coma, ghost code, CPS handlers | MIR, C or Ada to WhyML or Coma, memory models | per-language modules |
| Gillian | GIL `goto` language, symbolic engine, store | compiler to GIL, memory model actions | the memory model is the parameter |
| K | proof system only | the whole semantics | not applicable |
| Goose | GooseLang | the whole translator | a fixed subset |
| CN | Cerberus Core | not applicable (one language) | elaboration makes C's behaviour explicit |

## 2. Lowering theory for the core

**ANF (Flanagan, Sabry, Duba, Felleisen, PLDI 1993).** The paper argues that what compilers gain from CPS can be had from one source-level transformation that names every intermediate result ([DOI](https://doi.org/10.1145/155090.155113), from the abstract and the authors' [retrospective](https://legacy.cs.indiana.edu/~sabry/papers/essence-retro.pdf)).
*Rule:* core A-normalises host IR values, so every argument of a call, operation or constructor is a variable or a literal. Bend needs this anyway, since it has no CSE ("Two calls of `f(p)` run twice", TS doc §6). A name bound in ANF that a `branch` then matches on becomes a parameter of a generated def, because "a `let` may not precede a `match` on a parameter" (TS doc §6).

**SSA and CPS (Appel 1998, Kelsey 1995).** Appel is in the TS doc. Kelsey gives syntactic transformations from CPS to SSA and back. Some CPS programs have no SSA form, but the usual CPS transform never produces them ([IR '95, DOI](https://doi.org/10.1145/202529.202532)).
*Rule:* a join point's parameters are the locals that some arm assigns and that are live after the branch, which are the φ-nodes. Core computes them from host IR assignments. Frontends never compute liveness.

**Join points (Maurer, Downen, Ariola, Peyton Jones, PLDI 2017).** A join point is "a place where different execution paths come together". Adding join points to a direct-style IL "allows new optimizations to be performed" ([MSR](https://www.microsoft.com/en-us/research/publication/compiling-without-continuations/), [PDF](https://www.microsoft.com/en-us/research/wp-content/uploads/2016/11/join-points-pldi17.pdf)). In GHC Core and in Lean's LCNF (`jp`/`jmp`, above), a join point is a local function that is only tail-called, so it compiles to a jump.
*Rule:* core lowers "the code after a branch" one of two ways. If that code is small, it is copied into each arm, as the current design and hax's `Rewrite_control_flow` do. Otherwise it becomes a top-level def `f.join0(live...)` that each arm tail-calls. Bend closures are affine and templates must be closed (TS doc §6), so a Bend join point must be a lambda-lifted top-level def. The size threshold is one constant in core.

**Structured control-flow recovery.**
- Relooper rebuilds loops and `if`s from LLVM's CFG ([Emscripten paper](https://github.com/emscripten-core/emscripten/blob/main/docs/paper.pdf)).
- Ramsey's "Beyond Relooper" does it in one pass, by recursion over immutable syntax trees, using "dominator trees and reverse postorder numbering" ([ICFP 2022](https://doi.org/10.1145/3547621), from the abstract).
- LLVM's WebAssembly stackifier "inserts BLOCK, LOOP, TRY, and TRY_TABLE markers". That is "sufficient to convert arbitrary CFGs ... provided that all loops are single-entry" ([WebAssemblyCFGStackify.cpp](https://github.com/llvm/llvm-project/blob/main/llvm/lib/Target/WebAssembly/WebAssemblyCFGStackify.cpp)).

*Rule:* bend-bridge needs none of these, as long as frontends read ASTs. TS, Go and Python bodies are structured. The unstructured forms are Go's `goto`, `fallthrough` and labelled `break`/`continue`, and TS `switch` fall-through. Refuse `goto` and fall-through. Lower labelled `break`/`continue` through the loop `Step` value (TS doc, "Loops"). If a later frontend can only get a CFG, port Ramsey's algorithm, and refuse at its precondition, which is reducible control flow with single-entry loops.

**Pattern-match compilation (Maranget, ML 2008).** Maranget compiles ML pattern matrices into decision trees and picks which column to test with heuristics based on necessity ([PDF](https://www.cs.tufts.edu/~nr/cs257/archive/luc-maranget/good-trees08.pdf), [DOI](https://doi.org/10.1145/1411304.1411311)). A Bend `match` is one level deep, on a variable, with constructor arms (TS doc §6).
*Rule:* keep the host IR `branch` flat (one scrutinee, tag lists, `otherwise`). Core expands each multi-tag arm and `otherwise` into one Bend arm per constructor, and arms that share a large body call one join def. When Python `match` with nested class patterns, or nested TS narrowing, is accepted later, add a host IR pattern matrix and compile it in core with Maranget's algorithm. The same algorithm reports non-exhaustive matches, which gives the refusal message for free.

**Purifying mutation.**
- Rebinding locals (hax `Local_mutation`) and returning the updated `&mut` value (Aeneas) are in the TS doc.
- Electrolysis returns a mutable reference "as a lens on that argument" ([Electrolysis](https://sebasti.a.nullri.ch/electrolysis/)).
- Goose refuses assignment and accepts "only bindings" (above).
- PastaLean threads state through `StateT` (above).

*Rule:* the host IR gets a `set` statement for locals. Core does the SSA renaming and passes the renamed values as join point parameters. An assignment to a field of a local record becomes a rebuilt `make`. Refusing mutation through aliases belongs to the frontend, because only the frontend knows what aliases. A Go slice "shares storage with its array and with other slices of the same array" ([Go spec, Slice types](https://go.dev/ref/spec#Slice_types)), and every Python object is a reference.

## 3. Semantic gaps between the hosts and Bend

### Numbers

| | JS / TS | Go | Python | Bend |
|---|---|---|---|---|
| Integer type | binary64 `number` ([ECMA-262 §6.1.6.1](https://tc39.es/ecma262/#sec-ecmascript-language-types-number-type)) | fixed width; unsigned `+ - * <<` "computed modulo 2^n"; signed overflow "does not cause a run-time panic" ([spec](https://go.dev/ref/spec#Integer_overflow)) | "Integers have unlimited precision" ([stdtypes](https://docs.python.org/3/library/stdtypes.html#numeric-types-int-float-complex)) | `Nat` (stops past 2^48−1), `U32` (wraps), bridge `Int` (TS doc §6) |
| `/` on integers | float result | "truncated towards zero": `-5 / 3 == -1`, `-5 % 3 == -2` ([spec](https://go.dev/ref/spec#Arithmetic_operators)) | `//` rounds "towards minus infinity": `(-1)//2 == -1`; `%` has "the same sign as its second operand" ([expressions](https://docs.python.org/3/reference/expressions.html#binary-arithmetic-operations)) | `Nat.div(a, 0n)` is `0n` (TS doc §6) |
| Divide by zero | `Infinity`/`NaN` | "a run-time panic occurs" (same spec section) | `ZeroDivisionError` | returns 0 |
| Odd cases | | `MinInt / -1 == MinInt` (same section) | `bool` is "a subtype of integers" ([stdtypes](https://docs.python.org/3/library/stdtypes.html#boolean-type-bool)) | |

How the tools handle it:
- Viper keeps `Int` mathematical and lets each frontend add bounds.
- Prusti checks overflow by default, and Gobra checks it only with `--overflow` (section 1).
- Goose models only fixed-width unsigned words.
- PastaLean maps Python `int` to Lean `Int`.
- Aeneas and hax keep separate checked and wrapping operators (TS doc).

What maps for bend-bridge:
- Go `uint32` matches Bend `U32` exactly, since both wrap modulo 2^32. It is the only exact fixed-width match.
- Go `int`, `int64` and `uint64` have no Bend counterpart. Either use `Int` with a no-overflow obligation on every operation (Prusti's default), or refuse.
- Go `uint8` and `uint16` would need masking helpers.
- Python `int` matches bend-bridge `Int` for `+`, `-` and `*`. Whether `//` and `%` match depends on `int.bend`'s division rule (open question).
- Refuse arithmetic on Python `bool`, and refuse Python `float`, as the TS doc refuses `F32`.

### Strings

| | Unit of `len` and indexing | Iteration |
|---|---|---|
| JS / TS | UTF-16 code units (TS doc §4) | code points with `for...of` |
| Go | bytes: "A string value is a (possibly empty) sequence of bytes"; `len` counts bytes and `s[i]` is a byte ([spec](https://go.dev/ref/spec#String_types)) | `range` gives code points, and invalid UTF-8 yields `0xFFFD` while advancing one byte ([spec](https://go.dev/ref/spec#For_range)) |
| Python | code points: "Strings are immutable sequences of Unicode code points" ([stdtypes](https://docs.python.org/3/library/stdtypes.html#text-sequence-type-str)) | code points |
| Bend | code points (TS doc, "Not yet checked") | code points |

Python `len` and indexing agree with Bend. Go `range` agrees with Bend only on valid UTF-8. Go `len`/`s[i]` and TS `.length`/`s[i]` disagree outside ASCII and the BMP respectively. A Go string can hold invalid UTF-8, which a code-point string cannot represent, so the Go boundary codec has to refuse invalid UTF-8, the way the runtime already refuses lone surrogates (TS doc).

### Nil and null

- TS `null`/`undefined` already map to `maybe`.
- A Go `nil` map "is equivalent to an empty map except that no elements may be added" ([spec](https://go.dev/ref/spec#Map_types)). A nil slice reads as empty too. Reads therefore agree with an empty Bend `List`/`Map`, and writes are refused anyway.
- A Go `nil` pointer or interface has no Bend counterpart. Refuse pointers in translated signatures.
- Python `Optional[T]` maps to `maybe`. Nagini runs mypy with `strict_optional` first, so `None` is tracked ([typeinfo.py](https://github.com/marcoeilers/nagini/blob/master/src/nagini_translation/lib/typeinfo.py)).

### Panics and exceptions

- Go: "Execution errors such as attempting to index an array out of bounds trigger a run-time panic", and `recover` in a deferred function can stop the panic ([spec](https://go.dev/ref/spec#Run_time_panics), [Handling panics](https://go.dev/ref/spec#Handling_panics)).
- Python raises `IndexError`, `KeyError` and `ZeroDivisionError` implicitly.
- The ways tools treat them:
  - refusal (ariadne);
  - a `Result` or `ExceptT` monad (Aeneas, PastaLean);
  - a proof obligation (hax `requires false`, and Prusti's "Absence of panics" feature, [user guide](https://github.com/viperproject/prusti-dev/blob/master/docs/user-guide/src/SUMMARY.md));
  - exceptional postconditions, Nagini's `Exsures` and `RaisedException` ([contracts.py](https://github.com/marcoeilers/nagini/blob/master/src/nagini_contracts/contracts.py)).
- *Rule:* refuse explicit `panic`/`raise`/`throw`, plus `defer`/`recover` and `try`. Lower implicit failures (division, indexing, map lookup) to guarded operations, whose guard core must find in an enclosing branch or else refuse. Go's `(T, error)` returns are ordinary values, not panics, and need a `Result` type (section 7).

### Aliasing, mutation, concurrency

Viper permissions, Gobra's `acc(...)` and CN's resources all exist to model a heap. bend-bridge has none, so it refuses mutation through anything except owned locals (TS doc rule). For Python that means only immutable records: frozen dataclasses, whose field assignment raises ([dataclasses](https://docs.python.org/3/library/dataclasses.html#frozen-instances)), `NamedTuple` and tuples. Gobra and Goose model goroutines, and laws over pure functions do not need them. Refuse `go`, channels, `async`/`await` and generators.

### Python's dynamic typing

Nagini gets types by refusing code it cannot type ([typeinfo.py](https://github.com/marcoeilers/nagini/blob/master/src/nagini_translation/lib/typeinfo.py)):
- It calls `mypy.build.build(sources, options, extra_plugins=[ContractPlugin(options)])` with `export_types = True` and `preserve_asts = True`.
- It reads the expression-to-type map from `res_strict.types`.
- It raises "Encountered Any type. Type annotation missing?" on any missing or `Any` type.
- It keeps the types narrowed by `isinstance` separately (`alt_types`).

PastaLean goes the other way and boxes untyped values as `PyAny` (above). mypyc compiles typed Python using mypy "to perform type checking and type inference", and it "enforces type annotations (and type comments) at runtime" at the dynamic/static boundary ([mypyc](https://mypyc.readthedocs.io/en/latest/introduction.html)). For a proof bridge, Nagini's rule is the one to copy. Require annotations on every marked function's parameters and result, let mypy infer locals, and refuse `Any`.

## 4. Translation validation and differential testing

- **Translation validation.** Pnueli, Siegel and Singerman validate each compiler run instead of proving the compiler correct ([TACAS 1998](https://doi.org/10.1007/BFb0054170), abstract). Necula validates GNU C optimisation passes by comparing the program before and after each pass ([PLDI 2000](https://doi.org/10.1145/349299.349314)).
- **Alive2** is "the first fully automatic bounded translation validation tool for LLVM that supports all of its forms of undefined behavior". It unrolls loops to a bound, aims for "a zero false-alarm rate" ([PLDI 2021](https://www-old.cs.utah.edu/~regehr/alive2-pldi21.pdf)), and found 47 new bugs in LLVM's unit tests ([poster](https://www.pldi21.org/poster_pldi.30.html)).
- **Validating an IL frontend.** Parthasarathy et al. generate, for each run, an Isabelle proof that the Boogie program's correctness implies the Viper program's, using forward simulation ([PLDI 2024, arXiv 2404.03614](https://arxiv.org/abs/2404.03614)). This is the formal model for validating bend-bridge's core lowering. It needs a formal semantics of the host IR first.
- **Testing an IL against a model.** BCC formalises "a small, deterministic subset of the Boogie language", runs random programs through that semantics and through Boogie, and treats any difference as a possible bug. 2% of three million programs exposed completeness failures ([arXiv 2508.17895](https://arxiv.org/abs/2508.17895)).
- **Random program generation.** Csmith found more than 325 bugs in C compilers ([PLDI 2011](https://www-old.cs.utah.edu/~regehr/papers/pldi11-preprint.pdf)). YARPGen found more than 220 in GCC, LLVM and Intel's compiler ([OOPSLA 2020](https://users.cs.utah.edu/~regehr/yarpgen-oopsla20.pdf)). EMI changes code that a given input never runs and checks that the output stays the same ([PLDI 2014](https://doi.org/10.1145/2594291.2594334)).
- **Property testing.** In QuickCheck, properties are ordinary functions tested on random inputs ([ICFP 2000](https://doi.org/10.1145/357766.351266)). Go has fuzzing in its standard toolchain ([docs](https://go.dev/doc/security/fuzz/)), and Python has Hypothesis ([docs](https://hypothesis.readthedocs.io/)).
- **Comparing source and translation on inputs.** ariadne checks its JS model against Bun on 41,700 calls (TS doc). PastaLean counts a test as passed when its Lean twin returns CPython's answer (§3). KEVM runs the 40,683-test EVM suite.

*Rules for bend-bridge:*
1. One input generator, in core, driven by the type IR `K` and the existing fuzzed codecs. Each frontend supplies only a runner that takes a function id and JSON arguments, runs the host function and returns JSON. Bun runs TS, a generated harness runs Go, and Python runs under `python -I`.
2. Three-way comparison. A core-owned interpreter of the host IR sits between the host run and the Bend run, so a disagreement names the layer at fault (BCC's executable model and Parthasarathy's split, applied to bend-bridge).
3. A failure stops the build, with no tolerance and no retries (Alive2's zero-false-alarm stance).
4. Later, YARPGen style. Generate random host-IR programs inside the accepted subset, print them as TS, Go and Python (one printer per frontend), read them back and compare all three runs. That tests reader, core and printer in one loop.

## 5. How specs and laws stay tied to the real function

**Prusti.**
- Specs are attributes from `prusti_contracts`: `#[requires(..)]`, `#[ensures(..)]`, `result`, `old(..)`, `==>`, snapshot equality `===`, and `forall(|x: T| ..)`. They "must be deterministic and side-effect free", so they call only pure functions ([syntax](https://github.com/viperproject/prusti-dev/blob/master/docs/user-guide/src/syntax.md)).
- A precondition "becomes the body of a generated spec function, marked with `#[prusti::spec_only]`" and given `#[prusti::spec_id = "..."]`. The annotated function gets `#[prusti::pre_spec_id_ref = "..."]`, rustc type-checks both, and a HIR visitor matches them up ([macros](https://github.com/viperproject/prusti-dev/blob/master/docs/dev-guide/src/macros.md)).
- `#[pure]` functions "cannot take mutable references", and "it is up to the user to ensure that functions annotated with `#[pure]` always terminate" ([pure](https://github.com/viperproject/prusti-dev/blob/master/docs/user-guide/src/verify/pure.md)).
- `#[extern_spec]` plus `#[trusted]` adds contracts to std functions, and those contracts are trusted ([external](https://github.com/viperproject/prusti-dev/blob/master/docs/user-guide/src/verify/external.md)).

**Nagini.** Contracts are ordinary Python calls and decorators: `Requires`, `Ensures`, `Result`, `Old`, `Invariant`, `Decreases`, `Exsures`, `Forall`, `Implies`, `@Pure` ("It's a no-op."), `@Predicate` and `@Ghost`. `Requires` and `Ensures` have `pass` bodies ([contracts.py](https://github.com/marcoeilers/nagini/blob/master/src/nagini_contracts/contracts.py)). A mypy plugin gives `Result()` the enclosing function's return type ([typeinfo.py](https://github.com/marcoeilers/nagini/blob/master/src/nagini_translation/lib/typeinfo.py)), so the host type checker checks the spec.

**Gobra.** "Contracts may be added to functions via comments starting with the marker `// @`", placed "immediately before the function signature", or between `/*@` and `@*/` ([book](https://viperproject.github.io/gobra-book/01/basic-specs.html)). A pure function's body "must be a single return with a pure expression", it needs a termination measure, and it can be called from specs and from normal code ([pure](https://viperproject.github.io/gobra-book/01/pure.html)). `go build` sees comments only, so Gobra resolves every name in a spec with its own parser.

**Dafny `{:extern}`.** A body-less `{:extern}` method "must have a body in non-Dafny compiled code in the target language", and "when there is no body, Dafny assumes that the ensures clauses are true without proof" ([DafnyRef](https://dafny.org/latest/DafnyRef/DafnyRef#sec-extern)). The spec trusts foreign code, which is the reverse of bend-bridge, where Bend is proven and runs.

**Liquid Haskell reflection.** "The key idea is to reflect the code implementing a user-defined function into the function's (output) refinement type." Proofs are ordinary programs that use pattern matching and recursion, and the paper checks the Monoid, Functor, Applicative and Monad laws this way ([POPL 2018, arXiv 1711.03842](https://arxiv.org/abs/1711.03842)). This is the closest model for bend-bridge. The generated Bend def is the reflected function, and a law's proof is a Bend def that matches and recurses.

**Four ways to keep the spec on the real function:**
1. **Generated link to a resolved symbol.** Prusti `spec_id`, hax (TS doc) and Creusot (section 1) do this. The spec is a host function, so the host compiler resolves its names.
2. **Spec calls inside the body.** Nagini does this, and mypy types them.
3. **Comments read by the verifier's own parser.** Gobra, CN and LemmaScript (TS doc) do this. The verifier must resolve names itself.
4. **Reflection.** Liquid Haskell puts the function itself into the logic.

bend-bridge uses 1 and 4 already: a `HostLaw` names functions through `call.fn` ids that the frontend resolved. Keep it that way for Go and Python. A Go law is a Go function returning `bool`, resolved through `TypesInfo.Uses`. A Python law is a function under a decorator that does nothing at run time (Nagini's `@Pure` pattern), resolved through mypy. Way 3 needs a second parser and name resolver in every frontend.

## 6. Type-directed frontends

**Rust, for comparison.** Prusti reads MIR, with borrow-checker facts, through `rustc_driver` callbacks. Creusot reads THIR for specs and MIR for programs (section 1). Charon reads MIR, and hax exports THIR as JSON to an OCaml engine (TS doc). Each one asks rustc for typed IR. Gobra is the exception. It re-parses Go with its own grammar (section 1) because its specs live inside comments, and as a result it tracks every Go language change itself.

### Go

- **Loading.** `packages.Load(cfg *Config, patterns ...string) ([]*Package, error)`, with `Config.Mode` set to `NeedName | NeedFiles | NeedSyntax | NeedTypes | NeedTypesInfo | NeedImports | NeedDeps` and `Config.Dir` set. The result gives `Package.Syntax` (the `go/ast` files), `Package.Types`, `Package.TypesInfo`, `Package.Fset` and `Package.Errors`. "The default build tool is the go command" ([go/packages](https://pkg.go.dev/golang.org/x/tools/go/packages)).
- **Types.** `types.Info` "Types maps expressions to their types, and for constant expressions, also their values". Alongside it are `Defs`, `Uses`, `Selections` and `Instances`, read with `Info.TypeOf(e ast.Expr) Type` and `Info.ObjectOf(id *ast.Ident) Object`. Named types expose `Underlying()`, giving `*types.Struct`, `*types.Interface`, `*types.Signature`, `*types.Slice`, `*types.Map`, `*types.Pointer` or `*types.Basic`, where `BasicKind` is one of `Uint32`, `Int64`, `UntypedInt` and so on ([go/types](https://pkg.go.dev/go/types)).
- **Ids.** A function's stable id is `(*types.Func).FullName()` ([go/types](https://pkg.go.dev/go/types#Func.FullName)), and a call resolves through `TypesInfo.Uses` on the callee identifier.
- **Mapping Go types to the type IR.**
  - A struct maps to a record.
  - A sealed interface (one with an unexported method) maps to a union. Its cases are the package's named types that implement it, and a type switch ([spec](https://go.dev/ref/spec#Type_switches)) maps to `branch`.
  - A named integer type with a `const` block maps to an enum. Go enums are open, since any integer converts to the type, so every `branch` on one needs `otherwise`.
- **go/ssa.** It builds SSA "for the bodies of functions", with `BasicBlock`, `Phi`, `BinOp` and `If`/`Jump`/`Return`/`Panic` terminators, through `ssautil.AllPackages` and `Program.Build`, and its `InstantiateGenerics` mode monomorphises ([go/ssa](https://pkg.go.dev/golang.org/x/tools/go/ssa)). It is a CFG in a pre-v1 module. Do not translate from it (section 2). It is useful only for whole-program checks such as call graphs.

### Python

- **Syntax.** `ast.parse(source, filename='<unknown>', mode='exec', *, type_comments=False, feature_version=None, optimize=-1)`. `col_offset` and `end_col_offset` are "UTF-8 byte offsets", and "The abstract syntax itself might change with each Python release" ([ast](https://docs.python.org/3/library/ast.html)).
- **Types through mypy.** The public API is `mypy.api.run(list[str])`, which "returns a `tuple[str, str, int]`" of reports and exit status, not types ([extending mypy](https://mypy.readthedocs.io/en/stable/extending_mypy.html)). Types come from the internal `mypy.build.build` as Nagini calls it:
  - `BuildSource(path, module, text, base_dir=...)` and `Options()` with `export_types = True` and `preserve_asts = True`;
  - then `result.types` (expression node to type) and `result.graph[module].tree` ([typeinfo.py](https://github.com/marcoeilers/nagini/blob/master/src/nagini_translation/lib/typeinfo.py)).
  - The plugin system "is experimental and prone to change" with "no guarantees about backwards compatibility" (same docs), so the frontend pins its mypy version.
- **Ids.** A function's stable id is the mypy node's `fullname`, and a call resolves through the callee `RefExpr.node` ([mypy/nodes.py](https://github.com/python/mypy/blob/master/mypy/nodes.py)).
- **Pyright** "can be run as either a VS Code extension or as a node-based command-line tool". `--outputjson` emits diagnostics, not types, and no library API is documented ([command-line.md](https://github.com/microsoft/pyright/blob/main/docs/command-line.md)).
- **Mapping Python types to the type IR.**
  - A frozen dataclass or `NamedTuple` maps to a record.
  - A `Union` of record classes maps to a union, with `isinstance` checks and `match` class patterns mapping to `branch`.
  - `enum.Enum` maps to an enum, and `Optional[T]` to `maybe`.

### Process boundary

The Go frontend has to be a Go program and the Python frontend a Python program, because each must call its host's own type checker. Both therefore hand the host IR to core as data, the way hax's rustc driver hands THIR JSON to its OCaml engine and Goose, a Go program, emits Coq.

## Recommendations for bend-bridge's host IR and core lowering

**Host IR** (`packages/core/src/host-ir.ts`, `packages/core/src/ir.ts`)
1. **Take TS names out of core types.** `Field.ts`, `Decl.tsExpr`, `maybe.style`, `map.style` and `array.readonly` describe TS shapes, which contradicts the module doc "Nothing here knows about any host language". Rename `ts` to `host`, and move shape data into a table each frontend owns (VerCors: "Your converter should contain no logic", and the core gets abstractions).
2. **Make unions abstract.** Replace `tagKey` with plain named cases. The frontend decides how a value chooses its case: a TS tag field, a Go type switch on a sealed interface, or a Python `isinstance`/`match`. `branch` already works by case name.
3. **Add `let`, `set` and `op`.** `op` draws from a closed set whose meaning is in the name: `u32.add.wrap`, `int.add`, `int.div.trunc` (Go), `int.div.floor` and `int.mod.floor` (Python), `str.eq`, `str.concat`, `str.len.codepoints`. A frontend maps each operator to the op with the same meaning or refuses it. Core implements each op once (Gillian's actions, Viper's mathematical `Int`, hax's separate wrapping operators).
4. **Add guarded ops for implicit failure.** Division, indexing and map lookup carry a guard that core must find in an enclosing branch, or core refuses. This covers Go panics and Python exceptions without putting exceptions in the IR.
5. **Add one loop form.** `each x in xs` and `repeat n`, each with carried locals and `break`/`continue`/`return` inside. Go `for range`, Python `for in` and TS `for of` all map to it, and core lowers it with the TS doc's `Step` rule.
6. **Number kinds for Go.** Go `uint32` maps to `U32` unchanged. `int`, `int64` and `uint64` need a bounded kind that carries a no-overflow obligation, or refusal. Python `int` maps to `Int`.
7. **A `Result` kind** for Go's `(T, error)` returns. Tuples already exist as a `Decl`.
8. **A versioned JSON form of the host IR**, decoded and validated by core, so frontends written in Go and Python can produce it.

**Core lowering** (one owner for each job)

9. **ANF, SSA renaming and join points in core.** A computed scrutinee becomes a helper-def parameter. A reassigned local becomes a join point parameter (Appel, Kelsey). A small continuation is copied into each arm, and a large one becomes a lambda-lifted join def (Maurer, LCNF), with one size constant.
10. **Match compilation in core.** Expand multi-tag arms and `otherwise` per constructor now. Later, compile nested patterns as Maranget matrices with an exhaustiveness check.
11. **No CFG recovery.** Frontends read ASTs. Refuse `goto` and fall-through, and lower labelled `break`/`continue` through `Step`.
12. **Leave use counting and `+` marking in `bend-term.ts`,** where they already live.

**Frontends**

13. **Go.** Load with `go/packages`, then take every type and every resolution from `go/types`. A function's id is `FullName()`. Refuse pointers, goroutines, channels, `defer`/`recover`, `panic`, `goto`, `len` and indexing on strings, and invalid UTF-8 at the boundary.
14. **Python.** Use `ast` for positions and a pinned `mypy.build` for types, with Nagini's options. Refuse `Any`, `bool` arithmetic, `float`, mutable objects, exceptions, `async` and generators.
15. **Laws are host functions,** checked by the host type checker and linked by resolved id (Prusti, hax, Nagini). Never laws in comments that bend-bridge would have to parse itself (Gobra, CN).

**Validation**

16. **Core owns** the input generator from `K` and a host-IR interpreter. Each frontend owns a runner. The three-way comparison runs in the build, with a fixed seed.

## Open questions

- Does a Bend 2 `match` accept a default arm, or must it list every constructor? The answer decides whether `otherwise` copies bodies or calls a join def.
- Does `int.bend` divide by truncation, floor or Euclid? The answer decides which of Go's and Python's `/` and `%` map without a helper.
- Does Bend have, or plan, a 64-bit word type? Base lists `Nat`, `U32` and `F32` (TS doc §6). Without one, Go `int64` needs a bounded `Int`.
- Should the Python frontend take types from the pinned internal mypy API, or from pyright? Pyright is TypeScript and could run inside Bun, but it documents no library API.
- How does a Go developer mark a translated function and a law: a `//` directive comment, a naming rule, or a `_test.go` file?
- Should Go generics be refused, or monomorphised per use as `go/ssa`'s `InstantiateGenerics` does?
- Where is the copy-or-join threshold? Measure Bend check time on a deep `if` chain.

## Not checked

- Full texts that were only available as PDFs: the Viper, Nagini and Gobra papers, "This is Boogie 2", Maurer et al., Ramsey, Flanagan et al., Kelsey, Alive2 and the VerCors progress report. Their entries rest on the abstract, the docs or the source.
- The Perennial paper, and whether SMACK's default back end is Corral.
- No source titled "Lean 4 as a compiler target" was found.
