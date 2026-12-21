# Bend 2 as the proof target

What Bend 2 can state, prove and accept as generated code, and where it will constrain a multi-language bridge.

Checked 2026-12-21 against Bend 2.0.41, the installed binary, whose `base.bend` and `bendtt.lean` match tag `v2.0.41`. Survey material, not a plan. Every block marked "ran" is real output from that binary on this machine, with long paths and repeated source excerpts trimmed. The experiment files are in `/tmp/claude-1000/s/334045785918/scratchpad/bend-target` and will not survive a cleanup, so the snippets here are complete enough to rerun.

## Summary

1. **Bend is expressive enough.** Laws can use "for all", preconditions, "there exists", "or", inequalities, invariants over event sequences, and abstract functions with assumed properties. I proved one of each, and each passed `--verdict`.
2. **Bend has no proof automation.** It computes both sides and compares them. It does not know that `a + b == b + a`, that `0 <= n`, or that `x < 5` implies `x < 6`. Someone, usually an AI, writes each of those proofs. This is the largest cost of choosing Bend.
3. **`--verdict` is strong but narrow.** Its kernel has a real Lean proof, which I rebuilt: no `sorry`, only Lean's three standard axioms. The proof does not cover the step that turns Bend into the kernel's language, the compiled JavaScript, our translator, or whether the law says what was meant.
4. **A false-looking law can pass.** If a law file writes `case Paid:` instead of `case T.Paid{}:` on an imported type, `Paid` silently becomes a catch-all variable. bend-bridge always puts types in a separate file, so every hand-written Bend law is exposed.
5. **The CLI reports one failure per run, as text.** Bend's own source, imported as a library, gives every failure with positions and goals. A 30-line script did it in about 90 ms.
6. **Base has almost no lemmas.** It has eight useful ones and lacks `Nat.add_comm`. The main community library, bend-mathlib, does not check on 2.0.41, because 2.0.41 rewrote the body of `Nat.div`.
7. **Bend moves fast.** There were 34 releases in 12 weeks. A change to a Base function's body, not only its signature, can break proofs.
8. **Generated code size is fine, recursion depth in JS is not.** 4,000 functions with 4,000 laws check in about 2 s. A compiled function that is not tail-recursive overflowed the JS stack somewhere between 10,000 and 100,000 list items.
9. **I found no tool that translates a host language into Bend.** Several go the other way or test laws, and are worth reusing.
10. **Four problems in the current bend-bridge code** came out of this and are listed under "What this means for bend-bridge".

## 1. The language, one term at a time

