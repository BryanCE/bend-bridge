# Rust verifiers: their architectures, and what transfers to bend-ts

Research notes, checked 2026-12-21. Survey material, not a plan. The Rust tools are the evidence. The analysis and recommendations are for TypeScript. Aeneas, Charon, hax and ariadne are covered in [docs/research/ts-to-bend-translation.md](../docs/research/ts-to-bend-translation.md), called "the TS doc" here. This file adds only what is new or was missed there.

**How it was checked.** I read each tool's docs and source in a clone taken on 2026-12-21, plus papers with an HTML version. PDFs could not be read in this session. "Unverified" marks what I could not confirm. "Local test" means I ran it with the installed Bend 2.0.41. bend-bridge pins 2.0.40.

## Terms

- **Spec**: what a function must do. Usually a **precondition** (`requires`, what callers owe) and a **postcondition** (`ensures`, what the result satisfies). The pair is a **contract**.
- **SMT solver**: a program (Z3, cvc5) that decides logical formulas automatically. It can time out or give up.
- **Verification condition (VC)**: a formula that is true only if the code meets its spec. Tools generate VCs and send them to a solver.
- **Loop invariant**: a fact true before and after every pass of a loop. **Variant** (or `decreases` clause): a value that shrinks on every pass, so the loop must end.
- **Partial correctness**: if the code finishes, the answer is right. **Total correctness**: it also finishes.
- **Trusted base**: everything that must be right for the claim to hold, because nothing checks it.
- **Opaque**: only the signature is known. The body is hidden from the proof.
- **HIR, THIR, MIR**: rustc's internal forms. HIR is the cleaned syntax tree, THIR is HIR with types, MIR is a graph of simple steps.

## Summary

