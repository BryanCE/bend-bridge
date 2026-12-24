Research only: not a task, a decision or a direction. The plan is docs/PROVE-TS.md, and it wins.

# Many languages, one middle form, proven Bend

Checked 2026-12-24. This builds on four earlier files and does not repeat them:

- [language-neutral-bridge.md](language-neutral-bridge.md): who owns what in Viper, Boogie, Why3, Gillian and K.
- [WebResearch/04](../../WebResearch/04-shared-verification-irs.md): shared forms, and what low-level ones lose.
- [WebResearch/03](../../WebResearch/03-host-language-frontends.md): a front end for each language, and what bites in Go and Java.
- [WebResearch/02](../../WebResearch/02-rust-verifier-architectures.md) and [08](../../WebResearch/08-effects-state-and-hard-features.md): the Rust tools, and effects.

"Front end" means the part that reads one language. "Middle form" means the shared program form. Here that is the host IR in
`packages/core/src/host-ir.ts` and the types in `ir.ts`. Paths with no folder are in `packages/core/src/`.

How far to trust this. I read the source of the tools below at the commits listed at the end. I ran none of them. I did not run
the Go and Java examples either. Their answers come from the language specs. Line counts are `wc -l` on today's working tree, which
other people are editing.

## Short answers

1. The proving tools that serve several languages (Strata, Viper, Why3) keep each language's meaning outside the shared form, in a table or a
   library written for that language.
2. A JVM-like form is right about sharing and wrong about jumps. Bend needs structure. Charon starts from jumps and has to rebuild it.
3. The host IR's statements suit Go and Java well. Its types and numbers do not. They are TypeScript's.
4. About 2,600 lines of the TypeScript reader work out control flow, narrowing and mutation. Shared passes could own most of
   that. About 6,200 lines are syntax, types and library models, and a new language writes its own version of those.
5. In practice a front end is written in the language its compiler's API is for. So the handover is data between programs, and the
   core's own language is a separate choice.

## 1. How real tools do it today

### Tools that prove things