Sources are the installed guide (`~/.bend/guide/GUIDE.md`), the header of [bend.ts](https://github.com/bendlang/bend/blob/v2.0.41/bend2/bend.ts), and the BendTT paper ([source](https://github.com/bendlang/bend/blob/main/bend2/docs/BendTT/main.typ)). The paper discloses that Claude wrote it from the author's code and that the author reviewed it.

| Term | Meaning | Effect on generated code |
|---|---|---|
| `def` | A function. Its parameter and result types are written out; almost nothing is inferred. | The lowering must know every type. |
| `law` | A named claim. It is a type, and the `def` of the same name is its proof. | One host law becomes one `law` plus one `def`. |
| Proposition as type | Bend has no separate logic. A true claim is a type with a value in it; a false one is a type with none (`Empty`). | Any type can be a claim. |
| `{a == b : T}` | Equality of two values of type `T`. `{==}` proves it when both sides compute to the same term. | The main form of generated law. |
| `%e : P` | Rewriting. `e` proves `x == y`; `P` is the goal with `_` where `y` stands; the new goal has `x` there. | The proof author writes `P` in full, so proofs contain copies of the goal and break when the generated code changes shape. |
| `match` | Case analysis. It takes a parameter or a pattern-bound name, never a computed value or a local. | Branching on a computed value needs a helper `def`. |
| Affine variable | The default. The running code may use it at most once per path. | The printer must count uses. |
| `+x` | Reusable. Its type must be `Data`, meaning it holds no functions. | Fine for plain records and unions. Impossible for callbacks. |
| `-x` | Erased. Only types and proofs may mention it. | Used for type parameters. |
| `Type`, `Data`, `Kind(q)` | The kind of a type says whether its values may be copied. `Type` is `Kind(&1)`, `Data` is `Kind(&2)`. | Generated types should all be `is Data`. |
| `&1`, `&2` | Quantities passed as arguments. `List<&2, Nat>` is a copyable list; `List<Nat>` means `List<&1, Nat>`. | Write `&2` everywhere for host data. |
| `~f` template | An argument substituted at compile time. It must be closed, so it cannot mention a local variable. | How `List.map` takes its function. A callback that captures a local cannot use it. |
| `@unsafe` | Skips the termination check. | Anything that depends on it fails the proof check. |

Two rules shape the generated files most.

**Termination.** A recursive call must pass a smaller piece of an input, found by matching. Arguments are read left to right: each must be unchanged until one shrinks, and those after it are free. Mutual recursion is not allowed. The team calls the argument order [a design choice](https://github.com/bendlang/bend/blob/main/WONTFIX.txt) and does not plan to change it.

```python
def go(acc: Nat, n: Nat) -> Nat:      # rejected: acc changes before n shrinks
  match n:
    case 0n: acc
    case 1n+p: go(1n+acc, p)
```
```text
- expected : a call smaller than go(acc, 1n+p) (arguments are read left to right: each passed unchanged until one shrinks)
- observed : go(1n+acc, p)
```

`halve(Nat.div(p, 2n))` is rejected too, although it clearly gets smaller. It passes once a counter ("fuel") is added as the first parameter and counted down.

**File order.** A `def` can only be used after its body. This applies to proofs as well as programs, and the message is `a def whose body is implemented before the def is used`.

Two smaller facts matter for lowering:
- Using a variable once in each arm of a `match` is allowed, also by `--verdict`. The project's rule of counting uses per path is right.
- A law whose proof returns data unfolds like a normal `def` once it is filled. Bend offers no way to hide a function's body from proofs, so every proof can depend on how the generated code is written, not just on what it computes.

## 2. What the two checkers guarantee

`--check-only` runs `bend.ts`, a TypeScript checker of about 4,000 lines. It is the one that gives useful errors. `--verdict` runs that first, then translates the result to a smaller language called BendTT and checks it again with a kernel written in Lean ([safe.ts](https://github.com/bendlang/bend/blob/v2.0.41/bend2/safe.ts), [bendtt.lean](https://github.com/bendlang/bend/blob/v2.0.41/bend2/bendtt.lean)). A kernel is the small program whose correctness everything else rests on.

The Lean file proves that:
- no accepted definition has type `Empty`, so a false claim cannot be proven (`consistent`);
- running code always finishes (`halts`);
- a proven equality really holds for every concrete input, meaning both sides compute to a common value (`adequate`).

I rebuilt the installed file with Lean 4.34.0 (24 s) and asked for its assumptions:

```text
'consistent' depends on axioms: [propext, Classical.choice, Quot.sound]
'adequate' depends on axioms: [propext, Classical.choice, Quot.sound]
'halts' depends on axioms: [propext, Classical.choice, Quot.sound]
```

Those are Lean's standard axioms. The file contains no `sorry` (Lean's marker for a skipped proof).

What stays trusted, even after `--verdict` passes:

| Part | Status |
|---|---|
| Host code to Bend (ours) | Unproven. Tested by comparison only. |
| Bend to BendTT (`safe.ts`) | The paper says this translation "has no proof". |
| BendTT's parser | The paper says it is not verified. |
| Bend to JavaScript (`comp.ts`) | No proof found. It is AI-maintained and tested. |
| The number model | Proofs treat `Nat` as unbounded. Compiled code stops past 2^48−1 ([WONTFIX, #779](https://github.com/bendlang/bend/blob/main/WONTFIX.txt)). |
| The law's meaning | Never checked. A law can be true and useless. |

The last two are easy to show. This law is proven, and the compiled function still stops:

```text
$ bend 53_cap.bend --verdict        ALL PROOFS CHECK
dbl(5)      -> 10
dbl(2**47)  -> stops: bend: a Nat past the largest immediate 2^48-1
```

A law with an impossible precondition also passes both checkers. `for h: {1n == 2n : Nat}` followed by `{x == 0n : Nat}` prints `ALL PROOFS CHECK`. Bend's own HTTP server demo has laws that still hold when the server returns status 500 ([#2125](https://github.com/bendlang/bend/issues/2125)).

**Why run both.** `bend.ts` had several accepted proofs of `Empty` in its first releases, all fixed ([changelog](https://github.com/bendlang/bend/blob/main/CHANGELOG.md): #852, #902, #905, #941). The kernel check arrived in 2.0.30. An independent project, [bend2lean](https://github.com/alstrup/bend2lean), re-checks Bend proofs in Lean itself and reports 86 of 86 accepted test proofs confirmed ([#2215](https://github.com/bendlang/bend/issues/2215)). That is the author's own count.

**`--verdict` rejects some valid proofs.** It then prints "Sorry - this is a mismatch" and says the proofs "may or may not be correct". Cases that affect us:

| Case | Evidence |
|---|---|
| A template callback that captures a law's variable, such as `List.all(~&2, ~Nat, ~(y => Nat.is_le(lo, y)), xs)` | Ran: passes the check, fails the verdict. [#1483](https://github.com/bendlang/bend/issues/1483) |
| A generic law with a `~` hypothesis that is never used on a concrete case | Ran: `no model for twice_id~h`. A similar law passed once the file also applied it to a real function. |
| Large literals: `Nat.is_le(3000000n, 3000001n)` | Ran: check takes 3.5 s, verdict runs `out of fuel` after 9.8 s. [#1322](https://github.com/bendlang/bend/issues/1322) |
| Some proofs about constructors that hold functions | [#1623](https://github.com/bendlang/bend/issues/1623), [#2417](https://github.com/bendlang/bend/issues/2417). Not rerun. |

`--verdict` also needs Lean 4.34.0 the first time, or `$BENDTT` pointing at a prebuilt kernel. That is an extra install for every user and CI machine.

## 3. What laws can say

| Kind of law | How it is written | Verdict | Comfort |
|---|---|---|---|
| For all inputs | `for x: T` | passes | Easy |
| Precondition | `for h: {Nat.is_le(b, a) == True{} : Bool}` | passes | Easy to state. The proof must handle the impossible cases by hand. |
| There exists | `exs m: Nat`, proven by returning `(m, proof)` | passes | Fine |
| Value packed with its proof | `for s: Nat where P(s)` | passes | Awkward: `s` is then a pair and must be opened |
| A or B, A and B | `A \| B`, `A & B` | `\|` passes | Fine |
| Inequality | A `Bool` function equal to `True{}` | passes | States well. Every arithmetic step needs a lemma. |
| Invariant over a sequence | See below | passes | The best fit for application code |
| Law about any function `f` | `for f: A -> B` or `for ~f: A -> B` | passes | Awkward, see below |
| Two functions are equal | `{f == g : A -> B}` | fails | Not provable in general. State `f(x) == g(x)` for all `x`. |
| `F32` results | n/a | fails | `F32.add(1.0, 2.0) == 3.0` does not check. The operations are axioms until Bend gives them definitions ([WONTFIX, #1017](https://github.com/bendlang/bend/blob/main/WONTFIX.txt)). |
| IO, time, concurrency | n/a | n/a | No model of effects in Base. Requested in [#1784](https://github.com/bendlang/bend/issues/1784). |

### Laws about a whole module

Bend has no "for every function in this module". It has two usable substitutes.

**One operation type and one dispatcher.** Generate a type with a case per public function and a `run` that calls them. A law about `run` is then a law about the module, and a law about a list of operations covers every possible sequence of calls. This passes with `--verdict`:

```python
type Op is Data:
  Deposit{n: Nat}
  Withdraw{n: Nat}
  Reset{}

def run(op: Op, s: State) -> State:
  match op s:
    case Deposit{n} St{b, +l}: St{Nat.min(Nat.add(b, n), l), l}
    case Withdraw{n} St{b, l}: St{Nat.sub(b, n), l}
    case Reset{} St{b, l}: St{0n, l}

law step_ok:                      # one operation keeps the invariant
  for op: Op
  for +s: State
  for h: {inv(s) == True{} : Bool}
  {inv(run(op, s)) == True{} : Bool}

law all_ok:                       # so any sequence does
  for ops: List<&2, Op>
  for +s: State
  for h: {inv(s) == True{} : Bool}
  {inv(replay(ops, s)) == True{} : Bool}
def all_ok(ops, s, h):
  match ops:
    case Nil{}: h
    case +op <> rest: all_ok(rest, run(op, s), step_ok(op, s, h))
```

The proof of `all_ok` has the same shape for every module, so a tool could generate it. The developer proves only `step_ok`. That proof needed four small lemmas, including `0 <= l`.

**An abstract interface.** A law can take the operations and their assumed properties as parameters. With `~` parameters it passed the verdict, and applying it to a real implementation passed too:

```python
law two_incs:
  for ~S: Data
  for ~size: S -> Nat
  for ~inc: S -> S
  for ~h: @s: S -> {size(inc(s)) == 1n+size(s) : Nat}
  for +s: S
  {size(inc(inc(s))) == 2n+size(s) : Nat}

def nat_two(s):
  two_incs(~Nat, ~nat_id, ~nat_inc, ~nat_ok, s)
```

Without `~`, the hypothesis `h` is a function, so the proof may use it once. My first version had to pass the same hypothesis twice under two names. Prefer `~` for functions and hypotheses about them, and give each generic law at least one concrete use.

### The silent catch-all

This is the finding I would act on first. `paint` always returns `Red`, and the law says it always returns green.

```python
# code.bend declares: type Color is Data: Red{} Green{}
import ./code.bend as C
def is_green(c: C.Color) -> Bool:
  match c:
    case Green: True{}        # meant C.Green{}; this is a new variable that matches anything
    case Red: False{}
law paint_gives_green:
  for c: C.Color
  {is_green(C.paint(c)) == True{} : Bool}
```
```text
$ bend PROOF.bend --verdict
ALL PROOFS CHECK
```

When the type is in the same file, Bend refuses with `a braced constructor pattern (... write Zero{}, or rename the binder)`. When it is imported, Bend stays quiet. The maintainers' position is that the law is true as written, so this is not a soundness bug ([#1716](https://github.com/bendlang/bend/issues/1716), closed), though [#1328](https://github.com/bendlang/bend/issues/1328) is still open. They are right about the logic. For a developer writing laws by hand it is still a trap, and no Bend setting catches it.

## 4. Proof help and error output

**What Bend does alone.** It evaluates. `Nat.add(1n+x, y) == 1n+Nat.add(x, y)` checks with `{==}` because `Nat.add` matches on its first argument. The same fact with the second argument does not. The guide states it directly: "Bend has no tactics." A tactic is a command that builds part of a proof for you. I found no search, no arithmetic solver and no synthesis in the CLI.

One file, four laws, each "proven" by the obvious one-liner:

| Law | Result |
|---|---|
| `(1+x) + y == 1 + (x+y)` | checks |
| `x + (1+y) == 1 + (x+y)` | fails |
| `x + y == y + x` | fails |
| `x < 5` implies `x < 6` | fails |

**Holes.** `?name` prints the goal at that spot and fails. `?TODO` leaves it open. Both make the file fail.

```text
- expected : {b == Nat.add(b, 0n) : Nat}
- observed : ?base
Context:
- b : Nat
```

**Error output.** Errors go to stderr as text, with exit code 1 for every kind of failure. The first failure stops the run: a file with two broken proofs reports one, and a file with two holes prints one goal. There is no JSON flag. A law with no proof gives only `2 TODOs found`, without names.

**Machine-readable output exists one level down.** `bend.ts` exports its loader, checker, printer and error type. This script checked a file and continued past each failure:

```ts
import * as B from "<bend v2.0.41 source>/bend2/bend.ts";
const book = B.book_nil();
await B.book_load(book, file, "", new Map());
// loop: B.book_valid(book, done) throws a B.Err with def, exp, obs, ctx and spn;
// record it, set done to just past that def, and call again
```
```json
{ "def": "second", "expected": "Nat.add(a^0, 0n)", "observed": "a^0", "start": 73, "end": 77 }
{ "def": "third",  "expected": "1n", "observed": "2n", "start": 123, "end": 127 }
```

It also gives each law's exact type, which would replace reading `def` headers with a regex. Two cautions. This is internal code with no stability promise. And continuing past a failure treats the failed law as proven for the laws after it, so it is good for diagnostics only. The CLI's exit code stays the gate.

Bend's repo ships two tools built this way, [bend-lint](https://github.com/bendlang/bend/tree/main/tools/bend-lint) (which has `--json`) and [bend-cache](https://github.com/bendlang/bend/tree/main/tools/bend-cache) (skips unchanged proofs). bend-lint patches the source in memory and refuses to load if Bend's internals have moved, which is a good pattern to copy.

**Finding a counterexample first.** Bend cannot tell "false" from "not proven yet"; both are the same error. Three community tools can: [toph](https://github.com/oxiglade/toph), [lawcheck](https://github.com/bendlib/bendlib/tree/main/tools/lawcheck) and [bend-falsify](https://github.com/nohzafk/bend-falsify). The first two generate inputs and shrink failures. toph refuses any Bend but 2.0.39.

## 5. Modules, names and speed

- A file is a module. `import ./x.bend as X` gives it a local name. There are no export lists ([#2032](https://github.com/bendlang/bend/issues/2032)), so everything is visible.
- Import cycles are refused. Host languages allow them, so a bridge must merge a cycle into one Bend file.
- File names must be plain: letters, digits, `_`, `-`, not starting with a digit.
- Two of our own modules may both declare a constructor `Ok{}`; I ran it and both checkers passed. A constructor that shares a name with one in Base is refused, for example `Some`. 2.0.38 added `Text` to Base and broke programs that had their own ([#1913](https://github.com/bendlang/bend/issues/1913)).
- Statements and proofs can live in separate files. `def Laws.name(..)` proves a law left open in the imported file. Bend refuses a `PROOF.bend` that does not import the `LAWS.bend` beside it.
- Bend checks everything it loads. One failing proof in an import fails the importer, and an imported `@unsafe` def fails the check even if nothing uses it.
- There are no saved results per module. Every run re-reads and re-checks Base and all imports ([#1941](https://github.com/bendlang/bend/issues/1941), [#2055](https://github.com/bendlang/bend/issues/2055)).

Timings, whole command, single runs, WSL:

| File | `--check-only` | `--verdict` |
|---|---|---|
| The payments example, copied out of the repo | 0.19 s | 0.31 s |
| 1,000 functions with 16 arms each, 1,000 laws | 0.97 s | 1.8 s |
| 4,000 of the same (96,000 lines) | 2.0 to 2.5 s, 0.6 GB | 1.6 to 2.0 s, 0.9 GB |
| 200 functions with 576 arms each | 3.3 s | 6.0 s |
| One `match` on 60 string literals | 1.6 s, 0.2 GB | not run |
| One `match` on 300 string literals | 4.1 s, 0.6 GB | not run |

These laws are trivial, so this measures size and not hard proofs. Two known costs do not show here:
- String literals in patterns are expensive, because each is expanded bit by bit. On a real 31,000-definition program they were the main memory cost ([#2038](https://github.com/bendlang/bend/issues/2038)). Turn host string unions into constructors, as the project already does.
- Some proofs take exponential time or overflow the stack, and the team will not take general fixes for that ([WONTFIX, #993 and #1075](https://github.com/bendlang/bend/blob/main/WONTFIX.txt)). `bend.ts` has no step limit that I found, so a caller needs its own timeout.

**JavaScript stack depth.** A function that does work after its recursive call overflows on long lists. The version that carries an accumulator does not.

```text
go_tail 100000  -> 100000            go 10000   -> 20000
go_tail 1000000 -> 1000000           go 100000  -> RangeError: Maximum call stack size exceeded.
```

This is a known limit ([WONTFIX, #798](https://github.com/bendlang/bend/blob/main/WONTFIX.txt)). `subtotal` and `net` in `examples/payments/bend/payment.bend` have the non-tail shape.

## 6. The Base library

`bend base` prints it. It is a programming library with very few facts attached.

| Area | Functions | Proven facts in Base |
|---|---|---|
| `Nat` | add, sub, mul, div, mod, pow, compare, min, max, show, read | `ge_refl`, `max_ge_l`, `max_ge_r` |
| `U32` | the same plus bit operations; wraps on overflow | `add_comm` (from `Word.add_comm`) |
| `F32` | the usual set | None. The operations are axioms. |
| `List` | map, filter, folds, sort, zip, take, drop, find, and more | None |
| `String` | a linked list of characters, with split, join, trim, contains | None |
| `Map` | string keys only, a binary tree on key bits | None |
| `Array` | in place, power-of-two length | None ([#1934](https://github.com/bendlang/bend/issues/1934)) |
| Equality | | `cong`, `sym`, `trans` |
| Signed integers, 64-bit numbers, sets of non-strings, dates | Absent. 64-bit types are planned (#1027, #1120 in WONTFIX). | |

"Reading a key just written returns the written value" checks for concrete values and fails for a variable map and key. `String.eq(s, s) == True{}` also needs an induction. Any app law about maps starts with that work.

**bend-mathlib** ([repo](https://github.com/bendlib/bendlib)) says it has 491 lemmas on `Nat`, `Bool`, `List`, `String` and more. I imported its documented version, 0.8.2.0, on 2.0.41:

```text
nat.bend   SOME PROOFS FAIL      bool.bend   ALL PROOFS CHECK
list.bend  SOME PROOFS FAIL      maybe.bend  ALL PROOFS CHECK
string.bend, sort.bend, algebra.bend, order.bend, u32.bend, all.bend   SOME PROOFS FAIL
```

The visible cause is 2.0.41 changing how `Nat.div` and `Nat.mod` are written ([#2420](https://github.com/bendlang/bend/issues/2420)). Bend checks every import, so a file that only wants `add_comm` fails as well. The library's own nightly run reports it ([bendlib #31](https://github.com/bendlib/bendlib/issues/31)).

## 7. Stability and existing tools

- From 2.0.8 (2026-09-18) to 2.0.41 (2026-12-10) there were 34 releases. The pace has slowed: the last two gaps were 13 and 35 days ([tags](https://github.com/bendlang/bend/tags)).
- GitHub showed 161 open issues, and 672 opened since 1 September of which 511 are closed.
- Between 2.0.40 and 2.0.41, `base.bend` alone changed by 295 added and 147 removed lines.
- Breaking changes are marked in the changelog, but not all of them. The `Text` and `Nat.div` breaks above are examples.
- Each version of `bend.ts` and `bendtt.lean` has a permanent size limit set by the author (`gates/repo.ts`). A small core is good for trust. It also means large features, such as an arithmetic solver, are unlikely to land in the checker. That second point is my inference.
- The CLI sends a daily version check. `BEND_NO_TELEMETRY=1` turns it off.

Tools near this project. I searched GitHub, the web and the [awesome-bend](https://github.com/777genius/awesome-bend) list for something that turns TypeScript, Go, Rust or Python functions into Bend and found nothing. I may have missed a small one.

| Tool | Direction | Why it matters |
|---|---|---|
| [RustyBends](https://github.com/Josephur/RustyBends) | Bend to Rust, inside `cargo build` | Its README describes locking law statements, requiring a plain-English promise per law, and rejecting laws that no broken version of the code fails |
| [bend-emit](https://github.com/nohzafk/bend-emit) | Bend to a typed ES module | Already known to the project |
| [bend2rattle](https://github.com/audreyt/bend2rattle) | Bend to verified Rust-like code | Shows a checked manifest from law to target |
| [bend2lean](https://github.com/alstrup/bend2lean) | Bend to Lean | A second, independent check, and a way out of Bend if ever needed |
| [bend-python](https://github.com/lucaswiman/bend-python) | Bend to CPython extensions | Pinned to 2.0.28. Not read in detail. |

Someone has already asked Bend for this project's product: laws used from a TypeScript app ([#1988](https://github.com/bendlang/bend/issues/1988), no answer).

## 8. Compared with other backends

An SMT solver, used by Dafny and F*, is a separate program that tries to decide logical and arithmetic claims without help.

| | Bend 2 | Lean 4 | Dafny | F* | Rocq |
|---|---|---|---|---|---|
| Automation | None | [`grind`](https://lean-lang.org/doc/reference/latest/The--grind--tactic/) handles linear integers, rings and case analysis | SMT by default | [SMT (Z3) plus tactics](https://fstar-lang.org/tutorial/book/intro.html) | [`lia`](https://rocq-prover.org/doc/master/refman/addendum/micromega.html) decides linear integer arithmetic |
| Preconditions on functions | As a law or a proof argument | Yes | Built in | Built in | Yes |
| Counterexamples | Community tools | Not checked | [`--extract-counterexample`](https://github.com/dafny-lang/dafny/blob/master/docs/DafnyRef/UserGuide.md), as a hint | Not checked | Not checked |
| JSON errors | No | [`--json`](https://github.com/leanprover/lean4/blob/master/src/Lean/Shell.lean) | `-diagnosticsFormat:json` | [`--message_format json`](https://github.com/FStarLang/FStar/blob/master/src/basic/FStarC.Options.fst) | Not checked |
| Runs in JS or Go | JS | Not checked | [JS, Go, Python, Java, C#](https://github.com/dafny-lang/dafny/blob/master/docs/DafnyRef/UserGuide.md) | OCaml, F#, C, Wasm | Not checked |
| Host translators already targeting it | None found | [Aeneas](https://github.com/AeneasVerif/aeneas), [hax](https://github.com/cryspen/hax) | Not checked | Aeneas, hax | Aeneas, hax (experimental) |

**What the project gains with Bend.** Proof and program are the same small language, so the thing proven compiles straight to JavaScript. There is no solver whose answer changes between runs or versions. Checking is quick. Laws read close to code. The final checker is small and has its own proof.

**What it gives up.** Arithmetic and routine steps cost real proof work. There is no mature lemma library. Tool output is thin. The language is about three months old in its public form. Laws about IO, floats and concurrency are out of reach.

Most of these are missing tools and not missing logic, so the bridge can fill many of them.

## What this means for bend-bridge

### Fix in the current code

These are conflicts between the working tree and what Bend accepts. I changed nothing.

1. **Helper lemmas are written after the laws that use them.** `emitLawsEntry` in `packages/core/src/emit-translation.ts` prints each law with its proof, then the other defs. Bend needs the helper first. I ran a copy of that function with one helper and got `a def whose body is implemented before the def is used`. It also keeps only `def` items from the proofs file, so a helper written as a `law` loses its statement. The current tests use `{==}` proofs only, so they do not see it.
2. **Boolean literals print as `True` and `False`.** `literal` in `packages/core/src/lower-host.ts` needs `True{}` and `False{}`. Bend answers `expected : a defined name, observed : True`.
3. **The proof gate can be fooled when a project sets `verdict: false`** (the default is true). `proveLaws` in `packages/core/src/steps.ts` runs plain `bend <file>` and looks for `ALL PROOFS CHECK`. If the file has a `main`, Bend runs it instead of printing a verdict. A file that "proved" `1 == 2` with `@unsafe`, with a `main` returning that text, printed it and exited 0. `--check-only` rejected the same file. Use `--check-only`, and require stdout's first line to equal the message.
4. **The payments example's `subtotal` and `net` will overflow on very long lists.** Bound the input or use an accumulator.

### Design recommendations

1. **Let proofs live in their own file, using Bend's own mechanism.** Generate the statements file with open laws. The developer's proof file imports it and writes `def Laws.first_pay_wins(a, b):`. Bend then handles ordering and helper lemmas, and no text is spliced. I ran this layout with `--verdict`.
2. **Reject bare constructor names in patterns, before calling Bend.** Scan every hand-written Bend file for `case X` where `X` matches a constructor of any imported type. This has to exist before developers write Bend laws themselves.
3. **Ship a lemma pack that belongs to the project.** Start with `Nat` order and arithmetic, list append and length, `Map` get-after-set, and `String.eq`. Check it against each supported Bend version. Copying selected lemmas with attribution is safer than importing bend-mathlib whole, since one broken import blocks everything.
4. **Generate the routine proofs.** Good first targets are `{==}`, a case split on each finite input, list induction, and the "every step, so every sequence" proof above. Try them in order and keep the first that checks. Runs take about 0.2 s each.
5. **Make "module" mean an operation type, a `run` and a `replay`.** This gives module laws in every host language with one design, and state machines are where Bend is most comfortable.
6. **Test each law on concrete inputs before proving it.** `docs/PROVE-TS.md` already plans this. It matters more than the docs suggest, because Bend cannot say whether a law is false. Also report laws whose precondition never holds, and laws that no broken version of the code fails.
7. **Read errors through Bend's source, and gate on the CLI.** Vendor `bend.ts` for the pinned version behind one adapter in core, so developers see every failing law with a host source position. The CLI and `--verdict` decide pass or fail.
8. **Pin the exact Bend version and test upgrades.** Refuse other versions. Re-run every proof when the pin moves.
9. **Keep Bend's operators behind our own names.** If generated code calls `Num.div` from the project's Bend file, and proofs use lemmas about `Num.div`, a change inside Base is fixed in one place. `int.bend` already works this way for signed integers.
10. **Treat a verdict failure as its own status.** "Bend accepts it, the kernel does not support it yet" differs from "wrong". Avoid the known causes in generated code: capturing callbacks inside laws, large literals, and generic laws with no use.
11. **Say when a function can stop.** The proof does not cover the 2^48 stop. Either prove a bound as part of the law, or put the possible stop in the report.
12. **Set `BEND_NO_TELEMETRY=1` and a timeout** on every call.

### Features by host language

| Host feature | In Bend | Advice for the shared IR |
|---|---|---|
| Plain records, tagged unions, enums | Direct | Accept |
| 64-bit integers (Go `int`, Rust `i64`) | No type | Needs a project-owned type with proven facts. This blocks most Go code. |
| Floats | No proofs | Refuse in proven code |
| Loops over a list, or with a counter | A recursive def, shrinking argument first, tail call | Accept |
| Other loops, such as `n = n / 2` | Fuel | Ask for a decreasing measure |
| Mutual recursion, import cycles | Refused | Merge into one def with a tag, or refuse |
| Closures that capture locals | One call only | Turn into a def with extra parameters, or refuse |
| Interfaces and traits | `~` parameters with laws | Later |
| In-place change, goroutines, async | None | Refuse |

## Open questions

1. How long do realistic proofs take, and how often can an AI finish them unaided? My timings use trivial laws.
2. Can the project prove `Map` get-after-set for a variable map, or does Base's tree shape make it impractical? bend-mathlib does not list `Map` among its topics.
3. Does wrapping Base operators in our own names slow the compiled JavaScript?
4. Would the Bend team accept a `--json` flag, or a rejection of bare imported constructor names? They declined one patch for the second ([PR #1717](https://github.com/bendlang/bend/pull/1717)).
5. Can a prebuilt kernel ship with bend-bridge through `$BENDTT`, so users do not install Lean? The variable exists. Building for each platform, and licensing, were not checked.
6. How should a 64-bit integer be modelled: a `Word(64n)` with proven facts, or the project's `Int` with range conditions?
7. What did 2.0.41 break in bend-mathlib beyond `Nat.div`? I saw only the first error in each file.

## Sources

Read directly:
- Bend repo at `v2.0.41` and `main` (6dda2093): `bend2/bend.ts`, `main.ts`, `safe.ts`, `bendtt.lean`, `base.bend`, `WONTFIX.txt`, `CHANGELOG.md`, `AGENTS.md`, `tools/*/README.md`, `bend2/docs/BendTT/main.typ`. https://github.com/bendlang/bend
- Installed files: `~/.bend/guide/GUIDE.md`, `~/.bend/bend2/base.bend`, `~/.bend/bend2/bendtt.lean`
- Bend issues linked above
- READMEs of toph, bend2lean, bend2rattle, RustyBends, bend-falsify, bendlib, bend-lemmas and awesome-bend
- This repo: `docs/PROVE-TS.md`, `docs/DESIGN.md`, `docs/slices/S1-step.md`, `docs/research/ts-to-bend-translation.md`, `packages/core/src/`, `examples/payments/bend/`

Read in part, for the comparison only:
- Lean `grind` reference: https://lean-lang.org/doc/reference/latest/The--grind--tactic/
- Rocq `micromega` reference: https://rocq-prover.org/doc/master/refman/addendum/micromega.html
- F* tutorial introduction: https://fstar-lang.org/tutorial/book/intro.html
- Dafny user guide: https://github.com/dafny-lang/dafny/blob/master/docs/DafnyRef/UserGuide.md
- hax and Aeneas READMEs: https://github.com/cryspen/hax, https://github.com/AeneasVerif/aeneas
