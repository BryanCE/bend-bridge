# Attaching laws to code

How existing tools tie a specification to a function, file, module or library, and which design bend-bridge should use. Checked 2026-12-21 against Bend 2.0.41.

This is research. The current plan is [docs/slices/S1-step.md](../docs/slices/S1-step.md).

**The requirement every design is judged against.** The developer writes the function once, in the host language, and never a Bend copy of it, its types or its signature. The law names the real function. Changing the function so it breaks the law fails the build, with no manual sync step. Writing a proof may be needed, but must be extremely easy.

## Terms

- **Specification (spec)**: a precise statement of what code must do. Bend calls one a **law**.
- **Proof**: an argument a program checks, showing the law holds for every input.
- **Contract**: a spec on one function, split into a **precondition** (what callers must ensure, `requires`) and a **postcondition** (what the function then guarantees, `ensures`).
- **Invariant**: a fact that every operation keeps true.
- **Model**: a simple stand-in for complicated state, for example a plain list standing for a queue.
- **Refinement**: showing that a detailed implementation does only what a simpler version allows.
- **Trusted / assumed**: accepted without proof. If it is wrong, every proof built on it can be wrong.
- **Vacuous law**: a law whose conditions can never be met. It is provable and says nothing.
- **Mirror**: my name for the Bend translation of one host file. In the recommended design nobody needs to open it.

## Summary

