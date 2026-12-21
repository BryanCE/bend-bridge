# Shared IRs for verifying many languages

Research notes, checked 2026-12-21. Survey material with recommendations, not a plan. Items marked "local test" were run with bend 2.0.41 or the repo's own `packages/core` on that date.

**Words used here.** An *IR* (intermediate representation) is the program form between source code and output. A *frontend* reads one language into the IR. An *intermediate verification language* (IVL) is an IR made for proving things. A *verification condition* is a logical statement that must hold for the program to be correct. An *SMT solver* (Z3, cvc5) tries to prove such statements automatically. *Lowering* means translating to a simpler form.

## Summary

1. **A small shared source-level IR is the right choice.** The closest existing system is Strata, whose Laurel IR takes Java, Python and Solidity. It uses the same two-step shape bend-bridge has started: language to shared IR, shared IR to one core.
2. **The shared IR does not hold the cost of a language.** The cost is in number rules, standard libraries and runtime behaviour. SMACK added D over LLVM in 15 person-hours, but its Swift support then failed on a `for` loop because Swift's range type had no model.
3. **Keep the structure fixed and make the operations a table.** Strata later added a second IR, Dyn, where each language declares its own types and instructions over a small base. That is how Python's `+` stays out of the core. bend-bridge should do the same for operations, not for control flow.
4. **Wasm, LLVM and JVM bytecode are poor inputs for laws people write.** Names, types and expression structure are lost, and every tool that succeeds rebuilds them. One 637-byte Wasm module took about 3,800 lines of proof.
5. **K-style semantics and deep embedding solve a different problem.** They give a precise meaning to a whole language. Neither yields a readable Bend function that a law can call.
6. **Translate to ordinary Bend functions (shallow embedding).** Bend has no tactics or proof search, and it rejects an interpreter for loops unless you add a step counter (local test).
7. **The current lowering grows exponentially.** It copies the code after a branch into every arm. A function with 12 early-return checks in sequence became 12,327 lines of Bend (local test).
8. **The current host IR cannot cross a process boundary.** `make.fields` is a JavaScript `Map`, and `JSON.stringify` turns it into `{}` with no error (local test). A Go frontend would lose every field.
9. **`ir.ts` already contains TypeScript.** `tsExpr`, `Field.ts` and `maybe.style` are in a file that says it knows no host language. Infer's shared IR shows where that leads: checks for Hack, Swift, Rust and Python all through it.

## 1. Intermediate verification languages

### Strata (AWS): the closest match

