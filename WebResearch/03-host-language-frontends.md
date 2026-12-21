# Host language frontends: getting Go, Python, Rust, Java, Kotlin, C#, C and Swift into Bend

Checked 2026-12-21. This is survey material. `docs/PROVE-TS.md` holds the plan.

Three kinds of evidence appear below. A linked claim comes from the linked page. "Probe" means I ran it locally (Go 1.25.3, Python 3.14.0, clang 18, Bend 2.0.41). "Unverified" means I found no primary source. The ratings and the order are my judgement.

Terms used throughout:

- **Frontend**: the tool that parses source, resolves names and assigns types.
- **AST**: the syntax tree of the source, with `if`, `for` and `switch` intact.
- **SSA**: a compiler form where every variable is assigned once and control flow is jumps between blocks.
- **Sum type**: a type that is exactly one of a fixed list of cases. TypeScript spells it as a tagged union.
- **Aliasing**: two names reaching the same mutable memory, so a write through one changes the other.
- **Verifier**: a tool that proves code meets a specification for all inputs.
- **SMT solver**: an automatic prover, such as Z3, that most verifiers call.
- **Differential test**: run two versions on the same inputs and compare the results.

## Summary

1. **Go cannot run the proven Bend code the way TypeScript does.** Bend's C output is one whole program with a `main`, and the JS loader is the only supported way to call pure defs from a host ([#813](https://github.com/bendlang/bend/issues/813)). For Go the original function would probably stay in production, so the translator becomes something you have to trust. This is the largest difference between `bend-ts` and `bend-go`, and it affects the wording of every claim.
2. **Go has the best frontend after TypeScript.** `go/packages` plus `go/types` gives typed, resolved syntax from the official toolchain. A `tool` line in `go.mod` pins the reader per project.
3. **Read Go's AST, not its SSA.** The host IR is structured, and `go/ssa` replaces loops and branches with unstructured control flow ([docs](https://pkg.go.dev/golang.org/x/tools/go/ssa)). Goose, the most mature Go translator, also works from the AST.
4. **Go's 64-bit integers are the hardest value problem.** `int`, `int64` and `uint64` wrap. Bend's `Nat` stops past 2^48-1, and Bend has no native signed or 64-bit type. Bend lists `U64` as planned, with no date ([WONTFIX, SOON section](https://github.com/bendlang/bend/blob/main/WONTFIX.txt)).
5. **Go has no sum types and none are coming soon.** The proposals are still open. The usual stand-in is an interface with an unexported method, which a frontend can recognise. The interface can still be nil, and an integer enum can hold unlisted values.
6. **The host IR does not survive JSON today.** `make.fields` is a `ReadonlyMap`, and `JSON.stringify` turns a map into `{}`. That has to change before any frontend can run outside the TypeScript process.
7. **Python has the most demand and the closest integers, but the weakest types.** Its `int` is unbounded and fits `Int` best, and it iterates strings by code point as Bend does. Annotations are not enforced at run time.
8. **Python's types can now be read from Node.** `pyright-typeserver` is an npm package that answers type queries over JSON-RPC ([docs](https://github.com/microsoft/pyright/blob/main/docs/type-server.md)).
9. **Rust is the closest match in meaning, and the most crowded.** Charon already writes structured, typed JSON. Aeneas, hax, Verus, Creusot and Kani already serve Rust users.
10. **C# now has real sum types.** `union` and `closed` shipped as normal features of C# 15 in .NET 11 ([Microsoft](https://learn.microsoft.com/en-us/dotnet/csharp/whats-new/csharp-15)).

## How any frontend talks to the core

Every frontend should be a small program in its own language that prints JSON. The TypeScript core starts it, reads the JSON from standard output and checks it against a schema.

This shape has precedents:

- hax exports rustc's typed tree as JSON for an engine written in OCaml ([architecture](https://github.com/pereq-dev/hax/blob/main/docs/dev/architecture.md)).
- Charon writes a file that other programs read with a JSON parser ([README](https://github.com/AeneasVerif/charon/blob/main/README.md)).

The message needs a schema version, the frontend and compiler versions, the build target, the types, the functions, the laws and the refusals. The frontend refuses what its own language means differently. The core refuses what Bend cannot express. `host-ir.ts` already draws that line.

## TypeScript: additions to the existing doc

`docs/research/ts-to-bend-translation.md` covers TypeScript in depth. Three additions:

- **LemmaScript** now lists [case studies](https://github.com/midspiral/LemmaScript/blob/HEAD/CASE_STUDIES.md) on verified programs, libraries and apps. It still calls itself a Tech Preview ([README](https://cdn.jsdelivr.net/npm/lemmascript/README.md)). I did not read the case studies. They are worth reading for which real code its subset rejected.
- **String order.** Bend's `String.order` compares character codes ([base.bend](https://github.com/bendlang/bend/blob/main/bend2/base.bend)). JS `<` compares UTF-16 units ([ECMA-262](https://tc39.es/ecma262/#sec-islessthan)). They disagree for text mixing characters above U+FFFF with characters from U+E000 to U+FFFF. `PROVE-TS.md` does not mention `<` on strings, so it belongs on the refusal list.
- **Deep recursion.** Bend's JS output overflows the host stack on long non-tail recursion, for example `List.length` over 200k elements ([WONTFIX](https://github.com/bendlang/bend/blob/main/WONTFIX.txt)). Generated loops need a length limit at the boundary, or tail calls.

## Go

### Frontend

Use `golang.org/x/tools/go/packages` to load and `go/types` to resolve.

- `packages.Load` takes normal package patterns, asks the `go` command, and returns syntax with type information. Other build systems plug in through a driver ([docs](https://pkg.go.dev/golang.org/x/tools/go/packages)).
- It runs in Go's own ecosystem, as an ordinary Go program.
- A `tool` directive in `go.mod` (Go 1.24+) adds the reader as a pinned dependency run with `go tool` ([modules reference](https://go.dev/ref/mod#go-mod-file-tool)).

Probe: about 60 lines of standard-library Go printed JSON for a small payment `Step` function. It contained the type of each operand, the resolved value and type of each enum constant, the narrowed variable type in each type-switch arm (`Info.Implicits`), the implementers of a sealed interface, and the `//bend:prove` comment. That is everything the current host IR needs from Go.

**AST or SSA.** Goose imports `go/ast`, `go/types` and `go/packages` ([source](https://github.com/mit-pdos/perennial/blob/lean/goose/skip.go)). go2lean uses `go/ssa` and turns each join into a block with parameters ([design](https://github.com/fooexec/go2lean/blob/HEAD/docs/design.md)). SSA would save work on assignment and short-circuit logic. It would also lose the source shape needed for readable Bend, readable proofs and good refusals. Start from the AST. Rebinding locals belongs in the core, because every language needs it.

### Who already verifies Go

| Tool | What it does | Accepts | Limits |
|---|---|---|---|
| [Goose / Perennial](https://github.com/mit-pdos/perennial) | Translates Go into a language with a formal meaning, then proves in Lean 4 | Slices, maps, channels, interfaces, `defer`, goroutines ([README](https://github.com/mit-pdos/perennial/blob/lean/goose/README.md)) | The translator is trusted. Assumes linux/amd64. Publishes [known unsound cases](https://github.com/mit-pdos/perennial/blob/lean/docs/KNOWN_LIMITATIONS.md) |
| [Gobra](https://github.com/viperproject/gobra) | Checks annotated Go with an SMT solver | Integers, structs, pointers, slices, interfaces, channels ([tutorial](https://github.com/viperproject/gobra/blob/master/docs/tutorial.md)) | Calls itself a prototype. String support is "very limited". Overflow checking is [off by default](https://github.com/viperproject/gobra/blob/master/src/main/scala/viper/gobra/frontend/Config.scala) |
| [go2lean](https://pkg.go.dev/github.com/fooexec/go2lean) | Searches a Lean model for counterexamples, then confirms them with `go test` | Says it fully translates 72% of standard library functions | Mainly a bug finder. Proofs cover a [narrow class](https://github.com/fooexec/go2lean/blob/HEAD/docs/limitations.md) and [do not show termination](https://github.com/fooexec/go2lean/blob/HEAD/docs/trust.md) |

Goose has moved. The old `goose-lang/goose` repo is archived and [points to Perennial](https://github.com/goose-lang/goose), whose main branch now targets Lean 4 instead of Rocq.

Three lessons for bend-go:

- Goose needs a memory model because it accepts aliasing. bend-bridge can refuse aliasing and stay pure.
- Even Goose has open soundness bugs around nil pointers, nil functions and map iteration. Refuse those forms in version 1.
- go2lean lets users write rules as Go functions returning `bool`. Those rules also run as tests. This is the "laws in the host language" idea, already working for Go.

go2lean is one month old by tag and had 8 stars when checked. Treat its numbers as self-reported.

### Semantics that will bite

Rules come from the [Go specification](https://go.dev/ref/spec), version go1.27, unless noted.

| Go | Bend | What to do |
|---|---|---|
| Integer overflow wraps and never panics | `U32` wraps. `Nat` stops past 2^48-1 | `uint32` maps to `U32`. Mask after each `uint8` and `uint16` operation. Other widths need a range proof or a refusal |
| `int` and `uint` are 32 or 64 bits by platform | No equivalent | Record the target in the IR |
| `/` truncates toward zero, so `-7/2` is `-3` and `-7%2` is `-1` | `Nat.div` agrees for non-negative values | Accept unsigned. Refuse signed until `int.bend` has truncating division |
| Division by zero panics | `Nat.div(a, 0)` is `0` | Require a proven non-zero divisor |
| The compiler may fuse float operations | `F32` only, and its laws are axioms | Refuse floats |
| Strings are bytes. `len("é")` is 2 (probe) | `String` is code points | Refuse `len`, indexing and slicing. Allow `==`, `+` and `range` on valid UTF-8 |
| `range` over a bad byte yields U+FFFD (probe) | No bad bytes | Refuse invalid UTF-8 at the boundary, as TypeScript refuses lone surrogates |
| Slices share their backing array | `List` is a value | Allow reads. Allow `xs = append(xs, v)` only on a fresh local. Refuse writes to parameters |
| Nil slice and empty slice differ under `== nil` | One empty `List` | Refuse the comparison, or record that nil becomes empty |
| Reading a nil map works, writing panics. A missing key gives the zero value | `Map.get` returns `Maybe` | Lower `m[k]` to "get, or zero". Lower `v, ok := m[k]` to `Maybe` |
| Map iteration order is unspecified | An order must be chosen | Refuse, unless the body is a proven order-free fold |
| Every type has a zero value, and struct literals may omit fields | Constructors need every field | The frontend writes the zeros in |
| Pointers may be nil | `Maybe` | Allow `*T` only when read-only and not compared by identity |
| Closures capture variables by reference | Closures are used at most once | Refuse as values |
| `panic` and `recover` | No exceptions | Refuse. Later, turn `panic` into "prove this is unreachable" |

Probe for the slice row: with `s1` of length 2 and capacity 4, `s2 := append(s1, 1)` followed by `append(s1, 9)` leaves `s2` as `[0 0 9]`. A list translation would prove `[0 0 1]`, which is wrong. This is the most dangerous Go trap because the code looks pure.

**Sum types.** Proposals [#19412](https://github.com/golang/go/issues/19412) and [#57644](https://github.com/golang/go/issues/57644) are open, with no accepted design. The common pattern is an interface with an unexported method, implemented in one package. [go-check-sumtype](https://github.com/alecthomas/go-check-sumtype) checks switches over such types when they carry `//sumtype:decl`. Reuse that marker. Two leaks remain:

- The interface value may be nil. Reject nil at the boundary and refuse code that creates it, or model a nil case.
- An embedded interface can satisfy the method without being a listed case. How often this happens is unverified. Reject unlisted types at the boundary.

**Integer enums.** `type Status uint8` with `iota` constants is an integer, so `Status(200)` is legal. Two constants may share a value. Either reject unlisted values at the boundary, or give the Bend type an extra case holding the raw value. Arithmetic on the enum forces the second choice.

**Errors.** `(T, error)` should become `Result` only when exactly one side is meaningful on every path. Go does not guarantee that.

### How Go developers would tag a function

Use a directive comment. Go's own docs define the form `//toolname:directive arguments`, gofmt places it at the end of the doc comment, and rendered docs hide it ([doc comments](https://go.dev/doc/comment#directives)). `go/ast.ParseDirective` parses it from Go 1.26 ([docs](https://pkg.go.dev/go/ast#ParseDirective)).

```go
// Step applies one event.
//
//bend:prove
func Step(s Status, e Event) Status { ... }
```

Precedents are `//go:generate`, `//go:embed` and `//sumtype:decl`. Struct tags describe fields, so they could carry number kinds, such as `bend:"nat"`. Code you cannot edit needs a config file that names `package.Function`. Laws should be ordinary Go functions returning `bool`, in the same package, so they can use unexported names.

### What runs in production

| Option | What it proves about running code | Cost |
|---|---|---|
| Keep the Go original, prove the translation, run differential tests in `go test` | The least. The translator is trusted | Lowest. Works today |
| Generate Go from the host IR | Still trusts the printer | A second backend to maintain |
| Run Bend's JS module inside Go, for example with [goja](https://github.com/dop251/goja) | The most | A JS engine in the app. Goja's ES6 support is incomplete, and whether it runs Bend's output is unverified |
| A C adapter around Bend's C output | Close to the most | Hand-written memory and lifecycle code. One user reports doing this for Rust in [#813](https://github.com/bendlang/bend/issues/813) |
| Bend's native library target | The most | Planned, not scheduled |

Start with the first. The honest claim is "the Bend translation obeys these laws, and your Go agreed with it on N inputs".

## Python

**Frontend.** Use two sources together.

- Python's own [`ast`](https://docs.python.org/3/library/ast.html) module gives syntax, from the interpreter the project already uses.
- `pyright-typeserver` gives types. It answers inferred, declared and expected type queries over JSON-RPC, starting with `typeServer/getComputedType` ([docs](https://github.com/microsoft/pyright/blob/main/docs/type-server.md)). It installs from [npm](https://www.npmjs.com/package/pyright-typeserver), so the TypeScript core can start it directly.

Pyrefly's repository has [tests for the same protocol](https://github.com/pyrefly-org/pyrefly/tree/main/crates/pyrefly_lsp_test/tests/interaction/tsp), which suggests it is not tied to one checker. Nagini uses mypy instead ([changelog](https://github.com/viperproject/nagini/blob/master/CHANGELOG.md)). Mypy's documented API returns text output ([docs](https://mypy.readthedocs.io/en/stable/extending_mypy.html)), so reading its types means using internals. I found no documented type-query API for ty.

**Existing verifiers.**

- [Nagini](https://github.com/viperproject/nagini) verifies statically typed Python with an SMT solver. It handles `match`, dataclasses, `IntEnum` and comprehensions. By default it can prove almost nothing about floats. Contracts are calls such as `Requires(...)` inside the body.
- [PastaLean](https://arxiv.org/abs/2610.34205) translates Python to Lean from the AST and infers missing types. It produces one version for proving and one for running, and replaces floats with real numbers in the proving version.
- [VeriPy](https://arxiv.org/abs/2610.02814) reads contracts from Python comments and targets Dafny or Lean. It rejects lone surrogates at the boundary, the same rule as bend-bridge.
- [Strata-Python](https://github.com/strata-org/Strata-Python) rejects specifications it cannot express instead of approximating them.
- [CrossHair](https://github.com/pschanely/CrossHair) searches for counterexamples by running code on symbolic values. No counterexample is not a proof ([limitations](https://github.com/pschanely/CrossHair/blob/main/doc/source/limitations.rst)).

**What bites.**

- `int` is [unbounded](https://docs.python.org/3/library/stdtypes.html), while Bend's compiled `Nat` stops past 2^48-1. Overflow becomes a visible stop, never a wrong value.
- `//` floors and `%` takes the divisor's sign ([reference](https://docs.python.org/3/reference/expressions.html)). `-7 // 2` is `-4` and `-7 % 2` is `1` (probe). Go gives `-3` and `-1`. The IR therefore needs named division operators.
- `/` on integers returns a float. Refuse it.
- `bool` is a subtype of `int`, so `True + 1` is legal. Require exact types.
- Strings are sequences of code points, so `len` agrees with Bend once lone surrogates are refused.
- Dicts keep insertion order. [Sets are unordered](https://docs.python.org/3/library/stdtypes.html#set-types-set-frozenset). Refuse set iteration.
- Lists are shared by reference, and default arguments are created once. Refuse mutable defaults and writes to parameters.
- The runtime [does not enforce annotations](https://docs.python.org/3/library/typing.html), so the boundary must check every value. Monkey-patching can also replace a function after it was checked.

**Sum types.** A union of frozen dataclasses with `match` works well. `assert_never` makes the checker confirm that every case is handled ([docs](https://docs.python.org/3/library/typing.html#typing.assert_never)).

**Tagging.** Use a decorator such as `@bend.prove`. [icontract and deal](https://github.com/pschanely/CrossHair/blob/main/doc/source/kinds_of_contracts.rst) set the precedent. The decorator should return the function unchanged. A config file covers third-party code.

## Rust

**Frontend.** Use [Charon](https://github.com/AeneasVerif/charon). One `charon cargo` call writes a JSON-readable file with function bodies, types and traits, and with `loop` and `if` structure rebuilt ([manual](https://aeneasverif.github.io/charon/manual/usage.html)). It has two costs. It builds the crate with a pinned nightly compiler, and it is beta with breaking changes planned. It also drops the difference between `loop`, `while` and `for` ([limitations](https://aeneasverif.github.io/charon/manual/limitations.html)).

**Existing verifiers.** The existing TypeScript doc covers Aeneas and hax. Beyond those:

- [Verus](https://verus-lang.github.io/verus/guide/) proves full correctness with an SMT solver. Specifications live inside Rust.
- [Creusot](https://github.com/creusot-rs/creusot) proves absence of panics and overflow, plus user contracts, through Why3.
- [Kani](https://github.com/model-checking/kani) checks all inputs of a test harness bit by bit.

**What bites.**

- Overflow [panics in debug builds](https://doc.rust-lang.org/reference/expressions/operator-expr.html#overflow), and flags change that. Treat overflow as something to prove impossible, and map `wrapping_add` to `U32` addition.
- Integer division rounds toward zero (same page).
- `str` is [valid UTF-8](https://doc.rust-lang.org/std/primitive.str.html), and `len` counts bytes.
- Safe Rust controls aliasing. Refuse `unsafe`, `Cell` and `RefCell`.
- `enum` and `match` map directly to Bend types.

**Tagging.** Use an attribute, such as `#[bend::prove]`. Verus, Creusot, hax and Kani all use attributes or macros.

## Java and Kotlin

**Java frontend.** Use javac itself through the [Compiler Tree API](https://docs.oracle.com/en/java/javase/25/docs/api/jdk.compiler/module-summary.html). `JavacTask.analyze()` completes type analysis, and `getTypeMirror` returns a node's type ([docs](https://docs.oracle.com/en/java/javase/25/docs/api/jdk.compiler/com/sun/source/util/JavacTask.html)). [JavaParser](https://github.com/javaparser/javaparser) is easier to embed but resolves names with its own symbol solver, a second opinion that may disagree with javac. Bytecode loses source structure and helps only when source is missing.

**Kotlin frontend.** Write a K2 compiler plugin. The usual choice, KSP, [cannot examine expressions or statements](https://kotlinlang.org/docs/ksp-overview.html), so it never sees function bodies. JetBrains' SnaKt proves the plugin route works.

**Existing verifiers.**

- [KeY](https://github.com/KeYProject/key) proves Java against JML, a contract language written in comments. It found the TimSort bug in the JDK.
- [OpenJML](https://www.openjml.org/documentation/introduction.html) also uses JML, and is built as a modified OpenJDK compiler ([README](https://github.com/OpenJML/OpenJML)). JML treats overflow in code as an error by default, and reads specifications with unbounded integers ([tutorial](https://github.com/OpenJML/openjml.github.io/blob/HEAD/tutorial/ArithmeticModes.md)). That is a good default to copy.
- [JVerify](https://github.com/strata-org/jverify) writes contracts as ordinary Java calls. Today it supports only static methods on integers and booleans, with no records, strings or arrays ([list](https://github.com/strata-org/jverify/blob/main/docs/guide/src/supported_java_features.md)).
- [SnaKt](https://github.com/JetBrains/SnaKt) checks Kotlin through the same SMT backend as Gobra and Nagini. It is early, and large parts of Kotlin are unsupported.

**What bites.**

- `int` and `long` [wrap silently](https://docs.oracle.com/javase/specs/jls/se25/html/jls-4.html), and [division rounds toward zero](https://docs.oracle.com/javase/specs/jls/se25/html/jls-15.html). [Kotlin wraps too](https://kotlinlang.org/docs/numbers.html).
- `char` is a UTF-16 unit, so strings behave as in TypeScript.
- Any Java reference may be null. Kotlin tracks null in the type, except for values that come from Java.
- Java `==` compares object identity. Require `equals` on records.
- Collections are mutable and shared. Kotlin's read-only `List` can still be changed through another reference.

**Sum types.** Java has sealed interfaces, records and [exhaustive `switch`](https://docs.oracle.com/javase/specs/jls/se25/html/jls-14.html). Kotlin has [sealed classes](https://kotlinlang.org/docs/sealed-classes.html). Both map well.

**Tagging.** Use an annotation, `@Prove`. JML comments and SnaKt's `@AlwaysVerify` ([guide](https://github.com/JetBrains/SnaKt/blob/HEAD/SPECIFICATIONS.md)) are the precedents.

## C#

**Frontend.** Use Roslyn, the official compiler. It exposes a full [semantic model](https://learn.microsoft.com/en-us/dotnet/csharp/roslyn-sdk/work-with-semantics). Its [`IOperation`](https://learn.microsoft.com/en-us/dotnet/api/microsoft.codeanalysis.ioperation) tree gives typed operations without surface syntax, which is close to what the host IR wants. A [control flow graph](https://learn.microsoft.com/en-us/dotnet/api/microsoft.codeanalysis.flowanalysis.controlflowgraph) is available too. A `dotnet tool` can print the JSON. This frontend rivals Go's.

**Existing verifiers.** The field is thin.

- [Spec#](https://www.microsoft.com/en-us/research/project/spec/) is an older Microsoft Research project that added contracts to C#.
- [CsFv](https://www.nuget.org/packages/CsFv) describes itself as contract attributes checked with Roslyn and an SMT solver. I could not confirm its claims.

**What bites.**

- Arithmetic is [unchecked by default](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/statements/checked-and-unchecked), and a project setting can change that. The frontend must read the setting.
- Strings are [UTF-16](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/builtin-types/reference-types).
- Nullable reference types produce warnings, not guarantees.
- A default-initialised union can hold null ([union reference](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/builtin-types/union)), the same leak as a nil Go interface.

**Sum types.** `public union Pet(Cat, Dog, Bird)` has compiler-checked exhaustive switches. .NET 11 released on 2026-11-10 ([dates](https://endoflife.date/dotnet)), so few codebases will use it yet.

**Tagging.** Use an attribute, `[Prove]`.

## C

**Frontend.** Use Clang. `clang -Xclang -ast-dump=json -fsyntax-only` prints a typed tree with implicit conversions shown (probe). That covers reading code with no custom program. The file is large and I found no stability promise for the format, so pin the version or use LibTooling.

**Existing verifiers.**

- [Frama-C WP](https://frama-c.com/fc-plugins/wp.html) proves contracts written in ACSL comments, and its page lists its maturity as industrialized.
- [VST](https://vst.cs.princeton.edu/) proves C in Rocq on top of CompCert, a verified C compiler.
- [CN](https://github.com/rems-project/cn) checks memory ownership and correctness, and also turns specifications into run-time tests.

**What bites.** Signed overflow is undefined behaviour ([C11 draft, 3.4.3](https://port70.net/~nsz/c/c11/n1570.html#3.4.3)), so a compiler may assume it never happens. Integer promotion changes operand widths. Memory is raw pointers, strings are byte arrays, and unions have no tag. A pure subset would cover small arithmetic helpers and little else.

**Tagging.** Use a comment contract in the ACSL style, `/*@ ... */`.

## Swift, briefly

[SwiftSyntax](https://github.com/swiftlang/swift-syntax) gives syntax without types. The compiler's `-dump-ast` option [parses and type-checks](https://github.com/swiftlang/swift/blob/main/include/swift/Option/Options.td) before printing. Whether that output is stable enough to build on is unverified. Searches turned up static analysers but no Swift verifier.

The language itself fits well. Arithmetic [traps on overflow](https://github.com/swiftlang/swift-book/blob/main/TSPL.docc/LanguageGuide/AdvancedOperators.md), enums carry data, and `switch` [must be exhaustive](https://github.com/swiftlang/swift-book/blob/main/TSPL.docc/LanguageGuide/Enumerations.md). A Swift `Character` is a [grapheme cluster](https://github.com/swiftlang/swift-book/blob/main/TSPL.docc/LanguageGuide/StringsAndCharacters.md), so `count` differs from Bend's length. Tag with an attached macro.

## Ratings

Demand is the share of 14,099 respondents who used the language in the past year, from the [2026 Stack Overflow survey](https://survey.stackoverflow.co/2026/technology/data/languages). It measures use of the language, not interest in proofs.

| Language | Frontend quality | Semantic distance from Bend | Sum types | Aliasing risk | Demand |
|---|---|---|---|---|---|
| TypeScript | High | Medium: floats, UTF-16 | Good: tagged unions | High | 43.8% |
| Go | High | Medium: 64-bit wrap, zero values, nil | Poor: sealed interface by convention | High: slices | 16.5% |
| Python | Medium: two tools, optional types | Medium: closest integers, dynamic runtime | Good: dataclass unions | High | 58.0% |
| Rust | High: Charon, on a pinned nightly | Low | Excellent | Low | 18.0% |
| C# | High | Medium: wrap, UTF-16, null | Good, new in C# 15 | High | 27.1% |
| Java | High | Medium: wrap, UTF-16, null | Good: sealed and records | High | 27.6% |
| Kotlin | Medium: compiler plugin | Medium: wrap, UTF-16 | Good: sealed | Medium | 10.8% |
| C | Medium | High: undefined behaviour, pointers | None | Very high | 21.8% |
| Swift | Medium | Low to medium | Excellent | Medium | 5.9% |

## What this means for bend-bridge

### Order

1. **TypeScript**, through slice 1 and the loop slice. The IR is still too small to freeze.
2. **Go.** It has the best frontend, a clear tagging convention and little direct competition. It also forces the right IR changes early.
3. **Python.** It has the largest audience and the closest integers. Go will already have forced the process boundary, the named operators and the "original stays in production" wording.
4. **C#**, then **Java and Kotlin**. All have sum types and typed compilers, and few usable verifiers. They reuse the UTF-16 rules from TypeScript and the integer rules from Go.
5. **Rust.** It is the easiest to translate, but its users already have five serious tools. Move it earlier if you want a cheap test of whether the IR is language-neutral.
6. **Swift** on request. Skip **C**.

### Decide first: what runs in Go

"What runs is what was checked" holds for TypeScript because the app calls compiled Bend. It does not hold for Go when the original stays in place. Pick the option before building `bend-go`, because it decides whether the project needs a Go printer, a JS engine or only a test generator. I would ship "keep the original, prove the translation, compare in `go test`", give it its own status name, and switch when Bend ships its library target.

### Host IR changes Go would force

**Needed by any frontend outside the TypeScript process:**

1. Make the IR plain JSON. Replace `ReadonlyMap` in `make.fields` with an object or an ordered list.
2. Add an envelope with schema version, language, toolchain version, build target, types, functions, laws and refusals. Validate it on arrival.
3. Rename TypeScript-specific parts of `ir.ts`: `Field.ts`, `tsExpr`, and the `null | undefined | nullish` style on `maybe`. Move host spelling into data that only the target reads.
4. Make `where` a structured position with file, line and column, so each tool can format it.

**Needed for Go's meaning:**

5. **Integer types with width and sign.** Add something like `{ k: "int", bits: 8 | 16 | 32 | 64, signed: boolean }`, separate from the Bend kind it lowers to. `NumKind` names Bend types, so it cannot describe an `int64`.
6. **Operators that state their rule.** Use distinct names for wrapping add, checked add, truncating division and flooring division. A plain `/` means three different things in Go, Python and TypeScript.
7. **Unions with no tag field.** `Decl` requires a `tagKey`. A Go case is identified by its type. Make the discriminator either a field or a host type.
8. **Open enums.** Integer values, repeated values and an optional "any other value" case. Today `values` are strings and the set is closed.
9. **Zero values and nil.** The frontend fills omitted fields. The IR needs explicit nil handling for slices, maps, pointers and interfaces.
10. **Multiple results.** `(T, error)` and `(v, ok)` need tuple values and destructuring.
11. **Partial operations.** Division, indexing and type assertions can panic. Mark each one with the condition that makes it safe, so the core can demand a proof.

**Needed by Go, and by the planned TypeScript subset too:**

12. Local bindings and assignment, boolean conditions, operators, loops, and calls to a table of built-ins. The IR has none of these today. Design them once, with Go's cases in view.

Wide integers have a workaround. Bend's `Word(64n)` type-checks and compiles today (probe), but the JS output walks a linked list of 64 bits for each addition. It suits statements and proofs, not running code. In the Go model where the original stays in production, that slowness affects only the comparison tests.

### First Go slice

Port the same `step` function: a sealed interface for events, a small enum for status, `uint32` amounts, no slices and no loops. Ship these refusal tests with it: writing to a slice parameter, `append` to a parameter, iterating a map, `len` of a string, `int64` arithmetic, and a nil interface.

### Documents to update

`docs/DESIGN.md` says bendlang/bend#813 was "closed for team capacity". The final comment says a native library target is planned but not scheduled, and Bend's WONTFIX file lists it under "SOON (we will add it)".

## Open questions

- Does goja, or another JS engine for Go, run Bend's `.mjs` output correctly and fast enough?
- When will Bend's `U64` and library target ship? If soon, 64-bit support should wait for them.
- How often do real Go codebases use sealed interfaces, compared with a struct holding a `Kind` field and optional parts? The second shape needs its own translation. Sample a few repositories before fixing the subset.
- Can `pyright-typeserver` answer a query for every expression node fast enough on a large file? Untested.
- Which Clang and Swift AST formats are stable between versions? Unverified.
- What exactly does KeY accept in modern Java, such as records and sealed types? Not checked.
- Should a law be allowed to state "this never overflows" by itself, or should every translated function carry that obligation?

## Sources

**Bend**
- Issue on a native library target: https://github.com/bendlang/bend/issues/813
- WONTFIX and planned work: https://github.com/bendlang/bend/blob/main/WONTFIX.txt
- Base library: https://github.com/bendlang/bend/blob/main/bend2/base.bend

**Go**
- Specification: https://go.dev/ref/spec
- Doc comments and directives: https://go.dev/doc/comment
- Modules reference: https://go.dev/ref/mod
- go/packages: https://pkg.go.dev/golang.org/x/tools/go/packages
- go/ssa: https://pkg.go.dev/golang.org/x/tools/go/ssa
- Perennial and Goose: https://github.com/mit-pdos/perennial
- Gobra: https://github.com/viperproject/gobra
- go2lean: https://github.com/fooexec/go2lean
- go-check-sumtype: https://github.com/alecthomas/go-check-sumtype
- Sum type proposals: https://github.com/golang/go/issues/19412 and https://github.com/golang/go/issues/57644
- goja: https://github.com/dop251/goja

**Python**
- Language and library reference: https://docs.python.org/3/
- Pyright type server: https://github.com/microsoft/pyright/blob/main/docs/type-server.md
- Nagini: https://github.com/viperproject/nagini
- PastaLean: https://arxiv.org/abs/2610.34205
- VeriPy: https://arxiv.org/abs/2610.02814
- Strata-Python: https://github.com/strata-org/Strata-Python
- CrossHair: https://github.com/pschanely/CrossHair

**Rust**
- Reference: https://doc.rust-lang.org/reference/
- Charon: https://github.com/AeneasVerif/charon
- hax: https://github.com/pereq-dev/hax
- Verus: https://verus-lang.github.io/verus/guide/
- Creusot: https://github.com/creusot-rs/creusot
- Kani: https://github.com/model-checking/kani

**Java and Kotlin**
- Java Language Specification 25: https://docs.oracle.com/javase/specs/jls/se25/html/
- Compiler Tree API: https://docs.oracle.com/en/java/javase/25/docs/api/jdk.compiler/module-summary.html
- JavaParser: https://github.com/javaparser/javaparser
- KeY: https://github.com/KeYProject/key
- OpenJML: https://www.openjml.org
- JVerify: https://github.com/strata-org/jverify
- KSP overview: https://kotlinlang.org/docs/ksp-overview.html
- SnaKt: https://github.com/JetBrains/SnaKt

**C#**
- What's new in C# 15: https://learn.microsoft.com/en-us/dotnet/csharp/whats-new/csharp-15
- Roslyn semantic model: https://learn.microsoft.com/en-us/dotnet/csharp/roslyn-sdk/work-with-semantics
- CsFv: https://www.nuget.org/packages/CsFv

**C and Swift**
- C11 draft N1570: https://port70.net/~nsz/c/c11/n1570.html
- Clang AST introduction: https://clang.llvm.org/docs/IntroductionToTheClangAST.html
- Frama-C WP: https://frama-c.com/fc-plugins/wp.html
- VST: https://vst.cs.princeton.edu/
- CN: https://github.com/rems-project/cn
- Swift book source: https://github.com/swiftlang/swift-book
- SwiftSyntax: https://github.com/swiftlang/swift-syntax

**Demand**
- Stack Overflow Developer Survey 2026: https://survey.stackoverflow.co/2026/technology/data/languages