1. **Laws can import the real source file.** Bend itself refuses `import ./payments.ts as P`. If bend-ts checks a staged copy with only the import lines rewritten, it works. I ran one law file that imported `./types.ts`, `./payments.ts` and `./payments.laws.ts`. It passed `--verdict`, and errors kept the author's line numbers.
2. **Naming the function in a law can be the whole tie.** No tag, target list or generated path is needed. In TypeScript, `law(step, (state, event) => ...)` also takes the parameter types from `step`, so the law repeats none of them (the types check).
3. **The separate `payments.proven.ts` import can go.** A Bun plugin swapped the implementation behind an unchanged `import { step } from "./payments.ts"`, at run time and in a bundle. When the plugin threw "law first_pay_wins is not proven", the bundle failed.
4. **One host-language law can be both a test and a theorem.** hs-to-coq turned the Haskell `containers` library's existing QuickCheck tests into theorems by swapping in a different `Test.QuickCheck` module ([paper, sections 4.2 and 5.8](https://arxiv.org/pdf/1803.06960)).
5. **Engineers maintain specs written in their own language.** Amazon's ShardStore team considered modelling languages, then found Rust "a much better choice" for maintenance. 18% of test-harness lines were last edited by people who aren't formal-methods experts ([SOSP 2021](https://www.cs.utexas.edu/~bornholt/papers/shardstore-sosp21.pdf)).
6. **Specs in comments are a weak choice.** In a 19-person study, one participant said writing specs as comments made them feel "fake", and missing highlighting hid syntax errors ([PLDI 2025](https://catarinagamboa.github.io/papers/pre_print_barriers_liquid_types.pdf), section 4.8).
7. **Module laws are ordinary laws** over a sequence of operations, or over a set of functions. Both forms prove in Bend today (section 5).
8. **Bend has no quiet way to assume something.** An unproven law can't be used, and `@unsafe` or foreign code fails the check. An assumption about a third-party function has to be a visible condition in the law.
9. **A passing proof can still say nothing.** Bend accepts a law with the condition `0n == 1n`.
10. **Recommendation: Design A.** Laws import the host source, in the host language or in Bend. Being named in a law is what selects a function. S1 as written states one fact twice for every calling file, plus two more (section 2).

## 1. How direct can the tie be?

No tool I found makes Bend read TypeScript or Go directly, and Bend's kernel only checks Bend. A translation always sits in the middle. What can change is whether the developer ever sees it or has to keep it in step.

**What stays indirect in every design:**

| Gap | What closes it | What is left |
|---|---|---|
| Bend checks a translation, not the source text | Regenerate it on every check; compare it with the original on sampled inputs | A translator bug that no sample hits |
| Which code runs in production | Swap in the checked output at load or bundle time | Any path that skips the swap (section 3) |
| Numbers and strings differ between hosts and Bend | Refuse the forms that differ, as PROVE-TS.md lists | Mistakes in that list |
| Third-party functions | Pass their results in as arguments | Whether an assumed condition is true |
| When the check runs | Run it from the bundler and the test command | A plain `tsc`, `go build` or `bun app.ts` checks nothing |
| Bend laws spell cases Bend's way: `T.Paid{a}` for `{ status: "paid" }` | Generated from the type, so a wrong name fails | One naming rule to learn. TS laws avoid it |

**What becomes direct:** the law refers to the function by import, so renaming or deleting `step` breaks the law at once. Changing its body changes the mirror on the next check, and the proof fails.

I tested that last step by editing the mirror by hand, since the translator is still being built. With one arm of `step` changed so a failed payment reopens, Bend reported:

```
- expected : False{}
- observed : True{}
Location: final_step
26>|     case T.Failed{}: {==}
--> .../stage/payments_laws.bend:26:22
```

Line 26 is also the line in the developer's file. bend-ts only has to put the real path back.

## 2. The designs, ranked by double writing

The count uses one function, `step`, and one law, `first_pay_wins`. "Twice" means the same fact is written in two places by hand.

| Rank | Design | Developer writes | Must look at generated files | Facts written twice |
|---|---|---|---|---|
| 1 | **A. Law imports the source** (recommended) | Function, law. A proof only when the automatic one fails | None | **0**, or **1** with a hand proof (the law's name) |
| 2 | B. Contract on the function | Function, contract comment. A proof when needed | The names the proof uses | **0**, or **2** with a hand proof (function name and contract name) |
| 3 | C. S1 as written | Function, tag, law, proof file, config, changed app imports | `bend/<file>-ts.bend` for names; `<file>.proven.ts` as the import | **2, plus 1 per calling file** |
| 4 | D. Laws import a generated Bend path | Function, tag or config, `LAWS.bend`, `PROOF.bend`, changed app imports | The mirror's path and names | **4, plus 1 per calling file** |
| 5 | E. DESIGN.md today | The function again in Bend, laws, proofs, config | `types.bend` | **The whole function** and its signature |

Where each duplicate is:

- **A.** With a hand proof, `def L.first_pay_wins(a, b)` repeats the law's name. Bend checks it: a proof for a law that doesn't exist is refused at its line. The parameter names are the proof's own and don't have to match.
- **B.** Zero for simple cases, but a comment names parameters where rename tools and compilers don't look. It also has no natural place for a law about two functions, or two calls.
- **C.** The tag and the law both say "`step` is a target". The proof repeats the law's name. Every file that calls `step` must import it from `payments.proven.ts`, so "this one is proven" is restated at each call site, and T9's route check exists to catch the ones that forget.
- **D.** The target is in both the tag or config and the law; the generated path restates the source path; `LAWS.bend` and `PROOF.bend` repeat their imports; the proof repeats the law's name.
- **E.** Nothing checks that the Bend `step` matches a TypeScript one.

A and B tie on the simplest case. A ranks first because its references are checked by the host compiler, and because it can hold laws about several functions, modules and sequences.

One-time setup isn't counted. Each of A to D needs a line in the bundler or test config.

## 3. Design A in full

The TypeScript typechecks with the example's TypeScript 7, the Bend passes `--verdict`, and the Go types and laws pass `go vet` on 1.25.3. Items marked *proposed* aren't built.

### Function level, law in TypeScript

```ts
// src/payments.ts: ordinary code, no tag
export function step(state: PaymentState, event: PaymentEvent): PaymentState { ... }
export function isFinal(state: PaymentState): boolean { ... }

// src/payments.laws.ts
import { eq, implies, law, type Nat } from "@bend-bridge/ts";
import { isFinal, step } from "./payments.ts";

/** A second pay never overwrites the first amount. */
export const first_pay_wins = law((a: Nat, b: Nat) =>
  eq(step(step({ status: "pending" }, { type: "pay", amountCents: a }), { type: "pay", amountCents: b }),
     { status: "paid", amountCents: a }));

/** One event leaves a final payment alone. */
export const final_stays_final = law(step, (state, event) =>          // proposed: types come from step
  implies(isFinal(state), () => eq(step(state, event), state)));
```

A law may also sit in `payments.ts`, right under the function. That is the shortest form of all. The cost is that law code reaches the app unless the bundler drops it.

The proof of `first_pay_wins` is `{==}`, meaning "both sides compute to the same thing". bend-ts should try `{==}` and its case-split recipes before asking for anything (*proposed*). Laws like this one then need no proof file.

### Function level, law in Bend

```python
# src/payments.laws.bend
import Base
import ./types.ts as T
import ./payments.ts as P
import ./payments.laws.ts as L

# One event never revives a final payment.
law final_step:
  for s: T.PaymentState
  for e: T.PaymentEvent
  for h: {P.isFinal(s) == True{} : Bool}
  {P.isFinal(P.step(s, e)) == True{} : Bool}

def final_step(s, e, h):
  match s:
    case T.Pending{}:
      match e:
        case T.Pay{a}: h
        case T.Refund{}: h
        case T.Decline{}: {==}
    case T.Paid{a}:
      match e:
        case T.Pay{x}: h
        case T.Refund{}: {==}
        case T.Decline{}: h
    case T.Refunded{a}: {==}
    case T.Failed{}: {==}

# a hand proof of a law written in TypeScript
def L.first_pay_wins(a, b):
  {==}
```

This is the file I ran. One file holds the law, its proof, and proofs of TypeScript laws. The import works the same way for source and law files.

### Function level, Go (*proposed*)

```go
// payments/payments.go: ordinary code
type State interface{ isState() }

type Pending struct{}
type Paid struct{ AmountCents bend.Nat }
// ...

func Step(s State, e Event) State { ... }
```

```go
// payments/payments_laws_test.go
// A second pay never overwrites the first amount.
func LawFirstPayWins(a, b bend.Nat) bend.Claim {
	return bend.Eq(Step(Step(Pending{}, Pay{a}), Pay{b}), State(Paid{a}))
}

func TestLaws(t *testing.T) { bendtest.Prove(t) } // once per package
```

Go finds tests by name and signature, and `LawXxx(...) bend.Claim` follows that habit. An interface with an unexported method can only be implemented inside its package, so the generator can work out the closed set of cases with no directive. In Bend, `import ./payments.go as P` means the package that file belongs to, because a Go package is one unit.

`go test` is what enforces the laws in Go. A plain `go build` doesn't run them.

### File, module and library level

Laws select targets by naming them. The only extra thing worth saying is "every export here must have a law":

| Scope | TypeScript | Go |
|---|---|---|
| Function | Name it in a law | Same |
| File or package | `@bend` in the file's first comment (`@packageDocumentation`) | `//bend:prove` above `package payments` |
| Library, or code you can't edit | `"require": ["src/index.ts"]` in `bend-ts.json` | Same, with a package path |

A tag and a `require` entry for the same file should be an error, so the fact has one home. bend-ts finds law files by suffix (`*.laws.ts`, `*.laws.bend`), so no config lists them.

A module law is a law about several of its functions (section 5). An interface law is written once and applied to each implementation. The TypeScript below typechecks; `lawsFor` is *proposed*:

```ts
export interface QueueModule<Q> { empty(): Q; push(q: Q, x: Nat): Q; toList(q: Q): readonly Nat[] }

export const queueLaws = <Q>() => lawsFor<QueueModule<Q>>((M) => ({
  empty_is_empty: law(() => eq(M.toList(M.empty()), [])),
  push_adds_last: law((q: Q, x: Nat) => eq(M.toList(M.push(q, x)), [...M.toList(q), x])),
}));
```

### Running the checked code without changing imports

S1 makes callers import `./payments.proven.ts`. The alternatives:

| Option | Callers change | What runs | Evidence |
|---|---|---|---|
| Swap at load or bundle time | No | Checked output | Bun: I tested run time (`--preload`) and `Bun.build`. Vite has [`load` hooks](https://vite.dev/guide/api-plugin) and Node has [`module.registerHooks`](https://nodejs.org/api/module.html); I tested neither |
| Leave the original running | No | The original, compared with the mirror on samples | LemmaScript ("The TypeScript source *is* the production code", [DESIGN.md](https://github.com/midspiral/LemmaScript/blob/HEAD/DESIGN.md)); Cedar |
| Import a generated file | Yes | Checked output | S1 |

**Use the swap.** The plugin should return `payments.ts` with only the bodies of proven functions replaced by a call to the checked version (*proposed*; my test replaced the whole file). Same-file calls and re-exports then go through the checked code too, which S1 can only detect. The same plugin runs the proof check, so a broken law stops the bundle.

Without the plugin, `bun app.ts` ran the original in my test, with no warning. A library built with plain `tsc` has no plugin step either. For those, bend-ts can write swapped files to an output folder, and `bend-ts check` in CI should confirm the shipped files are the swapped ones.

Go's `-overlay` flag replaces files during a build. Its docs say overlays do not appear when binaries and tests are run through `go run` and `go test` ([cmd/go](https://pkg.go.dev/cmd/go)). It might suit release builds. I didn't test it.

### How the staging works

1. Read the law files and resolve every host name they use to a real symbol.
2. Translate those functions and everything they call. Refuse with a reason where that isn't possible.
3. Write the mirrors to a cache folder that isn't committed.
4. Copy each `.laws.bend` file there, changing only the import lines. Keep every line number.
5. Run Bend, then map paths in its output back to the source.

The limit is tooling. Plain `bend src/payments.laws.bend` refuses the `.ts` import, and so should the community language server, which bundles Bend's compiler. That server gives hover, completion and go-to-definition, and shows comments above a declaration ([bend2-lsp](https://github.com/don2e4/bend2-lsp)). Getting it back means running it on the staged copy and mapping positions, or asking the Bend team for an import hook. Until then, the TS law form has full editor support and the Bend form has none.

### One record for both kinds of law

Core already has `HostLaw` in `host-ir.ts` and `BendLaw` in `bend-term.ts`. Later steps should read one shape:

```ts
type Law = {
  readonly id: string;                  // "src/payments.laws.ts#first_pay_wins"
  readonly doc: readonly string[];
  readonly at: Where;
  readonly targets: readonly string[];  // host functions it reaches, by resolved symbol
  readonly statement: string;           // Bend text, for the report
  readonly check:
    | { readonly kind: "claim"; readonly params: readonly Param[]; readonly when: readonly Claim[]; readonly claim: Claim }
    | { readonly kind: "proof-only"; readonly why: string };
};
```

A Bend law can be sampled when its parameters cross the boundary, its conditions are equalities and its claim is an equality. Generate a def that returns both sides, compile it, and compare. Other Bend laws are `proof-only`, and the report says so.

## 4. What Bend accepts

I ran each of these on 2.0.41. The loader is `book_load` in [bend.ts](https://github.com/bendlang/bend/blob/main/bend2/bend.ts).

| Try | Result |
|---|---|
| `import ../src/payments.ts as P` | Refused: "expected: an import of a .bend file" |
| `import ./gen/payments.ts.bend as P` | Refused: path parts may hold only letters, digits, `_` and `-` |
| Proving a law from another file: `def L.first_pay_wins(a, b)` | Works, for several law files at once |
| A proof whose law is gone | Refused, at the proof's line |
| Two modules that import each other | Refused: "an import cycle" |
| A def that calls a later def | Refused: defs are checked in file order |
| Two modules that each declare `Paid` | Works: `A.Paid` and `B.Paid` |
| A constructor Base already has (`Fail`) | Refused, even inside a module |

Rules for the mirror that follow from this:

| Host | Bend |
|---|---|
| One source file (TS) or package (Go) | One module, with its types declared in it |
| Function and field names | The host spelling |
| Union case `{ status: "paid" }`; Go `type Paid struct` | Constructor `Paid` |
| Doc comment | `#` lines above the def, then `# src/payments.ts:12` |
| `cart.service.ts`, `[id].ts` | Characters Bend refuses become `_`; two files that land on one name are an error |
| TS files that import each other | One module for the cycle, or a refusal that prints it |
| A name Base owns | A fixed suffix, reported |
| Function order | Sorted so a callee comes first |

Bend's own convention splits human-written `LAWS.bend` from AI-written `PROOF.bend` ([guide](https://github.com/bendlang/bend/blob/main/guide/GUIDE.md)). That split repeats imports and names, so Design A makes it optional. It is worth having when an AI may edit proofs but must not touch laws.

## 5. Above the function

### Module and class invariants

Creusot adds a type's invariant to the contract of every function that takes or returns it ([guide](https://guide.creusot.rs/print.html)). CrossHair does the same per class, and warns that contracts on one method "often encourage/require contracts on the entire class" ([docs](https://crosshair.readthedocs.io/en/latest/kinds_of_contracts.html)).

In a pure module this is three laws: the start state satisfies the invariant, each operation keeps it, and so any sequence keeps it. `final_step` is the middle one. The last follows by induction (checked):

```python
# No sequence of events revives a final payment.
law final_forever:
  for es: List<&2, T.PaymentEvent>
  for +s: T.PaymentState
  for h: {P.isFinal(s) == True{} : Bool}
  {P.isFinal(P.replay(es, s)) == True{} : Bool}

def final_forever(es, s, h):
  match es:
    case Nil{}: h
    case +e <> rest: final_forever(rest, P.step(s, e), final_step(s, e, h))
```

### Sequences of calls

fast-check runs random command sequences against a model and the real system together ([docs](https://fast-check.dev/docs/advanced/model-based-testing/)). Hypothesis runs an `@invariant()` after every step ([docs](https://hypothesis.readthedocs.io/en/latest/stateful.html)). bend-bridge could generate an `Op` type with one constructor per operation, and a `run` that folds over a list of them. The same list drives the test and the law. The developer writes only the per-step law.

VeriBetrKV shows how far this goes: a crash-safe key-value store verified against a 283-line top-level spec, using state machines and refinement ([OSDI 2020](https://www.usenix.org/system/files/osdi20-hance.pdf)).

### An interface every implementation must meet

- **Gobra (Go)**: interface methods carry specs, and `(*counter) implements stream { ... }` proves a type meets them ([tutorial](https://github.com/viperproject/gobra/blob/master/docs/tutorial.md)).
- **F\***: an interface file states each operation in terms of a model, for example `val add_mod (a:t) (b:t) : y:t { v y == (v a + v b) % pow2 n }` ([book](https://fstar-lang.org/tutorial/book/part3/part3_interfaces.html)).
- **Dafny**: `module M refines P`. You can prove properties of an abstract module, then implement it "without having to redo all of the proofs" ([reference, section 10](https://dafny.org/latest/DafnyRef/DafnyRef)).
- **Rocq**: a functor is a module that takes another module matching a signature ([modules](https://rocq-prover.org/doc/V9.0.0/refman/language/core/modules.html)).

Bend has "no type classes, no traits" ([README](https://github.com/bendlang/bend/blob/main/README.md)), but a def can return a type. So a set of laws can be one def (checked with `--verdict`):

```python
def Lawful(-Q: Data, -empty: Q, -push: Q -> Nat -> Q, -model: Q -> List<&2, Nat>) -> Type:
  {model(empty) == Nil{} : List<&2, Nat>} & (@q: Q -> @x: Nat -> {model(push(q, x)) == x <> model(q) : List<&2, Nat>})

law list_is_lawful:
  Lawful(Q.Q, Q.empty(), q => x => Q.push(q, x), q => model(q))
```

I also checked a client law that takes any `push` plus a proof that it is lawful. It holds for every implementation.

### Whole libraries

| Project | How it was tied together | Result |
|---|---|---|
| Haskell `containers` ([paper](https://arxiv.org/pdf/1803.06960)) | Translated the source. Plain-text "edits" files list every manual change. Specs came from class laws and the test suite, among others | 66% of the `Set` API and 49% of `IntSet`; 8.5 lines of proof per line of code |
| s2n ([paper](https://link.springer.com/chapter/10.1007/978-3-319-96142-2_26)) | Proved existing C equal to a separate Cryptol spec, on every push and pull request | Three manual proof updates in a year |
| HACL\* ([README](https://github.com/hacl-star/hacl-star)) | Written in the proof language and compiled to C, shipped in `dist/` | Now in maintenance mode on a frozen F\* |
| Rust standard library ([project](https://model-checking.github.io/verify-rust-std/intro.html)) | Split into published challenges, with approved tools | Verified piece by piece, in public |

s2n and hs-to-coq kept the existing source as the only copy. HACL\* made the proof language the source, which the requirement rules out.

## 6. Where other tools put the spec

| Place | Tools | Double writing |
|---|---|---|
| Comment on the function | JML, ACSL, LemmaScript | None for the spec; names aren't checked by the host compiler |
| Attribute, macro or decorator | Prusti, Creusot, Kani, hax, icontract | None. TS functions and Go don't have them |
| In the types | Liquid Haskell, Flux, LiquidJava, Refined TypeScript | Liquid Haskell signatures often repeat the Haskell one. Needs a solver |
| Separate spec file | OpenJML `.jml`, Gobra headers, Prusti `extern_spec` | The signature is repeated |
| Theorems about generated code | Aeneas, hax, hs-to-coq | The author works from generated names |
| Ordinary test code | QuickCheck, fast-check, Hypothesis | None: it imports the function |

The last row is the only one that needs no annotation language and is checked by the host compiler. Design A takes that row and adds a proof.

Examples that shaped the design:

```java
// JML in a separate .jml file repeats the signature
public class T_jmlexample {
  //@ ensures \result == (i > 0 ? i : -i);
  public int abs(int i);
}
```

OpenJML gives three reasons to separate: no source, source that may not be modified, and teams that want them apart ([tutorial](https://www.openjml.org/tutorial/SpecificationFiles)).

```rust
// Kani: contracts are Rust expressions
#[kani::requires(min != 0 && max != 0)]
#[kani::ensures(|result| *result != 0 && max % *result == 0 && min % *result == 0)]
fn gcd(mut max: u8, mut min: u8) -> u8 { ... }
```

([Kani contracts](https://model-checking.github.io/kani/reference/experimental/contracts.html))

```haskell
-- a QuickCheck test from containers, proved as Theorem thm_UnionAssoc : toProp prop_UnionAssoc
prop_UnionAssoc :: IntSet -> IntSet -> IntSet -> Bool
prop_UnionAssoc t1 t2 t3 = union t1 (union t2 t3) == union (union t1 t2) t3
```

([paper, sections 4.2 and 5.8](https://arxiv.org/pdf/1803.06960))

**LemmaScript** is the closest tool: TypeScript with `//@ requires` and `//@ ensures`, translated to Dafny or Lean ([README](https://github.com/midspiral/LemmaScript)).

- It dropped a TypeScript superset with verification keywords, because of the parser cost, the trust question and three languages to learn ([DESIGN.md](https://github.com/midspiral/LemmaScript/blob/HEAD/DESIGN.md), section 2).
- Its Dafny flow puts generated code and proof lines in one file that needs a three-way merge. Its Lean flow keeps them apart, and regenerating "never destroys proof work" (section 4).
- Standalone Dafny law files are listed per source file in `lemmascript.json`, a duplicate that Design A's import avoids.

### Host language or proof language

| | Laws in the host language | Laws in Bend |
|---|---|---|
| Who can write one | Any developer on the team | Someone who has read the Bend guide |
| Editor support | The host's own | None until staging reaches the editor |
| Test before proof | Direct | For equalities over types that cross |
| What it can say | "For all inputs, these are equal", with conditions | Also witnesses (`exs`), recursive predicates and laws over functions |
| Trusted parts | The law translator too | The mirror only |

Tools often offer both. hax has `requires`/`ensures` in Rust plus `fstar!` and `coq!` to embed prover text ([hax_lib](https://docs.rs/hax-lib/latest/hax_lib/)). Creusot's Pearlite looks like Rust, but its logical `==` differs from Rust's ([guide](https://guide.creusot.rs/print.html)). `eq(a, b)` avoids that trap by not reusing `===`.

## 7. Selecting and reporting

- LemmaScript's `//@ verify` switches a file to opt-in ([SPEC 2.6](https://github.com/midspiral/LemmaScript/blob/HEAD/SPEC.md)).
- hax's `+mod::f` takes a function and everything it needs; `+:` takes the signature alone ([include flags](https://hax.cryspen.com/manual/faq/include-flags/)). bend-bridge should follow dependencies the same way.
- `cargo kani list` prints every function with a contract and its harness, or `NONE`, as a table, Markdown or JSON ([docs](https://model-checking.github.io/kani/reference/list.html)). Kani autoharness gives each skipped function one reason ([docs](https://model-checking.github.io/kani/reference/experimental/autoharness.html)).
- `dafny audit` lists every assumption, and `--compare-report` fails if the list changed ([reference, 13.6.1.8](https://dafny.org/latest/DafnyRef/DafnyRef)).

Tag spelling: `@bend-ts` isn't a valid TSDoc tag, whose pattern is [`/^@[a-z][a-z0-9]*$/i`](https://github.com/microsoft/tsdoc/blob/main/tsdoc/src/parser/StringChecks.ts). Go directives match `//([a-z0-9]+):([a-z0-9]...)`, also with no hyphen ([doc comments](https://go.dev/doc/comment)). `@bend` and `//bend:prove` are valid.

Empty laws need their own check. Bend proves this one:

```python
law vacuous:
  for s: P.PaymentState
  for h: {0n == 1n : Nat}      # can never hold
  {P.step(s, P.Refund{}) == P.Failed{} : P.PaymentState}
```

If no sampled case meets a law's conditions, the build should fail. PROVE-TS.md plans that for host laws. Bend laws need it too.

## 8. Third-party and untranslatable code

- Verus uses `assume_specification[ std::mem::swap::<T> ]` for a function elsewhere, and rejects such assumptions in `--no-cheating` mode unless the item is marked trusted ([calls](https://verus-lang.github.io/verus/guide/calling-unverified-from-verified.html), [trust](https://verus-lang.github.io/verus/guide/tcb.html)).
- Prusti requires `#[trusted]` on external specs, and shows a wrong one proving `1 == 2` ([external](https://github.com/viperproject/prusti-dev/blob/master/docs/user-guide/src/verify/external.md), [trusted](https://github.com/viperproject/prusti-dev/blob/master/docs/user-guide/src/verify/trusted.md)).
- LemmaScript generates a `.guarded.ts` wrapper that checks preconditions at run time ([guard](https://github.com/midspiral/lemmascript-guard)).
- **Gradual verification** lets specs be partial: prove what you can, and insert run-time checks for the rest. Gradual C0 cut run-time cost by 11 to 34% against checking everything dynamically ([paper](https://arxiv.org/pdf/2210.02428)).

In Bend, using an unproven law is refused, and code that relies on `@unsafe` or a foreign import prints `SOME PROOFS FAIL`. Taking the function and the assumption as law parameters passes `--verdict`:

```python
def charge(round: Nat -> Nat, cents: Nat) -> Nat:
  round(cents)

law charge_keeps_zero:
  for -round: Nat -> Nat                  # the third-party function
  for h: {round(0n) == 0n : Nat}          # what we assume about it
  {charge(round, 0n) == 0n : Nat}
```

A function value can be used at most once in Bend, which limits this shape. In order of preference:

1. **Call the dependency outside**, and pass its result to the proven function. The boundary already checks the type.
2. **Translate it**, if it is pure and its source is readable.
3. **State the assumption in the law**, sample it against the real function, and print it in the report.

## 9. What developers accept

- **Barriers.** Nineteen participants, 12 new to Liquid Haskell and 7 experienced, gave nine barriers. They include an unclear divide between language and verifier, unhelpful errors, poor editor support and hard installation ([PLDI 2025](https://catarinagamboa.github.io/papers/pre_print_barriers_liquid_types.pdf)). Error messages quoted internal variables the developer never wrote. bend-ts must translate goals back to host names and lines.
- **Rewriting for the verifier.** Twelve participants had to change how they write code (same paper, section 4.2.1).
- **Short annotations are learnable.** In a 30-person LiquidJava study, everyone rated adding annotations 4 or 5 out of 5 for ease ([paper](https://arxiv.org/pdf/2110.05444)). The tasks were small.
- **Properties are used when they are obvious.** At Jane Street, developers "rarely go out of their way to write subtle specifications", the most popular form compares two implementations, and writing generators was seen as a distraction ([ICSE 2024](https://www.cis.upenn.edu/~bcpierce/papers/icse24-pbt-in-practice.pdf), OB4 and OB5). bend-ts should offer ready-made laws for round trips, invariants and "equals this simpler function".

I found no study of mainstream developers writing proofs in a dependently typed language. "Extremely easy" therefore rests on how many proofs bend-ts or an AI can finish without the developer. That is unproven.

## 10. Drift

- **Re-prove on every change.** s2n does this in CI ([paper](https://link.springer.com/chapter/10.1007/978-3-319-96142-2_26)). It is the real defence.
- **Regenerate and compare.** LemmaScript's CI "fails the build if any committed generated file is out of date" ([README](https://github.com/midspiral/LemmaScript)). Design A doesn't commit mirrors, so there is nothing to go stale.
- **Mark old proofs obsolete.** Why3 marks proof attempts whose goals changed "(obsolete)" ([manual](https://why3.org/doc/starting.html)).
- **Keep committed state readable.** SPARK's docs say session files make version control noisy ([team use](https://docs.adacore.com/spark2014-docs/html/ug/en/source/how_to_use_gnatprove_in_a_team.html)).

Two kinds of drift pass every proof: the law got weaker, or a law was deleted and its function is no longer a target. Design A is more exposed to the second, because laws select targets. The lock file should list each law's statement and targets, so both show up in review.

## What this means for bend-bridge

### Keep from S1

- `law(...)` and `eq` in the host language, sampled against the original first, with a seed.
- The language-neutral IR in core, and refusals that say where, why and the fix.
- Comparing the original with the checked version.
- A lock file, without committed mirrors.

### Change in S1

1. **Select by law.** Drop the per-function tag as a requirement. Keep `@bend` as an optional "must have a law", for a function or a file.
2. **Swap instead of re-importing.** Replace `payments.proven.ts` as the public import with a load and bundle plugin. T9's route check becomes a check that the swap was applied.
3. **Let laws and proofs import host files.** Stage them with rewritten imports. This replaces pasting proofs under statements in `emitLawsEntry` (`packages/core/src/emit-translation.ts`), because Bend already accepts a proof of another file's law.
4. **Accept `.laws.bend` in the first slice.** Items 3 and 4 are the same work.
5. **Ask for a proof last.** Try `{==}` and the recipes first. If they fail, print the stub and the file to put it in.
6. **Add `law(fn, holds)`**, so parameter types are never repeated.
7. **Hide the mirror.** Put it in a cache folder, with `file:line` comments for anyone who looks.

### Then, in order

1. The `Law` record, and a report per function: `proved`, `sampled`, `no law`, `helper`, `assumed`, `refused (reason)`.
2. `implies`, with a failure when no case meets the condition.
3. File and library `require`, then generated `Op` and `run`, then interface laws.
4. bend-go, once question 1 below is settled.

### Corrections to current docs

- **S1, steps 5 and 7, and PROVE-TS.md, step 6** route production through a new import path. That conflicts with the no-double-writing requirement.
- **S1, step 4** fails a tagged target with no law. If laws select, that applies only where `@bend` or `require` asks for it.
- **PROVE-TS.md** says "today's gate reads one file". That is a limit of bend-ts. Bend proves laws across files.
- **DESIGN.md** says "Constructor names share one global namespace." On 2.0.41 two modules can both declare `Paid`. Clashes with Base are still refused.
- **DESIGN.md** ("Limits of proving your TS function", and the workflow) has the developer write the function in Bend. The requirement rules that out as the main path.
- **DESIGN.md** and the earlier research name Bend 2.0.40. The installed version is 2.0.41.

## Open questions

1. **How does Go run the checked code?** DESIGN.md says Bend's JS module is the only supported way to call it from another language. The choices are Go printed from the IR (a new trusted printer), Bend's C output through cgo, or leaving the original running and comparing it with the mirror. This decides what bend-go may claim.
2. Does the swap work in Vite, webpack, esbuild and Node, with source maps and stack traces intact? I tested only Bun, on a toy.
3. Is it acceptable that `bun app.ts` without the preload runs the original? A `bunfig.toml` preload may be enough for Bun projects.
4. Would the Bend team accept an import hook, so plain `bend` and its editor tools can read `./payments.ts`?
5. How many everyday laws can bend-ts prove without help?
6. Can bend-ts make small deliberate mistakes in a target and check that some law fails? That would measure whether laws say enough. I didn't research it.

### Not verified

- The HACL\* CCS 2017 paper (download refused); claims rest on the README.
- Event-B: its refinement pages didn't load, so it is left out.
- Nagini: I read one example, which writes `Requires(...)` and `Ensures(...)` as calls inside Python functions ([file](https://github.com/marcoeilers/nagini/blob/master/tests/functional/verification/examples/parkinson_recell.py)).
- `bend2-lsp`: described from its README. I didn't run it.
- The real translator: every mirror here was written by hand.

## Sources

Links beside each claim are the main sources. Also used: [LemmaScript](https://github.com/midspiral/LemmaScript), [Refined TypeScript](https://arxiv.org/abs/1604.02480), [icontract](https://github.com/Parquery/icontract), [Flux extern specs](https://flux-rs.github.io/flux/), [Aeneas](https://github.com/AeneasVerif/aeneas), [ACSL](https://www.frama-c.com/html/acsl.html), [Liquid Haskell](https://ucsd-progsys.github.io/liquidhaskell/specifications/), [Cedar](https://arxiv.org/pdf/2407.01688), [Bun plugins](https://bun.sh/docs/runtime/plugins), [Bend demos](https://github.com/bendlang/bend/tree/main/demos).