**Shape.** Strata is written in Lean and offers "a family of intermediate representations via dialects" ([README](https://github.com/strata-org/Strata)). A *dialect* is a named set of constructs with its own syntax and types, an idea taken from MLIR ([Architecture](https://github.com/strata-org/Strata/blob/main/docs/Architecture.md)). The pipeline has two shared levels:

- **Laurel**, a source-like language with "features common to Java, Python, and JavaScript" ([Laurel README](https://github.com/strata-org/Strata/blob/main/StrataLaurel/Implementation/README.md)).
- **Core**, a smaller language that "roughly mirror[s] the capabilities" of Boogie ([Architecture](https://github.com/strata-org/Strata/blob/main/docs/Architecture.md)).

**Frontends.** I found public ones for [Java](https://github.com/strata-org/jverify), [Python](https://github.com/strata-org/Strata-Python), [Solidity](https://github.com/strata-org/Strata-Solidity), [Rust through Verus](https://github.com/strata-org/Strata-Rust) and [Boogie](https://github.com/strata-org/Strata-Boogie). Java, Python and Solidity go through Laurel. Rust goes straight to Core. The docs name JavaScript as a source language, but I found no public JavaScript frontend.

**What Laurel contains.** `if`, `while` with invariants, labelled blocks, `return`, assignment, field access, calls, `throw`/`try`, contracts, quantifiers, objects, coroutines, and typed operations ([LaurelAST.lean](https://github.com/strata-org/Strata/blob/main/StrataLaurel/Implementation/LaurelAST.lean)). Integer division appears twice, as `Div` (Euclidean) and `DivT` (truncating), because source languages disagree.

**Where language differences go.** The [Designer Guide](https://github.com/strata-org/Strata/blob/main/docs/verso/LaurelDesignerGuide.lean) gives clear rules:

- A feature earns a place when several source languages share it. The guide has a table of features against languages, and every feature must be tied to a design goal.
- Features a compiler can remove "don't need to be considered".
- Language-specific variants stay in the frontend. Java's try-with-resources and Python's `else` on `try` are both rewritten there.
- Failures the source hides become explicit. `a / b` becomes "if b == 0 then throw", and `a[i]` becomes a bounds check.

**Who depends on whom.** Strata calls Core "the narrow waist of an hourglass". Frontends depend on Core; Core depends on no frontend. Their reason: "Every front-end and every analysis must understand Core in full" ([IR Translation Design Philosophy](https://github.com/strata-org/Strata/blob/main/docs/verso/IRTranslationPhilosophyDoc.lean)).

**Two changes of direction worth copying.**

- Python first went directly to Core. That path is now marked deprecated, and "new features should target the Laurel path" ([Strata-Python README](https://github.com/strata-org/Strata-Python)). Skipping the source-level IR did not last.
- Python then gained another path, through [Dyn](https://github.com/strata-org/Strata-Dyn/blob/main/docs/Dyn.md). In Dyn "an environment declares the vocabulary: types and instructions", and "a language's environment refines the base by adding its own". Every Python value has one type, `py.Value`, and `py.add` is a Python instruction ([PythonToDyn](https://github.com/strata-org/Strata-Python/blob/main/docs/PythonToDyn.md)). Laurel's own dynamic type is still listed as planned. I found no document giving the reason for Dyn, so "Laurel fitted dynamic Python badly" is my inference.

**Status.** Strata warns that "there may be breaking changes", and JVerify "is not yet ready for production use".

### Viper

**Frontends.** Gobra (Go), Prusti (Rust), Nagini (Python), VerCors (Java) and Gradual C0 ([Parthasarathy et al. 2024](https://arxiv.org/html/2404.03614v2)).

**IR content.** Fields, methods, functions, predicates and custom domains, with loops and a built-in notion of permission to read or write the heap ([Müller, Schwerhoff, Summers 2016](https://pm.inf.ethz.ch/publications/MuellerSchwerhoffSummers16.pdf)). A *domain* is a new type plus axioms about it.

**Language semantics.** Frontends encode them, mostly as domains. Arrays "are not natively supported" and are defined as a domain (same paper). Gobra keeps its own Go-shaped internal AST, with one encoding module per Go type and separate stub files for `strings`, `strconv`, `time` and others ([Gobra source](https://github.com/viperproject/gobra/tree/master/src/main)). So the frontend has its own IR, and the shared one stays general.

**Level matters.** For the same Chalice programs, the Boogie files were on average 11.2 times larger than the Viper files (2016 paper). A shared IR closer to the source gives smaller output.

### Boogie

Boogie is "a layer on which to build program verifiers for other languages", used by Dafny, VCC, Spec#, Chalice and Move ([README](https://github.com/boogie-org/boogie)). It has no heap, so every frontend must model one ([2024 paper](https://arxiv.org/html/2404.03614v2)).

The language's rules live in a *prelude*, a library of definitions the frontend always includes. Dafny's was once written by hand. It is now generated from Dafny models to "justify various axioms" ([Dafny prelude README](https://github.com/dafny-lang/dafny/blob/master/Source/DafnyCore/Prelude/README.md)). The lesson for us is that a prelude is trusted code, so it needs its own proofs. In Bend it can have them.

### Why3 and WhyML

WhyML is both a language people write and a target for C, Java and Ada tools ([foreword](https://www.why3.org/doc/foreword.html)). The project lists Frama-C, SPARK 2014 and Creusot among its users ([why3.org](https://www.why3.org/)).

- **Unstructured code.** Why3 added MLCFG, a WhyML variant with labels and `goto`, for languages that lack structured control flow. Creusot now targets another added format, Coma ([input formats](https://www.why3.org/doc/input_formats.html), [Creusot](https://github.com/creusot-rs/creusot)).
- **Its own C and Python support is tiny.** micro-C and micro-Python are "designed for teaching purposes". Python lists become arrays "whose size cannot be modified" (same page).
- **Interchange.** For tools, Why3 recommends its S-expression form over WhyML text. Printing and parsing are generated, so the result is "guaranteed to faithfully mirror" the internal tree (same page).

### Loom and Velvet (Lean)

Loom builds verifiers inside Lean. It uses "monadic shallow embedding", where programs are ordinary Lean programs, and state, exceptions and divergence are library types ([POPL 2026](https://ilyasergey.net/assets/pdf/papers/loom-popl26.pdf)). Velvet is a Dafny-like verifier built on it ([repo](https://github.com/verse-lab/velvet)). Neither is a multi-language IR. They matter because they are the nearest design to bend-bridge's backend: translate to the prover's own functions, and keep effects in a library.

### Summary of where semantics live

| System | Fixed core | Language-specific meaning |
|---|---|---|
| Viper | methods, heap, permissions | frontend encodings and domains |
| Boogie | procedures, maps, axioms | prelude per language |
| Why3 | WhyML, plus MLCFG and Coma | frontend and library modules |
| Strata Laurel | features shared by several languages | frontend rewriting, plus a prelude |
| Strata Dyn | blocks, calls, base types | an environment of types and instructions per language |

Not one of them puts language-specific meaning in the shared core and keeps it small.

## 2. Low-level shared forms

### What is gained

One input format covers many languages, and the compiler removes the sugar. ByteBack verifies JVM bytecode and handled Java 17 pattern matching and switch expressions without extra work. Its authors say existing source-level Java verifiers do not keep up with the language ([ByteBack](https://arxiv.org/abs/2409.20071)). SMACK's paper estimates 15 person-hours to add D through LLVM ([Garzella et al. 2020](https://par.nsf.gov/servlets/purl/10188486)).

You also check something nearer to what runs. The AWS-LC project chose SAW (a tool that turns LLVM or machine code into formulas) partly because "proofs had to run on the executed code, rather than a model" ([Boston et al. 2021](https://cdn.amazon.science/4e/23/177acd514c799204ae22f98e193d/verified-cryptographic-code-for-everybody.pdf)).

### What is lost

| Evidence | Source |
|---|---|
| LLVM input loses "type information and precise debugging data" | [Garzella et al.](https://par.nsf.gov/servlets/purl/10188486) |
| SMACK failed Swift's `forloop`, `array`, `method` and `dynamic` tests, mainly for "lacking models of standard libraries and runtime" | same, Table 3 |
| ByteBack runs its own analysis to rebuild types and expressions erased by the compiler | [ByteBack](https://arxiv.org/pdf/2409.20071) |
| In a Java for-each loop, bytecode adds an index that "does not exist in the source code", so a user cannot write an invariant about it | same |
| ByteBack tested 40 small programs, 4 of them Scala. It lacked `invokedynamic` (used for lambdas) and treated machine integers as unbounded | same |
| SAW is bounded: the AWS-LC proofs cover fixed input sizes | [Boston et al.](https://cdn.amazon.science/4e/23/177acd514c799204ae22f98e193d/verified-cryptographic-code-for-everybody.pdf) |
| Loading LLVM code "doesn't necessarily mean that verification will be possible for all language constructs" | [SAW README](https://github.com/GaloisInc/saw-script) |

### WebAssembly

Wasm has a machine-checked definition, and Iris-Wasm is a full proof system over it. Its stack example is 637 bytes of binary. The specification took around 3,800 lines of Coq, which the authors say reflects a version without good automation ([Iris-Wasm](https://www.cl.cam.ac.uk/~jp622/iris-wasm.pdf)).

For bend-bridge the bigger problem is the data. A TypeScript or Go `PaymentState` in Wasm is bytes in linear memory. A law about `state.amountCents` would first need a proof about the memory layout. A Go or JavaScript program would also bring its garbage collector or engine. That last point is my reasoning, not a cited result.

### LLVM and MLIR

- **Alive2** compares LLVM functions before and after optimisation. It found 47 new bugs and led to eight fixes to LLVM's own reference manual ([PLDI 2021](https://web.ist.utl.pt/nuno.lopes/pubs/alive2-pldi21.pdf)). LLVM's meaning was unclear even to its authors. Alive2 unrolls loops to a bound, so it can miss bugs.
- **Vellvm** defines LLVM IR in Coq. The 2021 version covered LLVM 11 without `switch`, and its authors say LLVM's semantics "isn't straightforward to specify, or even necessarily well-defined" ([ICFP 2021](https://www.cis.upenn.edu/~stevez/papers/ZB+21.pdf)).
- **MLIR** is a kit for building IRs from dialects. It "has no support for directly encoding the semantics of operations"; a 2025 paper adds dialects for that ([PLDI 2025](https://pldi25.sigplan.org/details/pldi-2025-papers/60/First-Class-Verification-Dialects-for-MLIR), abstract only). Its idea of named operation sets is useful. Its machinery is not needed here.

### One good use of a compiler IR

A compiler's *typed, high-level* IR can be a good input for one language. Charon reads Rust's MIR and gives tools a cleaner form. Even so, its authors found many MIR choices "unsuitable for analysis", such as pattern matching on raw tags, and rebuilt structured control flow ([Charon](https://arxiv.org/pdf/2410.18042)). So `bend-rs` should read Charon's output, and the shared IR should still sit above it.

## 3. Semantics frameworks: K

In K you write a formal definition of a language as rewrite rules. K then derives an interpreter and a prover from it.

- **JavaScript (KJS).** One first-year PhD student built it in four months. It passes all 2,782 core ECMAScript 5.1 conformance tests. The library was out of scope, and some calls were handed to Node ([PLDI 2015](https://formal-systems-laboratory.github.io/fsl/papers/2015/park-stefanescu-rosu-2015-pldi/park-stefanescu-rosu-2015-pldi.pdf)).
- **EVM (KEVM) and Wasm (KWasm).** Both are maintained and support proofs ([KEVM](https://github.com/runtimeverification/evm-semantics), [KWasm](https://github.com/runtimeverification/wasm-semantics)). Both targets are small machine languages with written specifications. I did not verify effort figures for either.
- **Cost of using it.** KJS's authors reported that most effort in their proofs "went into finding the JavaScript specific part of the specifications" (cited in [ts-to-bend-translation.md](../docs/research/ts-to-bend-translation.md)). A full semantics makes the user prove things about the whole language.

K also has its own prover. Using it would mean dropping Bend. The part to borrow is the method: an executable meaning, tested against the language's own conformance suite.

## 4. Deep and shallow embedding

- **Deep embedding.** The program is data, and an interpreter in the prover gives it meaning. You can prove things about the translation itself.
- **Shallow embedding.** The program becomes a normal function in the prover. The prover's own evaluation and induction work on it directly.

| | Examples | Notes |
|---|---|---|
| Deep | The C language inside VST ([Verified Software Toolchain](https://arxiv.org/pdf/2310.17616); its logic was originally shallow); Boole in Strata, where "both routes keep the program as data" ([README](https://github.com/strata-org/Strata-Boole)) | Can state facts about programs. "Considerably more difficult to reason about" was reported in one search summary, unverified in the text |
| Shallow | Loom and Velvet; Aeneas and hax (see the existing research note); seL4's Simpl ([Isabelle/UTP paper](https://arxiv.org/pdf/1905.05500), via search summary) | Short proofs. The translator is trusted |

### Which suits Bend

Shallow, for four reasons.

1. **Bend has no tactics and no proof search** ([README, Limitations](https://github.com/bendlang/bend)). Deep embeddings depend on that automation to hide the interpreter.
2. **Termination.** I wrote a small interpreter with a `While` node. Bend rejected `run(While{body}, run(body, 1n+p))` with "expected: a call smaller than run(...)". It passed only with a fuel argument, a counter that limits the steps. Every law would then need to show that the fuel is enough.
3. **Production speed.** bend-bridge runs the compiled Bend. An interpreter would run the user's function as data.
4. **Readability.** The user would see `eval(prog(), [x])` in a failed goal, not `step(state, event)`.

A deep embedding does work for simple expressions. `eval(Add{Var{0n}, Lit{0n}}, [x]) == x` passed with the same proof as the shallow version, including under `--verdict` (local test). This gives a later option. A small deep embedding of the host IR *in Bend*, used only to prove that lowering rules keep their meaning, would shrink the trusted code. It should not be on the path for user laws.

## 5. How IRs are stored, checked and tested

**Version check.** Charon writes its version into each file and the reader refuses any other version. The code compares "versions for equality" ([export.rs](https://github.com/AeneasVerif/charon/blob/main/charon/src/export.rs)). It also records `has_errors`, so a partial result cannot pass as complete. Strata-Rust pins one exact Verus commit because "the log format changes between Verus releases" ([README](https://github.com/strata-org/Strata-Rust)).

**One schema, generated writers.** Strata generates the Java and Go types and serialisers for Laurel from the Lean definition, using Amazon Ion ([Java](https://github.com/strata-org/Strata/blob/main/docs/DDMJavaCodeGen.md), [Go](https://github.com/strata-org/Strata/blob/main/docs/GoIonCodeGen.md)). Two details from those pages apply to JSON as well:
- Java maps Lean integers to `long`, while Go uses `*big.Int`. Large numbers need a stated encoding.
- `Option (Option a)` is lossy, because "none" and "some none" are both written as null.

**Protobuf.** It handles gradual change well, since readers skip unknown fields. That is the wrong default here: an old core that skips an unknown field may prove the wrong program. This is my judgement, not a cited result.

**Validation.** Infer's shared language, Textual, has a strict check and a "keep going" mode that returns the valid part of a module plus the errors ([TextualVerification.mli](https://github.com/facebook/infer/blob/main/infer/src/textual/TextualVerification.mli)). Laurel's passes each declare the shapes they no longer accept, and a violation fails the build ([Implementor Guide](https://github.com/strata-org/Strata/blob/main/docs/verso/LaurelImplementorGuide.lean)).

**In-process or not.** Infer accepts both. Python builds the IR in memory, and Hack's separate Rust tool writes it as text ([TutoFrontend.ml](https://github.com/facebook/infer/blob/main/infer/src/textual/TutoFrontend.ml)). That file is also a complete tutorial frontend for a toy language that compiles as part of the project. It is a good model for a "write a new frontend" guide.

**Testing across frontends.**
- SMACK wrote the same small programs (loop, array, method, dynamic dispatch) in 8 languages. A failure points at one feature in one language ([paper](https://par.nsf.gov/servlets/purl/10188486), [suite](https://github.com/soarlab/gandalv)).
- Strata-Python runs translated programs and compares them with CPython, and keeps expected IR files ([PythonToDyn](https://github.com/strata-org/Strata-Python/blob/main/docs/PythonToDyn.md)).
- Viper's translation to Boogie can emit an Isabelle proof for each run, which removes the translator from the trusted code ([2024 paper](https://arxiv.org/html/2404.03614v2)). The authors note that soundness bugs in such translations "can and do arise".

**Source positions.** Every tool puts positions on nodes, not only on functions. Laurel wraps each node with a file range. Viper has a position type with file, start, optional end, and an id "intended to be used by frontends to identify the origin of a node" ([Position.scala](https://github.com/viperproject/silver/blob/master/src/main/scala/viper/silver/ast/Position.scala)). Why3 has location marks in its text format ([syntax](https://www.why3.org/doc/syntaxref.html)). Strata points out that mapping an error back "is not a single hop": each lowering step needs its reverse ([philosophy doc](https://github.com/strata-org/Strata/blob/main/docs/verso/IRTranslationPhilosophyDoc.lean)).

**Admitted facts.** Strata-Python separates `@ensures` (to be verified) from `@admit` (assumed). It refuses `@ensures` on a library function with no body, rather than assume it silently ([README](https://github.com/strata-org/Strata-Python)).

## 6. When IRs grow too large or too specific

- **Semgrep's generic AST** is "mostly the factorized union" of about 30 languages. The file is 2,632 lines. It has many `Other...` cases that hold anything that did not fit. Its own comment says it "has become gradually more and more a generic CST" (a tree that keeps source tokens), and that it may be time to rename it. Semgrep has a separate, smaller language for dataflow analysis ([AST_generic.ml](https://github.com/semgrep/semgrep/blob/develop/src/ast_generic/AST_generic.ml)). A union is fine for matching patterns. It cannot have one meaning, so it cannot be proved about.
- **Infer's Textual** has a small core of types and instructions. Around it are `is_hack_init`, `swift_tuple_class_name`, `mk_python_args`, `is_rust_mut`, and a call signature with one case for Hack and one for `Other` ([Textual.mli](https://github.com/facebook/infer/blob/main/infer/src/textual/Textual.mli)). Each was a small addition.
- **Laurel** is young, and its AST file is already over 3,000 lines, though much of that is documentation and helpers. It has coroutines, heap frames, exceptions and object features. It needs them because it verifies programs that change shared state. bend-bridge refuses those programs, so it can stay far smaller.

Rules that follow:

1. No case in the IR names a language.
2. No `other` or `raw` case. What cannot be expressed is refused with a reason.
3. A new structural case needs two languages that use it and one meaning that fits both.
4. Everything else is an operation in a table, or a rewrite in the frontend.

## 7. Comparison

| | Source-level IR | Compiler IR per language | Wasm or LLVM | K-style semantics | Deep embedding in Bend |
|---|---|---|---|---|---|
| Languages covered | Each needs a frontend | One each | Any that compiles to it | Each needs a full semantics | Each needs a frontend |
| Work per language | Medium: subset, number rules, library models | Medium, less parsing, tied to compiler version | Low to start, high for runtime and library models | High | Medium, plus the interpreter |
| Names and types kept | Yes | Mostly | No | Yes | Yes, as data |
| Law reads like the source | Yes | Yes after rebuilding | No | In K's notation | Through `eval` |
| Fits Bend's proofs | Good | Good if lifted to the shared IR | Poor | Does not use Bend | Poor |
| Can run in production | Yes, compiled Bend | Yes | The original runs | No | Slow |
| Main trusted part | Frontend, op table, lowering | Same, plus the compiler's IR | Memory and runtime models | The semantics | Frontend, interpreter |
| Evidence | Strata, Viper, Why3 | Charon, Creusot | SMACK, SAW, ByteBack, Iris-Wasm | KJS, KEVM | Boole, VST's C |
| Verdict | **Use** | Use as an *input* for Rust | No | Borrow the testing method | Later, for checking the lowering |

**Recommendation.** Keep one small, structured, source-level IR, lowered to ordinary Bend functions. Put number and library meaning in a table of named operations backed by Bend definitions.

## 8. What this means for bend-bridge

### What is already right

- One lowering, owned by core, with frontends that only produce IR.
- Structured control flow, not labels and jumps.
- Calls refer to stable ids, not spellings.
- Refusals carry a place, a reason and a fix, and lowering continues past the first one.

### Problems in the current code

| # | Finding | Where | Change |
|---|---|---|---|
| 1 | Code after a branch is copied into every arm. A test with 2, 4, 8 and 12 sequential early-return checks gave 21, 63, 795 and 12,327 lines | `block`, the `path` helper in `lower-host.ts` | Emit one Bend def for the shared rest, with its live variables as parameters. PROVE-TS.md already calls for this |
| 2 | `fields` is a `ReadonlyMap`, which JSON writes as `{}` | `host-ir.ts`, `make` | Use an array of `{ name, value }`. Order also records evaluation order |
| 3 | `field.of` is a variable name, so `a.b.c` and `f(x).y` cannot be written | `host-ir.ts` | Make it a `Value` |
| 4 | Branches work on a tag only. A boolean condition has no form | `host-ir.ts`, `lower-host.ts` | Add `if` |
| 5 | `Where` is text like `file:12 name` | `host-ir.ts` | Use a span with file, start and end |
| 6 | Number types are Bend's (`Nat`, `U32`, `F32`, `Int`), so Go's `int64` has no name and its wrapping cannot be stated | `NumKind` in `ir.ts` | Name the host's type; let the table choose the Bend one |
| 7 | A numeric literal is a JavaScript `number`, which cannot hold all `int64` values | `lit` | Use decimal text |
| 8 | A law is only an equation, with no assumptions | `HostLaw` | Add `given`. PROVE-TS.md needs it for `implies` |
| 9 | `tsExpr`, `Field.ts` and `maybe.style` are TypeScript | `ir.ts` | Rename to `host`, and move spelling into data the frontend owns |
| 10 | Core messages say "a function bend-ts translates" | `lower-host.ts`, `call` | Take the tool name from the program header |

### What is missing, by area

- **Locals.** No `let`, no assignment. Lowering can rebind, as PROVE-TS.md says.
- **Loops.** Three forms are enough: over a list, counted, and `while` with a decreasing measure. Each needs `break` and `continue`. Loop invariants are not needed in the IR, since in Bend they are separate lemmas about the generated loop function.
- **Numbers.** See the operation table below.
- **Errors.** Nothing for a function that can fail. Go returns an error as a value, TypeScript throws, and Rust uses `Result`. All three fit a function with a declared failure type, lowered to Bend's `Result`.
- **Generics.** Do not add type variables. Emit one copy per concrete use and record what it came from. This matches PROVE-TS.md.
- **Modules.** There is no container for functions, types, externals and laws together, and no version. Bend also forbids mutual recursion, so core must sort functions and report cycles.
- **External functions.** Nothing yet. See below.

### Operations as a table

The IR should not have `+`. It should have `op: "i64.add.wrap"`. Each entry in core's table gives its argument types, result type, meaning, Bend definition, and test cases.

| Source | Operation | Bend side |
|---|---|---|
| Go `a + b` on `int64` | `i64.add.wrap` | a bridge library type; Bend has no 64-bit integer today |
| Rust `a + b`, panics on overflow in debug builds | `i64.add.checked` | returns `Result` |
| Python `a + b` on `int` | `int.add` | `Int` in `int.bend` |
| TypeScript `a + b`, branded `Nat` | `nat.add.exact` | `Nat.add`, with a range condition |
| Go `a / b` | `i64.div.trunc` | truncating |
| Python `a // b` | `int.div.floor` | flooring |

- The frontend picks the operation, because it knows its language.
- Core refuses any operation it has no entry for.
- Each entry's test cases run in Bend and in every host language that uses it. A frontend author then learns at once if `div.floor` was the wrong choice.
- Conditions such as "b is not zero" belong to the entry. The check that they hold should be one pass in core, not repeated in `packages/ts` and later in Go.

Bend plans U64 and F64 itself and does not accept outside patches for them ([WONTFIX](https://github.com/bendlang/bend/blob/main/WONTFIX.txt)). A table lets the Bend side change later with no change to frontends.

### External functions

Bend has no way to assume a fact: a law without a proof prints SOME PROOFS FAIL ([guide](https://github.com/bendlang/bend/blob/main/guide/GUIDE.md)). `--verdict` also refuses code that relies on foreign functions. Three options remain:

1. **Model.** The developer supplies a Bend definition, and it is compared with the real function by tests. Best for pure library calls.
2. **Result as input.** The external call happens outside, and its result becomes a parameter. The law then holds for every possible result. This passed `--verdict` (local test) and is the best default for I/O, clocks and databases.
3. **Function as parameter, with an assumption in the law.** This passed `--verdict` for one call. Bend rejected a second use with "consumed more than once", because functions can be used once only (local test).

Every report should list the models and assumptions used, as Strata does with `@admit`.

### Proposed shape

A sketch. Names are suggestions.

```ts
/** Everything one frontend run produces. JSON-safe: no Map, no undefined, no bigint. */
export type HostProgram = {
  readonly ir: 1;                       // core refuses any other number
  readonly frontend: { readonly tool: string; readonly version: string; readonly language: string };
  readonly files: readonly { readonly path: string; readonly sha256: string }[];
  readonly types: readonly HostDecl[];
  readonly fns: readonly HostFn[];
  readonly externs: readonly HostExtern[];
  readonly laws: readonly HostLaw[];
  readonly problems: readonly Problem[]; // refused functions stay visible
};

export type Span = { readonly file: number; readonly start: Pos; readonly end: Pos; readonly from?: string };
export type Pos = { readonly line: number; readonly col: number };  // `from`: "for...of", "?."

/** The host's type. Core's table maps it to Bend. */
export type HostType =
  | { readonly k: "bool" } | { readonly k: "text" }
  | { readonly k: "int"; readonly bits: 8 | 16 | 32 | 64 | null; readonly signed: boolean } // null: unbounded
  | { readonly k: "float"; readonly bits: 32 | 64 }
  | { readonly k: "nat" }               // whole number with a checked range, e.g. a TS brand
  | { readonly k: "list"; readonly item: HostType }
  | { readonly k: "maybe"; readonly inner: HostType }
  | { readonly k: "map"; readonly key: HostType; readonly value: HostType }
  | { readonly k: "ref"; readonly name: string };

export type Value =
  | { readonly v: "var"; readonly name: string; readonly at: Span }
  | { readonly v: "field"; readonly of: Value; readonly field: string; readonly at: Span }
  | { readonly v: "make"; readonly type: string; readonly tag: string | null;
      readonly fields: readonly { readonly name: string; readonly value: Value }[]; readonly at: Span }
  | { readonly v: "lit"; readonly type: HostType; readonly text: string; readonly at: Span }
  | { readonly v: "op"; readonly op: string; readonly args: readonly Value[]; readonly at: Span }
  | { readonly v: "call"; readonly fn: string; readonly args: readonly Value[]; readonly at: Span }
  /** Lazy choice: covers ?:, && and || with no copies. */
  | { readonly v: "if"; readonly cond: Value; readonly then: Value; readonly else: Value; readonly at: Span };

export type Block = readonly Stmt[];

export type Stmt =
  | { readonly s: "let"; readonly name: string; readonly type: HostType; readonly value: Value; readonly at: Span }
  | { readonly s: "set"; readonly name: string; readonly value: Value; readonly at: Span }   // locals only
  | { readonly s: "if"; readonly cond: Value; readonly then: Block; readonly else: Block; readonly at: Span }
  | { readonly s: "branch"; readonly on: Value;
      readonly arms: readonly { readonly tags: readonly string[]; readonly body: Block }[];
      readonly otherwise: Block; readonly at: Span }
  | { readonly s: "each"; readonly item: string; readonly index: string | null; readonly of: Value;
      readonly body: Block; readonly label: string; readonly at: Span }
  | { readonly s: "count"; readonly index: string; readonly from: Value; readonly below: Value;
      readonly body: Block; readonly label: string; readonly at: Span }
  | { readonly s: "while"; readonly cond: Value; readonly decreases: Value;
      readonly body: Block; readonly label: string; readonly at: Span }
  | { readonly s: "break" | "continue"; readonly label: string; readonly at: Span }
  | { readonly s: "return"; readonly value: Value; readonly at: Span }
  | { readonly s: "fail"; readonly error: Value; readonly at: Span }
  /** Call something that can fail. No `onError`: the failure goes to the caller. */
  | { readonly s: "try"; readonly name: string; readonly call: Value;
      readonly onError: { readonly name: string; readonly body: Block } | null; readonly at: Span };

export type Param = { readonly name: string; readonly type: HostType };

export type HostFn = {
  readonly id: string;                  // "src/payments.ts#step", "example.com/pay.Step"
  readonly name: string;
  readonly doc: readonly string[];
  readonly instance: { readonly of: string; readonly types: readonly HostType[] } | null; // one copy of a generic
  readonly params: readonly Param[];
  readonly ret: HostType;
  readonly fails: HostType | null;
  readonly body: Block;
  readonly at: Span;
};

export type HostExtern = {
  readonly id: string;
  readonly params: readonly Param[];
  readonly ret: HostType;
  readonly fails: HostType | null;
  readonly how:
    | { readonly by: "model"; readonly bend: string }  // a Bend def, compared with the real one by tests
    | { readonly by: "input" };                        // its result becomes a parameter of the caller
  readonly at: Span;
};

export type HostLaw = {
  readonly name: string;
  readonly doc: readonly string[];
  readonly params: readonly Param[];
  readonly given: readonly Value[];     // boolean assumptions
  readonly lhs: Value; readonly rhs: Value; readonly type: HostType;
  readonly at: Span;
};

/** One entry of core's operation table. Not part of the program. */
export type Op = {
  readonly op: string;                  // "i64.add.wrap"
  readonly args: readonly HostType[];
  readonly ret: HostType;
  readonly fails: boolean;
  readonly requires: string | null;     // e.g. "arg 1 is not zero"
  readonly bend: string;                // the def in the bridge's Bend library
  readonly cases: readonly { readonly args: readonly string[]; readonly want: string }[];
};
```

Not included, on purpose: objects with identity, shared mutable state, closures as values, `async`, inheritance, type variables, an "any" type. A dynamic language gets in by having the frontend work out types first and refuse what stays unknown.

### Order of work

1. Fix the exponential copying in `lower-host.ts`. It affects the current slice.
2. Make the IR JSON-safe with a version, spans and a validator in core. Doing this before `bend-go` avoids a breaking change with two frontends.
3. Split the number type from Bend's kinds and start the operation table with the few operations `quote` needs.
4. Add `let`, `set`, `if`, then `each` and `count`, then `fail` and `try`.
5. Write a shared test set: the same 10 to 15 small functions in every supported language, with expected IR and expected results.
6. Write the Go frontend early, for `step` only. A second language is the real test of whether the IR is neutral.

## 9. Open questions

1. Should the schema be the TypeScript types, with JSON Schema generated for Go, or a neutral schema file that generates both?
2. Is a `maybe` inside a `maybe` ever needed? PROVE-TS.md maps missing, `undefined` and `null` to one case, so the IR could forbid it.
3. How large are proofs about wrapped 64-bit integers in Bend before U64 arrives? This decides whether Go integers are usable at first. Not tested.
4. Where should evaluation order be fixed? With `fail` inside arguments, order becomes visible. The sketch avoids this by allowing failing calls only in `try`.
5. Can one checked pass over the IR cover the range conditions for all languages, or do some need language facts?
6. How much of the lowering could be proved with a small deep embedding in Bend, and is that worth more than tests?
7. Why did Strata add Dyn beside Laurel? The answer would tell us how far a source-level IR can go for Python.

## 10. Sources

**Not verified.** Charon's JSON format is taken from its README and code, not the paper. The MLIR paper was read as an abstract. The seL4/Simpl note and one deep-embedding quote come from search summaries. No effort figures for KEVM or KWasm were found. Strata, Dyn and JVerify change daily; quotes are from their main branches on 2026-12-21.

**Strata.** [Repo](https://github.com/strata-org/Strata), [Architecture](https://github.com/strata-org/Strata/blob/main/docs/Architecture.md), [Designer Guide](https://github.com/strata-org/Strata/blob/main/docs/verso/LaurelDesignerGuide.lean) ([published](https://strata-org.github.io/Strata/laureldesign/html-multi/)), [IR philosophy](https://github.com/strata-org/Strata/blob/main/docs/verso/IRTranslationPhilosophyDoc.lean), [repository split](https://github.com/strata-org/Strata/issues/1168), [Python](https://github.com/strata-org/Strata-Python), [Dyn](https://github.com/strata-org/Strata-Dyn), [Rust](https://github.com/strata-org/Strata-Rust), [Solidity](https://github.com/strata-org/Strata-Solidity), [Boole](https://github.com/strata-org/Strata-Boole), [JVerify](https://github.com/strata-org/jverify)

**Other IVLs.** [Viper 2016](https://pm.inf.ethz.ch/publications/MuellerSchwerhoffSummers16.pdf), [Viper to Boogie validation 2024](https://arxiv.org/html/2404.03614v2), [Silver](https://github.com/viperproject/silver), [Gobra](https://github.com/viperproject/gobra), [Prusti](https://github.com/viperproject/prusti-dev), [Boogie](https://github.com/boogie-org/boogie), [Dafny prelude](https://github.com/dafny-lang/dafny/blob/master/Source/DafnyCore/Prelude/README.md), [Why3 input formats](https://www.why3.org/doc/input_formats.html), [Creusot](https://github.com/creusot-rs/creusot), [Loom](https://ilyasergey.net/assets/pdf/papers/loom-popl26.pdf), [Velvet](https://github.com/verse-lab/velvet)

**Low-level forms.** [ByteBack](https://arxiv.org/abs/2409.20071), [SMACK multi-language](https://par.nsf.gov/servlets/purl/10188486), [SAW](https://github.com/GaloisInc/saw-script), [AWS-LC proofs](https://cdn.amazon.science/4e/23/177acd514c799204ae22f98e193d/verified-cryptographic-code-for-everybody.pdf), [Iris-Wasm](https://www.cl.cam.ac.uk/~jp622/iris-wasm.pdf), [Alive2](https://web.ist.utl.pt/nuno.lopes/pubs/alive2-pldi21.pdf), [Vellvm](https://www.cis.upenn.edu/~stevez/papers/ZB+21.pdf), [MLIR verification dialects](https://pldi25.sigplan.org/details/pldi-2025-papers/60/First-Class-Verification-Dialects-for-MLIR), [Charon](https://arxiv.org/pdf/2410.18042)

**K.** [KJS](https://formal-systems-laboratory.github.io/fsl/papers/2015/park-stefanescu-rosu-2015-pldi/park-stefanescu-rosu-2015-pldi.pdf), [KEVM](https://github.com/runtimeverification/evm-semantics), [KWasm](https://github.com/runtimeverification/wasm-semantics)

**Embeddings.** [Deep v.s. shallow](https://arxiv.org/pdf/2310.17616), [Isabelle/UTP](https://arxiv.org/pdf/1905.05500)

**Large IRs.** [Semgrep AST_generic](https://github.com/semgrep/semgrep/blob/develop/src/ast_generic/AST_generic.ml), [Infer Textual](https://github.com/facebook/infer/blob/main/infer/src/textual/Textual.mli), [Infer tutorial frontend](https://github.com/facebook/infer/blob/main/infer/src/textual/TutoFrontend.ml)

**Bend.** [README](https://github.com/bendlang/bend), [guide](https://github.com/bendlang/bend/blob/main/guide/GUIDE.md), [WONTFIX](https://github.com/bendlang/bend/blob/main/WONTFIX.txt)