| Tool | Front end does | Middle form knows | Where the language's meaning lives |
| --- | --- | --- | --- |
| [Strata](https://github.com/strata-org/Strata) (AWS) | Reads the source with the language's own compiler and writes Laurel | Unbounded `int`, sized bit vectors, maps with typed keys, classes, `throw`/`try`, labelled blocks, `while`, `goto`. No nullable type built in | About 45 passes turn Laurel into the smaller Core. Overflow checks are options |
| [JVerify](https://github.com/strata-org/jverify) (Java on Strata) | Uses javac's own trees | Same as Strata | `int32` is `int` with a range, and leaving the range is an error ([source](https://github.com/strata-org/jverify/blob/main/verifier/src/main/java/org/strata/jverify/verifier/compiler/generator/laurel/JavaToLaurelCompiler.java)) |
| [Strata-Python](https://github.com/strata-org/Strata-Python) | Turns Python into plain blocks. Every local is a mutable cell | Blocks, typed values, an error exit on each step that can raise | A declared "environment" of Python types and steps such as `py.add` ([PythonToDyn](https://github.com/strata-org/Strata-Python/blob/main/docs/PythonToDyn.md)) |
| [Gobra](https://github.com/viperproject/gobra) (Go on Viper) | Its own Go parser and type checker, about 24,000 lines with the desugaring | Viper: mathematical integers, references, permissions | One encoder per Go type: slices 764 lines, interfaces 880, maps 449, strings 426. Overflow checking is [off by default](https://github.com/viperproject/gobra/blob/master/src/main/scala/viper/gobra/frontend/Config.scala) |
| [Nagini](https://github.com/marcoeilers/nagini) (Python on Viper) | Python's own `ast`, with types from mypy | Same as Gobra | Viper files that model `str`, floats, slices, sets and dicts |
| [Creusot](https://github.com/creusot-rs/creusot) (Rust on Why3) | Reads the Rust compiler's MIR | Coma, which has no Rust in it | A [prelude](https://github.com/creusot-rs/creusot/tree/master/prelude-generator) of integer, float and slice files, one version per width |
| [Charon](https://github.com/AeneasVerif/charon) and [Aeneas](https://github.com/AeneasVerif/aeneas) (Rust) | Charon reads MIR, rebuilds `if`, `match` and loops, and writes a file | Rust's own types and ownership. This form is shared by tools, not by languages | A Lean library. Each step can fail, with errors such as [`integerOverflow`](https://github.com/AeneasVerif/aeneas/blob/main/backends/lean/Aeneas/Std/Primitives.lean) |
| [hax](https://github.com/cryspen/hax) (Rust) | Exports the compiler's typed tree. Its Lean output now goes through Charon and Aeneas | A Rust-shaped tree. Each pass removes features | Libraries in each prover |
| [KeY](https://github.com/KeYProject/key) (Java) | Parses Java and keeps it whole inside the logic | Java itself | Rule files. An [option](https://github.com/KeYProject/key/blob/main/key.core/src/main/resources/de/uka/ilkd/key/proof/rules/optionsDeclarations.key) picks what `int` means |
| [Goose](https://github.com/mit-pdos/perennial) (Go) | A Go program over Go's own syntax trees and types | A small Go-like language inside Lean | That language's definition, plus a [list of known wrong cases](https://github.com/mit-pdos/perennial/blob/lean/docs/KNOWN_LIMITATIONS.md) |

Aeneas is the closest to this project. It also turns imperative code into pure functions, with no solver behind them. It reads
Charon's structured output. The word for Charon's jump form, ULLBC, does not occur in its OCaml source.

How each tool treats the hard parts:

- **Integers.** JVerify and Aeneas make overflow a failure. KeY offers three meanings, and its own file marks the default one
  unsound: whole numbers with no overflow. Gobra's default also ignores overflow. None of these tools makes wrapping the default.
- **Null.** Strata has no null. A front end writes `Nullable<T>` as an ordinary data type. Viper has one null reference.
- **Strings.** Each language brings its own model. I found no shared string type that suits two languages as it is.
- **Exceptions.** Laurel has `throw` and `try`, and a pass turns them into ordinary results. Dyn gives each raising step a second exit.
- **Aliasing and writes.** Viper uses permissions. Strata makes the heap a value and passes it along. Aeneas and Creusot rely on
  Rust's borrow checker. Go and Java have no such checker, so that shortcut is not available to them.

### Forms built for running or scanning code

- **[JVM](https://docs.oracle.com/javase/specs/jvms/se25/html/jvms-2.html).** It keeps classes, fields, arrays and exceptions.
  `boolean` becomes `int`. There is no arithmetic for `byte`, `short` or `char`. Generic types survive only in a `Signature`
  attribute, whose form the JVM [does not check](https://docs.oracle.com/javase/specs/jvms/se25/html/jvms-4.html). The JVM shares
  meaning because it *defines* the meaning. Another language on the JVM takes on Java's integers and strings, or brings its own in a library.
- **[WebAssembly](https://webassembly.github.io/spec/core/intro/overview.html).** It has four basic number types, and signedness
  belongs to the operation. Its control flow is structured on purpose. Go and C keep their data in bytes of memory there, so a law
  would talk about addresses.
- **[LLVM](https://llvm.org/docs/LangRef.html).** Integers have no sign. `add` fits signed and unsigned. Division by zero and
  `INT_MIN / -1` are undefined behaviour. Go and Java define both, so a front end must add tests first.
- **[MLIR](https://mlir.llvm.org/docs/Rationale/Rationale/).** It is a kit for making forms, not one form. Each language or level
  is a "dialect" with its own types and steps, and code moves down in stages. Laurel to Core does the same with a fixed set of levels.
- **[Infer's Textual](https://github.com/facebook/infer/blob/main/infer/src/textual/Textual.mli).** It carries Hack, Python, Rust,
  Swift and C. It looks for bugs, so it may be lenient where a prover may not. Its type `Lang.t` names seven languages, and the shared
  code tests it again and again. The shared passes even include
  [`fix_hackc_mistranslations`](https://github.com/facebook/infer/blob/main/infer/src/textual/TextualTransform.mli).

What this says for us. The shared form should never ask "which language is this?". Once it does, each language adds cases to
everyone's code. Infer shows the result. Dyn's environment and Creusot's prelude show the other way: the language is data that the shared code looks up.

## 2. Low-level against structured

### The case for low

- The compiler has already removed the sugar. [ByteBack](https://arxiv.org/abs/2409.20071) checks Java bytecode for this reason. It
  handles newer Java features that KeY and OpenJML do not directly support.
- Truth survives. [Barthe, Rezk and Saabas](https://doi.org/10.1007/11679219_9) show that a compiler that does not optimise keeps the
  proof obligations of the source. So the low form is not *less true*. It is harder to work with.

### The case against, for Bend

- **Meaning in the types goes.** ByteBack has to rebuild types and expressions that compiling erased. It also treats every
  bytecode integer as an unbounded one, so the low form did not give it Java's integers for free.
- **Precision goes.** [Logozzo and Fähndrich](https://doi.org/10.1007/978-3-540-78791-4_14) compare the two for .NET. Bytecode is simpler
  to analyse and loses precision, which the tool must win back. I read only the abstract and extracts of this paper.
- **Structure has to come back.** Charon rebuilds loops and branches from jumps. It says the result
  "[may look different from the original Rust code](https://github.com/AeneasVerif/charon/blob/main/docs/reconstructed-information/control-flow.md)",
  and by default it sometimes copies code to do it.
- **Our prover cares about shape.** A solver-based tool can take jumps. Strata Core does, and Laurel accepts `goto`. Bend has no solver and no
  tactics. A loop must become a function that calls itself on a smaller argument. `each` over a list gives that for free. A back edge in a graph does not.
- **People read the laws.** A law about `cart.total` cannot be stated over stack slots or memory addresses.

[WebResearch/04, section 2](../../WebResearch/04-shared-verification-irs.md) has more cases, such as SMACK and Iris-Wasm.

### What that leaves

Structured and *plain* are different questions. A form can keep `if` and `loop` as a tree and still be plain in all else: each local is a cell,
each step does one thing, each failure is written down. Strata-Python's newest path makes the front end plain in this way. "The translator does no SSA construction: promoting cells to
SSA values is a later ref-to-reg pass." That is textbook compiler work, done once for every language.

So the JVM comparison holds in one respect. There is one form, and its meaning is written down once. It fails in another. The JVM's
level is too low for laws, and its meaning is Java's.

## 3. The host IR against Go and Java

### TypeScript in disguise

| Where | What it says | Why it is TypeScript |
| --- | --- | --- |
| `ir.ts:45` | `Field.ts`, `Field.optional` | A field's host name is called `ts`. `optional` is `x?:`, a key that may be missing |
| `ir.ts:59,70,78,88,98` | `tsExpr` | TypeScript text for the type. The next field, `declaredIn`, names its module |
| `ir.ts:23` | `array.readonly` | `readonly T[]` |
| `ir.ts:25` | `maybe.style`: null, undefined, nullish | Go and Java have one nil or null |
| `ir.ts:27,117,120` | `map.style`, `MapStyle` "record" or "map", `MapHelper.styles` | Plain object against `Map` |
| `ir.ts:27` | A map has a value type and no key type | Object keys are strings. Go and Java maps have any key |
| `ir.ts:62` | `tagKey` on every union | A Go or Java value is told apart by its type, not by a field |
| `ir.ts:64,114` | `tag` is a string or boolean literal, `tagLiteral` | TypeScript literal types |
| `ir.ts:72` | Enum values are strings | Go's are numbers. Java's are objects |
| `ir.ts:93-108` | `either`, `PlainType` | Told apart by `typeof` |
| `ir.ts:21` | `date`, milliseconds since 1970 | JavaScript's `Date` |
| `host-ir.ts:43-44` | `wrap.is` | `typeof` again |
| `host-ir.ts:60` | `findIndex` gives -1 | JavaScript's array method |
| `host-ir.ts:82` | `slice` past the end stops at the end | JavaScript's rule. Go panics or grows into the capacity. Java throws |
| `host-ir.ts:84-86` | `lookup` and `entries` with string keys | As `ir.ts:27` |
| `host-ir.ts:116` | A literal is a JavaScript number | Cannot hold every `int64` |
| `ops.ts:36` | Each operation has a `js` version | The only running meaning is JavaScript's |
| `ops.ts:116,124-126,130-135` | `string.lt`, `trim`, `split`, `replace` | UTF-16 order, JavaScript's white space, JavaScript's edge cases |
| `run-host.ts:81,128-129` | Reads and builds values with `tagKey` and `typeof` | The interpreter runs on JavaScript values |
| `run-host.ts:94-96` | An answer past 2^53 - 1 stops the run | JavaScript's exact whole numbers |
| `ranges/intervals.ts:12` | `SAFE_MAX`, one limit for all numbers | Same. `int32` has its own limit |
| `ranges/checks.ts:14`, `ranges/reach.ts:36` | Longest string and longest array | V8's and JavaScript's |
| `ranges/spelling.ts`, all 145 lines | Prints JavaScript: `===`, `Math.floor`, `typeof`, `??` | A printer for one language, inside core |
| `mutate.ts:101,135` | Prints `null`, `undefined` and `{ tagKey: ... }` | Same |
| `outcomes.ts:16` | A throw is a union with a `tagKey` | Same. The error's class and message are dropped at `:26` |

`docs/PROVE-TS.md`, "To build", step 1 already covers `Field.ts`, `tsExpr`, `maybe.style`, `map.style`, `readonly` and `tagKey`. It does not name the
number limits, map keys, literals, `js` operations, `spelling.ts` or the string rules.

### Ten Go functions

```go
func Next(id uint32) uint32 { return id + 1 }                                                  // 1
func Name(u *User) string { if u == nil { return "guest" }; return u.Name }                    // 2
func SetFirst(xs []int) int { ys := xs[:2]; ys[0] = 9; return xs[0] }                          // 3
func Count(ws []string) map[string]int { m := map[string]int{}; for _, w := range ws { m[w]++ }; return m } // 4
func Right(p Point, dx int) Point { p.X += dx; return p }                                      // 5
func Withdraw(bal, amt int) (int, error) { if amt > bal { return bal, ErrFunds }; return bal - amt, nil } // 6
func Area(s Shape) int { switch s := s.(type) { case Circle: return 3 * s.R * s.R; case Square: return s.W * s.W }; panic("shape") } // 7
func Max[T cmp.Ordered](a, b T) T { if a > b { return a }; return b }                          // 8
func Avg(sum, n int) int { return sum / n }                                                    // 9
func Short(s string) bool { return len(s) <= 5 }                                               // 10
```

| | Fits today | TypeScript showing | Missing |
| --- | --- | --- | --- |
| 1 | Nothing. There is no add for `U32` (`ops.ts:17`) | | Wrapping and checked add. The largest `id` plus 1 is 0 in Go |
| 2 | `branch` on an optional | `maybe.style` needs one of three TypeScript spellings | Whether two pointers are the same. A panic when nobody tested for nil |
| 3 | **Wrong answer if read plainly.** `slice` is a copy, so it gives the old item. Go gives 9 | `slice` stops at the end | Writes to an item, shared arrays, capacity. Go allows `xs[:2]` on length 1 with capacity 2 |
| 4 | `let`, `each`, `entries` over `base`, `lookup`, and 0 as the `none` side | `map.style`, string keys | Keys such as `int` or a struct. A panic when writing to a nil map |
| 5 | Well. Copy to a local, then `make`. Go's copy rule is *easier* than TypeScript's objects | `Field.ts`, `tsExpr` | A field write. Each front end rebuilds the struct itself |
| 6 | A `tuple` of an int and an optional error. Core's `outcome` is wrong here, since Go returns both values | Enum values are strings | `error` as an open type, and `errors.Is` through wrapping |
| 7 | `branch` on a union | `tagKey` is required, and Go has no such field | A union told apart by type. A nil interface. Any package can add a new `Shape` |
| 8 | One copy per type used | `string.lt` compares UTF-16 units. Go compares bytes | Type parameters. NaN for floats |
| 9 | `int.div_trunc` rounds as Go does | | Zero panics. The smallest `int` over -1 gives itself back in Go, and +2^63 in `ops.ts` |
| 10 | Nothing. `string.length` counts UTF-16 units. For "é" Go says 2 and `ops.ts` says 1 | `ops.ts:131-132` | Strings as bytes, `range` over characters, bytes that are not valid UTF-8 |

Rules from the [Go spec](https://go.dev/ref/spec). A compiler "may not assume that x < x + 1 is always true". Slices share storage.
A nil map reads as empty and panics on write. Map order "is not specified", and `listing` (`host-ir.ts:91`) already says the same, so it suits Go as it is.

### Ten Java functions

```java
static int area(int w, int h) { return w * h; }                                                // 1
static int middle(int lo, int hi) { return (lo + hi) / 2; }                                    // 2
static String name(User u) { return u == null ? "guest" : u.name(); }                          // 3
static int first(int[] a) { int[] b = a; b[0] = 9; return a[0]; }                              // 4
static Map<String,Integer> count(List<String> ws) { var m = new HashMap<String,Integer>(); for (var w : ws) m.merge(w, 1, Integer::sum); return m; } // 5
record Point(int x, int y) { Point right(int dx) { return new Point(x + dx, y); } }            // 6
static int withdraw(int bal, int amt) { if (amt > bal) throw new IllegalArgumentException("funds"); return bal - amt; } // 7
static int size(Shape s) { return switch (s) { case Circle c -> c.r(); case Square q -> q.w(); }; } // 8
static <T> T firstOr(List<T> xs, T other) { return xs.isEmpty() ? other : xs.get(0); }         // 9
static char initial(String s) { return s.charAt(0); }                                          // 10
```

| | Fits today | TypeScript showing | Missing |
| --- | --- | --- | --- |
| 1 | `int.mul`, while the product is small | The limit is 2^53, not 2^31 | Wrapping multiply. The exact product reaches 2^62, past what `Int` holds (2^48 - 1, `ir.ts:39-40`) |
| 2 | `int.add` and `int.div_trunc` | Literals and limits are JavaScript's | The famous bug. Past 2^31 `lo + hi` wraps below 0. The IR gives the true middle, so a false law can be proven, and only the comparison could catch it |
| 3 | `when` or `pick` | `maybe.style` | Which references may be null. Java's types do not say |
| 4 | **Wrong answer if read plainly.** Java gives 9 | | Writes to an item, and two names for one array |
| 5 | As Go 4 | `map.style`, string keys | Other keys, which need `equals` and `hashCode`. A null stored as a value |
| 6 | `make`. The object is a first parameter | `Field.ts`, `tsExpr` | Constructors that check or change their input. `==` against `equals`. `ops.ts` has no equality for records |
| 7 | An `outcome` that is `threw` | `outcomes.ts:16` | The class and the message, so two `catch` clauses cannot be told apart |
| 8 | `branch` or `cases`. A `sealed` type is a closed set, as a union is | `tagKey` | A union told apart by class. A null `s` throws |
| 9 | `at` with a `none` side, one copy per type used | | Type parameters, wildcards |
| 10 | Nothing. `string.length` and `string.lt` are right for Java, which also counts and orders by UTF-16 unit | | A `char`, and reading one unit. Half a character is a legal Java `char` |

Rules from the [Java spec, chapter 15](https://docs.oracle.com/javase/specs/jls/se25/html/jls-15.html): an integer sum that overflows keeps "the low-order bits",
"integer division rounds toward 0", and the smallest `int` over -1 overflows with no exception.

### What the twenty show

- **Statements mostly fit.** `if`, `branch`, `each`, early `return` and an outcome for failure cover the control flow in all twenty.
  General `for` and `while` loops are missing (`host-ir.ts:126-128`).
- **Integers block the most.** Eleven of the twenty do arithmetic on numbers whose limits differ from JavaScript's. A front end could spell a 32-bit wrap with `int.div_floor`, but
  every proof would then carry that formula. The value is also awkward on the other side. Bend has no 64-bit integer. `Word(64n)` type-checks and is slow to run
  ([WebResearch/03, line 311](../../WebResearch/03-host-language-frontends.md)).
- **Sharing is the dangerous gap.** Go 3 and Java 4 translate without complaint into something false. A front end stays honest only if it refuses each write to a list it cannot show to be unshared.
- **Java 2 is the case for limits that belong to the type.** Every step is exact in the IR and wrong in Java.

## 4. What each new language would write again

`packages/ts/src/generator` is 12,794 lines today. The reader is 9,487 of them: `read/`, `read-types.ts`, `read-functions.ts` and `type-parameters.ts`.

| Job | Lines | Files | Again for each language? |
| --- | --- | --- | --- |
| Control flow, narrowing, mutation | 2,613 | `statements` 474, `loops` 264, `assignments` 481, `fresh` 213, `uses` 100, `narrowing` 184, `tested` 212, `optional` 339, `present` 84, `emptiness` 169, `affixes` 93 | Yes today. Mostly shareable |
| Scope and patterns | 643 | `context` 396, `bindings` 69, `patterns` 178 | Yes today. Naming and renaming are shareable |
| Library models | 1,779 | `arrays` 604, `strings` 244, `maps` 158, `sets` 177, `sorting` 101, `series` 98, `numbers` 116, `callbacks` 197, `receivers` 38, `items` 46 | Yes. Go's `slices` and Java's `List` differ |
| Syntax and what operators mean | 2,269 | `syntax` 341, `operators` 546, `literals` 249, `constants` 212, `fields` 106, `values` 258, `entries` 63, `tuples` 51, `tables` 46, `plains` 47, `owned` 56, `membership` 56, `calls` 238 | Yes |
| Types, choosing functions, laws | 2,183 | `read-types` 903, `type-parameters` 141, `read-functions` 149, `select` 278, `instances` 81, `laws` 154, `law-calls` 304, `left-out` 79, `ahead` 43, `ranges` 51 | Mostly. Following calls and one copy per type are shareable |

The other 3,307 lines of the generator split in two.

- About 1,600 have no TypeScript in their job: `prove`, `compile`, `bend-side`, `lock`, `step-record`, `file-hashes`, `weak-laws`, `report`, `run-build`, `plan`, `build`,
  `files-under`, `build-error` and `trace`. They run the build. A Go tool would need all of it, and today it sits in the TypeScript package.
- About 1,700 are TypeScript's own, such as `emit`, `whole-inputs`, `checks`, `project` and `tracing`.

Each language also needs a runner that calls the original function on many inputs, and codecs. TypeScript's are 1,738 lines in `packages/ts/src/runtime`.

### What a plainer handover would move

Suppose a front end hands over cells, assignments, tests and loops, with each step that can fail marked:

```text
cell sum: i64 = 0
loop item in prices
  t1 = i64.add.wrap(sum, item)
  sum = t1
test absent(u) -> [return "guest"] [t2 = field u.name; return t2]
```

Shared code could then do these jobs, all of them standard compiler passes:

| Reader's job today | The standard pass |
| --- | --- |
| `assignments`, part of `context` | Turn each cell into named values (SSA), with join points for the code after a branch |
| `narrowing`, `tested`, `optional`, `present`, `emptiness` | Known facts at each point, carried forward along the paths |
| `uses`, `fresh` | Which values are read later, and whether a value has escaped |
| `statements`, `loops` | Early exits, `break`, and joining the sides of a branch |

Reasons to think this is real, from the code:

- `tested.ts` walks up the parents of a syntax node to learn what already holds there. `fresh.ts` compares positions in the source text to decide what comes first. Each new shape of code needs a new case. A pass over plain steps does not see shapes.
- `narrowing.ts` reads some code, drops the result and reads it again once it knows more.
- **Narrowing already has two owners.** Core has `opened` (`host-ir.ts`) and `cases-left.ts`. The reader has its own five files.

Limits to the claim:

- Go and Java would need less narrowing than TypeScript. A Go type switch and a Java pattern bind a *new* name with the new type. Only nil and null tests act like TypeScript's.
- They would need *more* of the sharing check, since slices and arrays alias by default.
- Something in the front end still has to say what a test means. `u == null` becomes "absent(u)" by a rule each language owns.
- The TypeScript reader leans on the compiler's own narrowed types. A shared pass would work these out again, and the two could disagree. That disagreement can be checked, and should fail the build.
- The error messages have to survive. Each plain step needs its place in the source, not only a line of text. `Where` is a string today (`host-ir.ts:27`).

## 5. Getting syntax and types, and handing them over

### Where they come from

| Language | API | The front end is therefore written in |
| --- | --- | --- |
| TypeScript 7 | `typescript/async` and `typescript/sync`. The compiler is a native program. The package in `node_modules` talks to it in JSON-RPC and MessagePack | JavaScript or TypeScript. Another language could speak the protocol. I found no promise that it stays the same |
| Go | [`go/ast`](https://pkg.go.dev/go/ast) for syntax, [`go/types`](https://pkg.go.dev/go/types) for types, `go/packages` to load a project | Go |
| Java | javac's [Compiler Tree API](https://docs.oracle.com/en/java/javase/25/docs/api/jdk.compiler/module-summary.html), whose packages the JDK exports. Eclipse JDT is the other choice. One user found types across files "very hard in a standalone mode" ([list post](https://www.eclipse.org/lists/jdt-core-dev/msg02369.html)) | Java |
| Python | `ast`, with types from mypy | Python |

Gobra is the warning about doing without. It wrote its own Go parser and type checker, and carries about 24,000 lines for it. Goose uses Go's own packages.

### How others hand it over

| Tool | How | What went wrong |
| --- | --- | --- |
| Charon | A file, JSON or the binary format postcard. The reader demands the [exact same version](https://github.com/AeneasVerif/charon/blob/main/charon/src/export.rs) | Every breaking change is a [patch release](https://github.com/AeneasVerif/charon/blob/main/docs/versioning.md), and it is at 0.1.259. Aeneas pins one commit |
| Strata | Amazon Ion, a typed binary form. The [Go](https://github.com/strata-org/Strata/blob/main/docs/GoIonCodeGen.md) and Java types and writers are *generated* from the Lean definition | An optional inside an optional does not survive the trip. The guide says so |
| Infer | Both. Python in the same process. Hack from a separate compiler, as text | The two sides drifted, hence `fix_hackc_mistranslations` in shared code. A strict and a lenient check of the text both exist |
| JVerify | Ion to a Strata process | It changed middle forms. [Pull request 387](https://github.com/strata-org/jverify/pull/387) deletes the Dafny path (April 2026). Its guide now says "Static methods only. Instance methods are silently skipped" |
| Strata-Python | Everything in Lean | Three paths from Python exist side by side. The guide calls the direct one deprecated |

Three things stand out. Strata avoids drift by generating the types on both sides from one definition. Charon avoids silent mismatch by refusing any other version. JVerify shows the price of changing the middle form after a front end depends on it, which was lost features.

Today `host-json.ts` writes the functions as JSON and reads them back. It has no version, no types and no laws in the message, and it checks only `id`, `params` and `body`.

### Does the core's own language matter?

Less than the handover does. Once a front end sends data, the core can be in any language. The cores surveyed are in Lean (Strata), Scala (Viper), OCaml (Why3, Infer, Aeneas), OCaml moving to Rust (hax) and Java (KeY). None is in C.
Those languages have pattern matching over trees, or something near it, and that is most of the work here.

One fact bears on any move. Bend itself arrives as JavaScript, in `packages/core/vendor/bend/bend.mjs`. A core in C, Rust or Go would run it as a separate process.
Speed is not evidence either way here. I measured nothing.

## 6. Three shapes for the whole system

Sizes for Go are my estimates from the TypeScript counts above. Nobody has built it.

### Shape A: today's shape, with neutral names

- Front end for each language: syntax, types, operators, library models, and its own control flow, narrowing and mutation. It writes the host IR.
- Core: host IR to Bend, the proof search, the interpreter.
- Runner for each language: calls the original.

- **Who owns a language's meaning.** Its front end, in code. Core's operation table holds the results.
- **What is trusted.** The whole front end, core's translation, the codecs, Bend. The three-way comparison samples the first two.
- **To add Go.** Neutral names, sized integers, typed map keys and unions told apart by type go into core. Then a reader in Go of about 6,000 to 9,000 lines, which repeats most of the 2,613 above. Then a runner and codecs.
- **Weak point.** Each language finds the same narrowing and aliasing bugs again.

### Shape B: a plain source form, shared passes, then the host IR

- Front end for each language: syntax and types only. It writes cells, steps, tests and loops, with places in the source.
- Language table: that language's types and steps, such as `go.i64.add`, each with its limits, how it fails and the Bend def that computes it. This is data plus Bend, not cases in core.
- Shared passes: naming, joins, known facts, sharing, failure exits. They write today's host IR.
- Core: host IR to Bend, as now.
- Runner for each language.

- **Who owns a language's meaning.** Its table, in one place that a person can read. The Bend defs in it can have proven facts.
- **What is trusted.** A smaller front end, the table, the shared passes, core's translation, the codecs, Bend. The passes are more shared code to trust, and every language's comparison tests them.
- **To add Go.** Build the plain form and the passes once, and move the TypeScript reader onto them. Then a Go reader of roughly 3,000 to 5,000 lines, a table for sized integers, slices, maps and byte strings, a runner and codecs.
- **Weak point.** The first cost is the largest, and it reworks code that works. Until TypeScript has moved, narrowing has three owners.
- **Who does this.** Strata-Python's Dyn path and Creusot's prelude are the closest.

### Shape C: a low form in the style of the JVM

- Front end for each language: the language's own compiler, and a reader of its low output, such as Java class files or Go's SSA package.
- Shared: one jump-based form, a pass that rebuilds structure, then Bend.
- Language runtime model: strings, slices, maps and objects over that form.

- **Who owns a language's meaning.** The compiler and the runtime model.
- **What is trusted.** The compiler's output, the rebuilding pass, the runtime model, core, Bend.
- **To add Go.** The smallest reader. Then the largest shared part: rebuilding loops, recovering types, and tying each law back to names in the source.
- **Weak point.** The laws and the proofs. Section 2 has the evidence. ByteBack and SMACK do this with a solver behind them. I found no tool that does it for a prover with neither a solver nor tactics.

### Side by side

| | A | B | C |
| --- | --- | --- | --- |
| Work before the first Go function | Least | Most | A lot |
| Work for each language after that | Most | Less | Least to read, most to state laws |
| Meaning can be read in one place | No | Yes | Partly |
| Proofs keep the source's shape | Yes | Yes | Only as far as the rebuild gets it back |

A and B are not rivals from the start. Both need the same change to the type IR: sized integers, typed keys, unions with no `tagKey`, failures that keep their error, and a version on the message.

## Not settled

- How large proofs about wrapping 64-bit integers get in Bend. This decides whether Go's `int` means "wraps" or "must not overflow". Nobody has tried it.
- Whether a shared narrowing pass can match every case the TypeScript reader handles today. The 29 examples would show it.
- Whether core accepts an optional inside an optional, which a Java map with null values needs.
- ByteBack and the Logozzo paper: I read ByteBack's page in part and the other's abstract and extracts.

## Commits read

Strata c889a28, Strata-Python 32f57112, JVerify 6e0357e, Gobra baa53cc, Nagini 55d7213, Creusot 1037e9c, Charon ac765a1, Aeneas e70d34e, hax 9eb0656, KeY 6860e00, Perennial cef3bd0, Infer 7ee03f1.
All are from December 2026 except JVerify, from July. For Why3, LLVM, MLIR, the JVM and WebAssembly I read the documents linked above, or relied on the earlier research.