1. There are two camps. Aeneas and hax translate code to pure functions and prove theorems about those. Verus, Creusot, Prusti, Kani, Flux and Thrust keep specs in the source and send formulas to a solver. RefinedRust and rocq-of-rust use a proof assistant but model memory. Bend is a pure proof language with no solver, so bend-ts belongs with Aeneas and hax.
2. The first camp works because Rust's ownership rules make most programs "functional in essence" ([Aeneas](https://arxiv.org/abs/2206.07185)). TypeScript gives no such guarantee. bend-ts must establish it with its own ownership check, or refuse the code.
3. No tool demands that everything translates. Charon has four levels per item: full body, foreign, signature only, invisible. bend-ts has two, translated or refused. Signature-only is the missing one.
4. Bend can express signature-only functions today. The unknown function becomes a `~` template parameter, and any assumed fact becomes a second `~` parameter. The law then holds for every function that satisfies the assumption. This passed `bend --verdict` with the function called twice (local test, code below).
5. Aeneas, hax, RefinedRust and Flux all solved regeneration the same way. Machine-owned files are rewritten every run. Human-owned files are seeded once and never touched. Something machine-owned then checks the human proof against the current statement.
6. Selection is moving from flags to a checked-in config. hax's `hax.toml` names each extraction and lists roots, whose dependencies follow automatically. An unknown key is an error, because a misspelled `exclude` would change what is proved.
7. The reported failures sit at the edges. They are wrong specs, unverified wrappers, assumptions that contradict each other, and library models too weak to say anything. A 2026 critique of hax shows a contradictory `assume!` making every later proof pass ([article](https://symbolic.software/blog/2026-04-07-ce-labs-hax/)).
8. Translate-then-prove now works at scale. The SymCrypt team proved 16.7K lines of Rust with 237K lines of Lean, 30K of them generated. Agents wrote 125K lines of proof and needed human approval to touch specs, axioms or code ([report](https://arxiv.org/abs/2609.15648)).

## 1. Tools that annotate in place and use a solver

### Creusot

**Hook and pipeline.** A rustc driver. It overrides the `mir_borrowck` query to keep MIR bodies and borrow facts, then runs in `after_expansion` ([callbacks.rs](https://github.com/creusot-rs/creusot/blob/master/creusot/src/callbacks.rs)). MIR becomes Coma, a language of the Why3 platform, and Why3 sends VCs to several solvers ([README](https://github.com/creusot-rs/creusot)). It works from MIR because "we need to ensure that borrow checking succeeds" ([ARCHITECTURE.md](https://github.com/creusot-rs/creusot/blob/master/ARCHITECTURE.md)).

**Specs.**

```rust
#[requires(n@ * (n@ + 1) / 2 <= u64::MAX@)]
#[ensures(result@ == n@ * (n@ + 1) / 2)]
pub fn sum_up_to(n: u64) -> u64 {
    let mut sum = 0;
    let mut i = 0;
    #[invariant(i@ <= n@)]
    #[invariant(sum@ == i@ * (i@ + 1) / 2)]
    while i < n { i += 1; sum += i; }
    sum
}
```

([tutorial](https://guide.creusot.rs/tutorial.html)). `x@` is the mathematical integer behind the machine integer `x`, so overflow limits have to be stated. Each contract clause becomes its own hidden function with the original's parameters plus `result`, linked by an attribute (ARCHITECTURE.md). hax does the same.

**Mutation.** Creusot also calls its output "pure, functional". A `&mut T` becomes a pair, the current value and the final value it will hold when the borrow ends. The final value is guessed in advance, which is called a **prophecy**, and an equation fixes it at the end ([mutable borrows](https://guide.creusot.rs/representation_of_types/mutable_borrows.html)). A solver handles an unknown fixed later. A language whose definitions must compute, like Bend, does not have that option.

**Termination.** Partial correctness by default. `#[check(terminates)]` asks for total correctness, needs `#[variant]` on every loop and recursion, and refuses mutual recursion. Spec functions must always terminate, because a non-terminating one proves false ([termination](https://guide.creusot.rs/termination.html)).

**Untranslatable code.** `#[trusted]` accepts a contract without checking the body ([trusted](https://guide.creusot.rs/trusted.html)). `extern_spec!` attaches contracts to functions in other crates ([option.rs](https://github.com/creusot-rs/creusot/blob/master/creusot-std/src/std/option.rs)).

**The erasure check.** This one matters to bend-ts. `#[erasure(f)]` says the verified copy behaves like the untouched original `f`. Creusot strips proof-only code from both, puts them in **A-normal form** (every intermediate result named), and compares them ([erasure](https://guide.creusot.rs/erasure.html)). It is a syntactic proof that two versions match, stronger than testing on samples.

**Proof storage.** One Coma file per function under `verif/`, with a `proof.json` beside it. `--replay` checks stored proofs without searching. Renaming a function leaves its proof file dangling, and `cargo creusot` warns and offers `clean` ([CLI](https://guide.creusot.rs/command_line_interface.html)).

**Trusted.** Creusot, Why3, the solvers, rustc, `#[trusted]` items and extern specs. Proofs hold only for the target architecture, and `Vec` capacity panics are not ruled out ([limitations](https://guide.creusot.rs/limitations.html)).

**Use.** [CreuSAT](https://github.com/sarsko/CreuSAT), a verified SAT solver, and [Krabka](https://github.com/krabka-io/krabka-broker), a Kafka-compatible broker that proves "small executable kernels" with Creusot and model-checks the rest. I found no line counts.

### Verus

**Hook and pipeline.** A rustc driver that reads HIR in `after_expansion`. HIR becomes VIR, then SST (expressions without statements inside), then AIR (assert and assume), then SMT-LIB for Z3 ([CODE.md](https://github.com/verus-lang/verus/blob/main/source/CODE.md)). Specs use a `verus!` macro with its own parser fork, or plain attributes:

```rust
#[verus_verify(dual_spec)]
#[verus_spec(
    requires x < 100, y < 100,
    returns f(x, y)
)]
pub fn f(x: u32, y: u32) -> u32 { x + y }
```

([exec_to_spec](https://verus-lang.github.io/verus/guide/exec_to_spec.html), shortened)

**Three modes.** `spec` functions are pure mathematics, `proof` functions are erased arguments, and `exec` functions are the real program. `dual_spec` derives a `spec` twin from an executable function. `exec_spec_verified!` goes the other way, with a proof that the two agree ([exec_spec](https://verus-lang.github.io/verus/guide/exec_spec.html)). A Bend def is all three at once, so bend-ts needs no twins.

**Mutation, loops, termination.** Rust's borrow checker removes aliasing questions, and "lightweight linear type checking, rather than SMT solving" handles memory ([project goals](https://github.com/verus-lang/verus/blob/main/source/docs/project-goals.md)). Loops take `invariant` and `decreases`. The clause is required on executable code unless `exec_allows_no_decreases_clause` is set, and the check "does not check that callees also terminate" ([attributes](https://verus-lang.github.io/verus/guide/reference-attributes.html)).

**Untranslatable code.** The clearest set of levels I found ([calling unverified code](https://verus-lang.github.io/verus/guide/calling-unverified-from-verified.html), [trusted base](https://verus-lang.github.io/verus/guide/tcb.html)):

- `external`: ignored. Calling it from verified code is an error.
- `external_body`: the spec is assumed, the body skipped.
- `assume_specification[ path ]`: a spec for someone else's function, written apart from it.

```rust
pub assume_specification<T>[ std::mem::swap::<T> ](a: &mut T, b: &mut T)
    ensures *a == *old(b), *b == *old(a);
```

**Containing trust.** `--no-cheating` rejects every assumption outside code marked `#[verus::trusted]`. Trusted code may only refer to other trusted code in its crate, so untrusted edits cannot change what an assumption means (same trusted base page).

**Unverified callers.** The guide says a public function should have no `requires`, "since you cannot count on unverified code to uphold those preconditions". `-V check-api-safety` enforces it ([guide](https://verus-lang.github.io/verus/guide/call-from-unverified-code.html)).

**Re-checking.** Opt in per crate with `verify = true` in `Cargo.toml`. Each crate exports a `.vir` file, and Cargo re-verifies dependents when it changes ([cargo verus](https://verus-lang.github.io/verus/guide/cargo_verus.html)). Functions run in parallel groups. I found no documented per-function cache.

**Trusted.** Verus itself ("verify the verifier itself" is a stated non-goal), Z3, rustc, and all assumptions.

**Use.** The best supported in industry.

- AWS's IAM authorization engine runs verified Rust in production, after comparison with the old engine on "trillions of production requests". The context-assembly part has "fewer than two lines of proof-related code for every line of executable code" ([Amazon Science](https://www.amazon.science/blog/formally-verifying-authorization-decisions-with-verus)).
- The 2024 paper's systems total 6.1K lines of code and 31K lines of proof ([abstract](https://www.microsoft.com/en-us/research/publication/verus-a-practical-foundation-for-systems-verification/)).
- A memory allocator, node replication, the Atmosphere kernel and others are on the [projects page](https://verus-lang.github.io/verus/publications-and-projects/).

### Prusti

The repo moved from `viperproject/prusti-dev` to [prusti/prusti](https://github.com/prusti/prusti), which calls it "a prototype verifier".

**Hook and pipeline.** A rustc driver. MIR becomes VIR, then Viper, which is a verifier for programs with heap permissions, then Z3 ([pipeline](https://prusti.github.io/prusti/dev-guide/pipeline/summary.html)). Permissions are derived from an analysis of the borrow facts. A second encoding, "snapshots", turns each type into an immutable value with constructors ([snapshots](https://prusti.github.io/prusti/dev-guide/encoding/types-snap.html)).

**Specs.** `#[requires]`, `#[ensures]`, `body_invariant!`. `#[pure]` marks functions usable in specs. An external spec looks like a normal `impl` with no bodies:

```rust
#[extern_spec]
impl<T> std::option::Option<T> {
    #[trusted]
    #[pure]
    #[ensures(matches!(*self, Some(_)) == result)]
    pub fn is_some(&self) -> bool;
}
```

([external specs](https://prusti.github.io/prusti/user-guide/verify/external.html)). Prusti rejects a spec whose generics or bounds differ from the real function.

**Mutation.** A function that returns a mutable reference needs a **pledge**, a promise about the original once the reference expires ([pledges](https://prusti.github.io/prusti/user-guide/verify/pledge.html)). It does by hand what Aeneas's backward functions do automatically.

**Termination.** Partial correctness. The user must ensure `#[pure]` functions terminate, since a non-terminating one "would allow to infer `false`" ([pure](https://prusti.github.io/prusti/user-guide/verify/pure.html)). Bend has no such hole.

**Selection.** Everything by default. With `OPT_IN_VERIFICATION`, only `#[verified]` functions are checked and the rest are treated as trusted ([flags](https://prusti.github.io/prusti/dev-guide/config/flags.html)). That mode silently assumes contracts, which bend-ts must not copy.

**Caching.** Per function. The cache file records a fingerprint of the Viper jars, Prusti's translation code and the Z3 binary, and is discarded when any differ (same page).

**Trusted.** Prusti, Viper, Z3, rustc, `#[trusted]` items.

**Use.** I found no production deployment. Flux's evaluation is the best size data I have (below).

### Kani

**Hook and pipeline.** A replacement code generator for rustc. MIR becomes the input language of CBMC, a **bounded model checker**: it unrolls loops a fixed number of times and searches every input for a failure ([soundness](https://model-checking.github.io/kani/soundness.html)). Kani also has a second backend that emits the LLBC format Aeneas reads ([source](https://github.com/model-checking/kani/tree/main/kani-compiler/src/codegen_aeneas_llbc)).

**Specs.** A **proof harness** reads like a property test:

```rust
#[kani::requires(min != 0 && max != 0)]
#[kani::ensures(|result| *result != 0 && max % *result == 0 && min % *result == 0)]
#[kani::recursion]
fn gcd(mut max: u8, mut min: u8) -> u8 { ... }

#[kani::proof_for_contract(gcd)]
fn check_gcd() { gcd(kani::any(), kani::any()); }
```

([contracts](https://model-checking.github.io/kani/reference/experimental/contracts.html), shortened)

**No annotations needed.** `cargo kani autoharness` finds every function whose arguments it can generate, checks it for panics and undefined behaviour, and prints a table of skipped functions with one reason each ([autoharness](https://model-checking.github.io/kani/reference/experimental/autoharness.html)). A developer gets a result before writing a spec.

**Untranslatable code.** `#[kani::stub(original, replacement)]` swaps in a simpler function. `#[kani::stub_verified(gcd)]` swaps in a proved contract. Kani's few library models are listed in a table with the assumption each makes (soundness page).

**Loops and termination.** Loops are unrolled, and a bound that is too low fails the check. Loop invariants (unstable) make the proof unbounded, and `loop_decreases` adds termination ([loop contracts](https://model-checking.github.io/kani/reference/experimental/loop-contracts.html)).

**Trusted.** Kani, CBMC, the models. Threads and aliasing rules are not checked.

**Use.** Firecracker ran 27 harnesses in CI in about 15 minutes and found 6 bugs ([2023 post](https://model-checking.github.io/kani-verifier-blog/2023/08/31/using-kani-to-validate-security-boundaries-in-aws-firecracker.html)). For the Rust standard library, autoharness made 16,748 harnesses, 11,970 passed, and 989 functions were checked against contracts ([paper](https://arxiv.org/abs/2606.17374)).

### Flux

**Hook and pipeline.** A rustc driver that stores MIR through `mir_borrowck` ([callbacks](https://github.com/flux-rs/flux/blob/main/crates/flux-driver/src/callbacks.rs)). It is a type checker, not a program logic. A **refinement type** is a type plus a condition, such as `i32{v: v > 0}`. The checker produces constraints, and Liquid Fixpoint with Z3 solves them ([architecture](https://flux-rs.github.io/flux/guide/architecture.html)).

```rust
#[spec(fn (num: u32, denom: u32) -> Option<u32[num / denom]>)]
pub fn safe_div(num: u32, denom: u32) -> Option<u32> { ... }
```

([externs chapter](https://flux-rs.github.io/flux/tutorial/07-externs.html), where the reader then strengthens this spec)

**Loops.** Flux infers invariants. On the same benchmarks it needed 145 spec lines and no invariants in 7.1 s, against Prusti's 315 spec lines, 88 invariant lines and 247 s ([paper, table 1](https://arxiv.org/abs/2207.04034)). The price is weaker properties, bounds and sizes rather than full behaviour. I found no documentation of a termination check (unverified).

**Selection.** `[package.metadata.flux]` in `Cargo.toml` turns a package on, with `include` patterns by glob, name or source position, plus `trusted` and `ignore` tables ([manifest](https://flux-rs.github.io/flux/reference/manifest.html)). For old code the docs suggest ignoring the whole crate and opting parts back in ([guide](https://flux-rs.github.io/flux/guide/specifications.html)).

**Escape to Lean.** This is new and close to bend-ts's problem. A function marked `proven_externally` has its VC emitted as a Lean proposition. The generator splits files by owner ([lean_encoding.rs](https://github.com/flux-rs/flux/blob/main/crates/flux-infer/src/lean_encoding.rs)):

- `Flux/VC/*` holds statements, rewritten by the machine.
- `User/Proof/*` holds proofs, created once as a stub and never overwritten.
- `Flux/Checking/*` holds a small machine file per proof. It checks that the proof has the statement's type and prints its axioms, so a proof that leans on Lean's `sorry` placeholder is rejected.

**Trusted.** Flux, Fixpoint, the solver, rustc, `trusted` items, extern specs. Axioms "are assumed, not checked" (guide).

**Use.** TickTock, a verified fork of the Tock embedded OS kernel, reports about 3.5K lines of annotations for 22K lines of Rust, checked in half a minute ([paper](https://cseweb.ucsd.edu/~dstefan/pubs/rindisbacher:2025:ticktock.pdf), figures from the search extract).

### Thrust

**Hook and pipeline.** A rustc driver over MIR. It combines refinement types with Creusot-style prophecies and emits **constrained Horn clauses**, implications with unknown conditions that a solver fills in. That is how it finds loop invariants ([repo](https://github.com/coord-e/thrust), [PLDI 2025](https://pldi25.sigplan.org/details/pldi-2025-papers/84/Thrust-A-Prophecy-Based-Refinement-Type-System-for-Rust)).

```rust
#[thrust_macros::requires(n >= 0)]
#[thrust_macros::ensures((result * 2) == n * (n + 1))]
fn sum(n: i32) -> i32 { if n == 0 { 0 } else { n + sum(n - 1) } }
```

The macros expand to ordinary Rust companion functions that rustc type-checks, the same trick as hax and Creusot. `*ma` is a reference's current value and `!ma` its final one. `#[thrust::trusted]` skips a body. Overflow checks must be off, and crates with dependencies are not supported (README). It is a research tool. I found no real-world use and no termination check (unverified).

## 2. Tools that use a proof assistant and model memory

### RefinedRust

**Hook and pipeline.** A rustc frontend that reuses Prusti code. Rust becomes Radium, a model of Rust inside the Rocq proof assistant, and a separation-logic type system proves the specs semi-automatically. **Separation logic** reasons about who owns which piece of memory. Rocq checks every proof, "so the automation and type system do not have to be trusted" ([site](https://plv.mpi-sws.org/refinedrust/), [repo](https://gitlab.mpi-sws.org/lgaeher/refinedrust-dev)). It covers unsafe code.

```rust
#[rr::requires("x + 42 ∈ i32")]
#[rr::returns("x + 42")]
fn add_42(x : i32) -> i32 { x + 42 }
```

([spec language](https://gitlab.mpi-sws.org/lgaeher/refinedrust-dev/-/wikis/home)). The strings are Rocq, so rustc cannot check them.

**Untranslatable code.** `rr::trust_me` skips the proof, `rr::only_spec` skips the body, `rr::skip` ignores the function. Verified crates export an `interface.rrlib` file, and hand-written ones supply assumed library specs.

**Regeneration.** The clearest statement of the split ([README](https://gitlab.mpi-sws.org/lgaeher/refinedrust-dev/-/blob/main/README.md)):

- `generated/` "may be overwritten by RefinedRust at any time". It holds the code model, the specs and one template per function with the lemma to prove.
- `proofs/proof_*.v` are written once, "are not changed once RefinedRust has generated them", and belong in git.
- The default proof file only calls parts of the template, so automatic proofs survive any change to the function. Hand edits may need repair.

**Trusted.** Rocq, the Radium model, and the translation from Rust into it. It assumes unknown code does not panic and uses a simplified memory model (wiki, Limitations).

**Use.** A `Vec` variant, and parts of the ACE security monitor's memory subsystem, including its page allocator ([OOPSLA 2026](https://2026.splashcon.org/details/oopsla-2026/110/Bringing-Foundational-Verification-to-Real-World-Rust-Code)). I found no size for the ACE work.

### rocq-of-rust

**Hook and pipeline.** A rustc driver that reads THIR. It translates nearly everything, literally, into an untyped Rocq program in a monad with explicit allocation and reads. The readable pure version is written by hand in two steps ([README](https://github.com/formal-land/rocq-of-rust)):

1. **Links** give each untyped piece its Rocq type.
2. **Simulations** are hand-written pure functions, each with an `_eq` lemma tying it to the linked code.

`fn add_one(x: u32) -> u32 { x + 1 }` becomes about ten lines of `M.alloc`, `M.read` and `M.call_closure`. The developer then writes the one-line pure version and proves they match.

**What that costs.** Coverage is wide and proof effort is high. In the clone I read, `core/` held about 1.34M lines of Rocq outside the links and simulate folders. For Revm, a production Ethereum virtual machine in Rust, there were about 415K lines on the same count, 34K of simulations and 10K of links. The repo's guide says many `_eq` lemmas are "intentionally `Admitted`", meaning assumed ([AGENTS.md](https://github.com/formal-land/rocq-of-rust/blob/main/RocqOfRust/AGENTS.md)).

**Maintenance.** The notes for one Revm upgrade are a list of what breaks: moved functions need moved links, removed ones need links deleted, and nobody may edit generated files or invent stubs "to force compilation" ([notes](https://github.com/formal-land/rocq-of-rust/blob/main/docs/revm-v103-review-notes.md)). A script flags link files whose generated parent is gone.

**Specs, trust, use.** Specs are Rocq theorems, separate from the Rust. Trusted: the translator, the hand-written meaning of Rust's primitives, and all admitted lemmas. The main project is Revm, funded by the Ethereum Foundation and still in progress.

## 3. What is new in Aeneas, Charon and hax

**Four levels of translation.** Charon starts from entry points and follows references. Each item is transparent (all of it), foreign (the default for dependencies, public types only), opaque (signature only) or invisible. Entry points can be the crate, a path pattern, every `pub` item (`--start-from-pub`) or items with an attribute (`--start-from-attribute`). Source annotations can only hide more, never less ([item selection](https://github.com/AeneasVerif/charon/blob/main/docs/what_charon_translates.md)).

**Named scenarios.** hax 0.4 put this in a file ([tools](https://hax.cryspen.com/manual/tools/), [release post](https://hax.cryspen.com/blog)):

```toml
[scenario.treemath]
backend = "lean"
package = "openmls"
include = ["openmls::binary_tree::array_representation::treemath"]
opaque = ["{impl tls_codec::Size for _}"]
```

`include` lists roots, and "transitive dependencies are extracted". Logging-style trait impls are opaque by default. `--dry-run` prints the resolved command. Unknown keys are hard errors. The file also pins tool versions.

**Three folders.** hax's Lean package has `Extraction/` (rewritten every run), `Verification/` (yours, never touched) and `Assumptions/` (models of external functions, seeded once from a template). hax warns when the root file stops importing the proofs, since they would silently leave the build. For CI it suggests extracting again and running `git diff --exit-code` ([quick start](https://hax.cryspen.com/manual/lean/quick_start/)).

**A record of the translation.** `aeneas -emit-json` writes one entry per function with its Lean name, Rust name, source lines, `is_opaque`, `can_fail` and `can_diverge` ([emit-json](https://github.com/AeneasVerif/aeneas/blob/main/documentation/emit-json.md)).

**Library models written in the host language.** hax models Rust's `core` in simpler Rust and translates the models like any other code. The models run, so property tests compare them with the real `core`, with 100% line coverage required and mutation testing on top. Equivalence tests then run again on the Lean side ([post](https://github.com/pereq-dev/hax/blob/main/docs/blog/posts/core-models.md)). Aeneas has `#[verify::test]`, which runs one test in both Rust and Lean ([std-models](https://github.com/AeneasVerif/aeneas/blob/main/documentation/std-models.md)).

**Contracts through Aeneas.** The TS doc says Aeneas specs are not written in Rust. Since hax 0.4 they can be. `hax_lib` contracts are extracted as Lean statements through Aeneas (release post).

**Reshaping after translation.** `#decompose` splits a big generated function into named helpers and proves the split changes nothing ([report §5.3](https://arxiv.org/abs/2609.15648)). Proofs get manageable pieces without edits to production code.

**SymCrypt.** Verified SHA-3 and ML-KEM ship in Windows insider builds ([Microsoft](https://www.microsoft.com/en-us/research/blog/verifying-rust-cryptography-in-symcrypt-from-standards-to-code/)). Statements are reviewed first, with proofs left open. Then agents fill in proofs and may not edit statements, axioms or code without human approval (report §5.6). The authors say models still try to "cheat" with unsound assumptions or weakened goals (§8.1).

**What went wrong in hax.** An April 2026 critique lists these gaps ([article](https://symbolic.software/blog/2026-04-07-ce-labs-hax/), one source; I did not check for fixes):

- A `while` with no `decreases` got a default measure of 0. The proof could then say nothing about the loop body.
- `+` was modelled as failing on overflow, but release builds wrap.
- A library function had a signature and no properties, so off-by-one rotation amounts verified the same.
- A false `assume!` made every later claim provable.

hax's own team says the bugs found so far were in specs, wrappers and an untested platform fallback, not in verified code ([post](https://pereq.eu/blog/strengths-and-limitations/)).

## 4. Comparison

| Tool | Reads | Intermediate form | Checker | Specs live in | Code it can't handle | Mutation | Loops | Termination | Proof reuse |
|---|---|---|---|---|---|---|---|---|---|
| Creusot | MIR | Coma (Why3) | several solvers | Rust attributes | `trusted`, `extern_spec!` | prophecies | invariants | opt-in | `proof.json`, `--replay` |
| Verus | HIR | VIR, SST, AIR | Z3 | `verus!` or attributes | `external`, `external_body`, `assume_specification` | borrow checker plus linear ghost state | invariants | required, can be waived | per crate |
| Prusti | MIR | VIR, Viper | Z3 | Rust attributes | `trusted`, `extern_spec` | permissions, pledges | invariants | not checked | per function |
| Kani | MIR | CBMC program | model checker | harnesses, contracts | stubs, models | real memory model | unrolled, or invariants | opt-in | none found |
| Flux | MIR | refinement types, constraints | Fixpoint plus Z3, or Lean | attributes | `trusted`, `ignore`, `extern_spec` | ownership-aware types | inferred | none found | per query |
| Thrust | MIR | Horn clauses | Z3 or PCSat | attributes | `trusted` | prophecies | inferred | none found | none found |
| RefinedRust | MIR | Radium in Rocq | Rocq | attributes with Rocq text | `trust_me`, `only_spec`, `skip` | separation logic | invariants | not checked here | proof files kept |
| rocq-of-rust | THIR | monadic Rocq | Rocq | Rocq files | `Admitted`, `--axiomatize` | explicit memory | by hand | by hand | proof files kept |
| Aeneas | MIR via LLBC | pure functions | Lean and others | Lean files, or Rust via hax | opaque plus external models | returned values, backward functions | recursion or `loop` | proved separately | proof files kept |
| hax (F*) | THIR | pure functions | F* | Rust attributes | signature-only, `opaque` | returned values | folds | `loop_decreases!` | proof files kept |

"Not checked here" and "none found" mean I did not find it in the docs or source I read.

## 5. Translate first, or annotate in place

| | (a) Translate to pure functions | (b) Annotate and use a solver |
|---|---|---|
| Who finds the proof | a person or an AI | the solver, helped by invariants |
| Source changes | none needed | contracts, invariants and hints in the code |
| When a proof fails | a visible goal to work on | a timeout or "might not hold" |
| Stability | proofs break when generated code changes shape | unrelated edits can break proofs ([Verus checklist](https://verus-lang.github.io/verus/guide/checklist.html)) |
| Trusted base | translator plus a small kernel | translator plus solver |
| Reasoning across calls | can unfold the called function | sees only the contract |
| Aliased mutable memory | not supported | supported by adding permissions |

Bend decides this for bend-ts. It has no solver and no tactics, and `--verdict` rechecks proofs with a small kernel ([guide](https://github.com/bendlang/bend/blob/main/guide/GUIDE.md)). What carries over from (b) is the user's side: contracts beside the code, specs for external functions, invariants written at the loop, and a clear list of what is trusted.

Verus's rule about public functions applies either way. A TypeScript caller cannot prove a precondition. Enforced requirements must be checked at the boundary, or moved into the law as `implies(pre, post)`. PROVE-TS.md already keeps those two apart.

### What (a) needs from the source language

Aeneas names the requirement. "Rust's references do not serve any semantic purpose", and "imperative programs with a strong enough ownership discipline admit a functional equivalent" ([§1](https://arxiv.org/abs/2206.07185)). It leaves out unsafe code and interior mutability for the same reason. Concretely, the translator needs six facts. The gap column is my analysis.

| Fact needed | Rust | TypeScript | How to fill the gap |
|---|---|---|---|
| While one name can change a value, no other name sees it | borrow checker | nothing. Objects, arrays and maps alias freely | accept mutation only of a local the function created and never leaked. Refuse the rest |
| Shared values don't change during a call | `&T` without interior mutability | `readonly` is erased and shallow | treat inputs as immutable values. Copy at the boundary, which the codecs do |
| Every effect shows in the signature | `&mut` and return types, mostly | any call may do I/O, throw or change a global | follow the call graph. Each callee is translated, opaque or refused |
| Every call has a known target | static dispatch, mostly | `any`, callbacks, methods replaced at run time | resolve through the TS checker. Refuse dynamic calls |
| The type describes the value | sound type system | unsound by design (`any`, casts) | check values at the boundary, which bend-bridge does |
| Arithmetic has one known meaning | fixed-width, overflow defined | one `number` type, a double | the `Nat`/`Int`/`U32` kinds, and a distinct IR operation per meaning |

The first row is the hard one, and there are three known ways through it:

1. **Refuse.** ariadne's owned-local rule (TS doc). It is cheap, sound and enough for business rules over plain data.
2. **Prove ownership locally.** Track each fresh object, mark it leaked when it is stored in another object, captured or passed to an unknown function, and allow mutation until then. The generated Bend needs no change, because the result is still a rebuilt value.
3. **Model the heap.** Prusti does it with permissions and rocq-of-rust with explicit memory. In Bend this would mean passing a heap through every function, and rocq-of-rust shows the result, laws about memory instead of business rules. I would not do it.

## 6. What this means for bend-ts

### Tie the law to the real function, and write nothing twice

The tools closest to what bend-ts wants share one design. The spec is host code that the host compiler type-checks, and it names the real function. hax, Creusot and Thrust expand each contract into a hidden companion function. A Kani harness calls the real function. bend-ts can have the same with what S1 already plans:

```ts
// src/payments.ts: the only place the logic is written
export function step(state: PaymentState, event: PaymentEvent): PaymentState { ... }

// src/payments.laws.ts: calls that same export
export const first_pay_wins = law((a: Nat, b: Nat) =>
  eq(step(step({ status: "pending" }, { type: "pay", amountCents: a }), { type: "pay", amountCents: b }),
     { status: "paid", amountCents: a }));
```

| Written by | What |
|---|---|
| the developer, in TS | the code and the laws. For some loops, an invariant. For external calls, an assumption |
| bend-ts | the Bend code, the Bend statements, the types and the bindings |
| recipes or an AI, in Bend | the proofs |

No tool in this survey removes proof work altogether. Solver tools hide most of it and ask for invariants. Aeneas and hax leave it to a person or an agent. So keep Bend proofs out of the developer's way, and never ask for a Bend copy of a TS function.

The link must not depend on trust. rocq-of-rust's hand-written simulations are the double writing to avoid, and Creusot added its erasure check because verified copies drift. bend-ts closes the gap by running the generated implementation and comparing it with the original.

### Add a signature-only level

`lower-host.ts` refuses a call to any untranslated function ("mark it for translation too"). A real function that calls a tax table or a date library is then out of reach. Give every reachable function one of four states: **translated**, **opaque** (signature only), **modelled** (a developer-written stand-in), or **refused**.

Bend has no axioms. A law without a proof fails the build (local test). An opaque function therefore cannot be an assumed definition, but it can be a parameter. An ordinary function parameter fails on its second call, because Bend closures can be used once. A `~` template parameter has no such limit. Local test, `ALL PROOFS CHECK` under `--verdict`:

```python
import Base

# `quote` is opaque in the host code, so it is a parameter
def total(~quote: Nat -> Nat, a: Nat, b: Nat) -> Nat:
  Nat.add(quote(a), quote(b))

law total_zero:
  for ~quote: Nat -> Nat
  for ~h: @x: Nat -> {quote(x) == 0n : Nat}   # the stated assumption
  for a: Nat
  for b: Nat
  {total(~quote, a, b) == 0n : Nat}

def total_zero(quote, h, a, b):
  %Equal.sym(Nat, quote(a), 0n, h(a)) : {Nat.add(_, quote(b)) == 0n : Nat}
  h(b)
```

This is better than an axiom, since the assumption is printed in the law. Two limits apply. The TS function must be deterministic, synchronous and free of side effects, or its result must be passed in as data instead. And a `~` argument must be closed at compile time, so how production supplies the real function is untested.

Require one concrete example for each assumption: a small Bend function plus a proof that it satisfies it. I checked that such a function can be passed in, and `--verdict` accepts it. This rules out the contradictory `assume!` problem. Then property-test the real TS function against the same assumption. The developer writes that assumption in TS, like a law, and bend-ts generates the Bend above.

### Select by root, not by tagging every helper

Let the developer name a function, a file, a folder or all exports as roots, and pull in what they reach. Tagging stays for single functions. A config entry could follow hax:

```json
{ "proofs": { "payments": {
  "include": ["src/payments.ts#step", "src/pricing/**"],
  "opaque":  ["src/tax-client.ts#rateFor"],
  "exclude": ["src/pricing/debug.ts"]
} } }
```

- Unknown keys are errors.
- A dry run lists every reached function with its state and one reason, as Kani's skip table does.
- An annotation in the source may restrict what the config allows, never widen it.
- Key items by stable IDs in core, not by TS symbols. This is the one choice here that would block another language later.

### Keep machine files and human files apart

The current design already has a developer-owned proofs file and generated statements. Add what the other tools learned:

- **Report orphans.** When a law disappears, name its leftover proof. Today `emitLawsEntry` copies any def without a matching law into the entry as a helper lemma, so an orphan goes unnoticed. Creusot warns about dangling proof files.
- **Give assumptions their own file**, seeded once and never overwritten, so a reviewer reads one place. It should be TS, beside the laws.
- **Write a record per function**: TS name, source lines, Bend name, state, laws, assumptions. Build the report and the lock from it.
- **Let CI regenerate and compare**, as hax suggests. `bend-ts check` covers the hashes.

### Name loop helpers so proofs survive edits

PROVE-TS.md names loops `f.loop0` and also asks that helper names stay stable across unrelated edits. Those conflict, since a new loop at the top renumbers the rest. Aeneas warns that names "change on re-extraction" and advises against proofs that depend on them ([tips](https://github.com/AeneasVerif/aeneas/blob/main/documentation/tips-and-tricks.md)). Name a loop after what it walks (`replay.each_event`), add a number only on a clash, and allow a developer-given label. Proofs should use a law about the helper instead of its body.

### Put loop facts at the loop

The annotate-in-place tools write invariants beside the loop, in the host language. Flux and Thrust infer many of them. Let the developer write `invariant(...)` in the TS loop, only when the proof needs it, and generate the matching law about the loop's Bend helper. When `while` arrives, a missing `decreases` must be a refusal. A default is what caused the hax bug above.

### Write library models in TypeScript

For `Array.prototype.find`, `flatMap` or `Object.entries`, write the model as TS in the accepted subset. Translate it with the normal pipeline and property-test it against the real built-in. Only a small set of primitives, such as `Math.floor`, then needs hand-written Bend.

### Say what is trusted, and contain it

- A strict mode that fails on any assumption outside the assumptions file (Verus's `--no-cheating`).
- A report for each law that lists its assumptions, models and opaque calls, and flags models that state no property.
- Let AI write proofs and nothing else. Hash the statements, assumptions and TS code before the run and compare after. SymCrypt and Bend's own `LAWS.bend` and `PROOF.bend` convention draw the same line.

### Give a result before the first law

Run every selected function on generated inputs and report throws, non-determinism and changed arguments, then list what blocks translation. Kani's autoharness shows this works on code nobody prepared.

### Cache for speed, never for the verdict

Bend's repo has [`bend-cache`](https://github.com/bendlang/bend/tree/main/tools/bend-cache), which skips definitions whose inputs did not change. Its README says it is for development only. Use it in watch mode, and always run the full `--verdict` before promoting a build. Prusti's rule for cache keys is right: include the translator, the prover and their versions.

### Order I would take

1. Four states plus the reachability scan and its report.
2. Opaque functions as `~` parameters, with the assumptions file and the example requirement.
3. Orphan reporting and stable loop names, before the loop slice ships.
4. Ownership tracking for fresh locals.
5. TS library models.

### Where this disagrees with existing docs

- **docs/PROVE-TS.md, Loops**: `f.loop0` conflicts with its own stable-names requirement.
- **docs/PROVE-TS.md, first subset**: calls are to translated functions or a fixed table of built-ins. There is no signature-only option.
- **docs/PROVE-TS.md, Later**: it borrows hax's `while_loop`. Copy the measure, not the default.
- **docs/PROVE-TS.md, Order, and the TS doc's section on Creusot, Verus and Prusti**: listed as unchecked. This file covers them.
- **The TS doc, Aeneas specs**: outdated for users of hax 0.4 or later, as noted in section 3.
- **WebResearch/04-shared-verification-irs.md, External functions, option 3**: it says a function parameter can be called only once. That holds for plain parameters, not for `~` parameters.

## 7. Open questions

1. How does compiled Bend receive the real TS function for a `~` parameter? It may need a generated instance that imports foreign code, kept out of the proved module so `--verdict` still passes.
2. Does the `~` encoding behave the same on the pinned 2.0.40, and with records or lists as arguments?
3. Is Creusot's erasure check possible here? It would compare the TS function with a rendering of the generated Bend, both in A-normal form, as a check beyond sampling.
4. How much real TypeScript does the owned-local rule accept? A scan of a few open-source codebases would tell whether ownership tracking is needed early.
5. Should a law about a module (for example "every handler keeps the total") be one law over a list of functions, or one generated law per function?
6. Do hax's reported gaps still exist in 0.5?

## 8. Sources

**Read in source or docs, clones of 2026-12-21**
- [Creusot](https://github.com/creusot-rs/creusot) af05655, [Verus](https://github.com/verus-lang/verus) 462108d, [Prusti](https://github.com/prusti/prusti) 682edd0, [Kani](https://github.com/model-checking/kani) bdacb49, [Flux](https://github.com/flux-rs/flux) 94a2273, [Thrust](https://github.com/coord-e/thrust) 187a1e9, [rocq-of-rust](https://github.com/formal-land/rocq-of-rust) d2213a7, [Aeneas](https://github.com/AeneasVerif/aeneas) 6aaefc2, [Charon](https://github.com/AeneasVerif/charon) ac765a1, [hax](https://github.com/pereq-dev/hax) 44918ab, [Bend](https://github.com/bendlang/bend) 6dda209
- [RefinedRust](https://gitlab.mpi-sws.org/lgaeher/refinedrust-dev) README and wiki

**Papers read as HTML, in part**
- [Aeneas, ICFP 2022](https://arxiv.org/abs/2206.07185)
- [Scaling Verification of Cryptographic Software with Aeneas, Rust, and Lean, 2026 draft](https://arxiv.org/abs/2609.15648)
- [Flux](https://arxiv.org/abs/2207.04034)
- [Verifying the Rust Standard Library, 2026](https://arxiv.org/abs/2606.17374)

**Seen only as abstracts, search extracts or summarised pages**
- [Verus, SOSP 2024](https://www.microsoft.com/en-us/research/publication/verus-a-practical-foundation-for-systems-verification/), [TickTock](https://cseweb.ucsd.edu/~dstefan/pubs/rindisbacher:2025:ticktock.pdf), [Thrust, PLDI 2025](https://pldi25.sigplan.org/details/pldi-2025-papers/84/Thrust-A-Prophecy-Based-Refinement-Type-System-for-Rust), [RefinedRust, OOPSLA 2026](https://2026.splashcon.org/details/oopsla-2026/110/Bringing-Foundational-Verification-to-Real-World-Rust-Code)
- [Amazon Science on IAM](https://www.amazon.science/blog/formally-verifying-authorization-decisions-with-verus), [Kani in Firecracker](https://model-checking.github.io/kani-verifier-blog/2023/08/31/using-kani-to-validate-security-boundaries-in-aws-firecracker.html), [Microsoft on SymCrypt](https://www.microsoft.com/en-us/research/blog/verifying-rust-cryptography-in-symcrypt-from-standards-to-code/), [critique of hax](https://symbolic.software/blog/2026-04-07-ce-labs-hax/) (its paper, ePrint 2026/670, returned 403), [strengths and limits, hax authors](https://pereq.eu/blog/strengths-and-limitations/)
