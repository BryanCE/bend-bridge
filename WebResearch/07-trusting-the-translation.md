# Trusting the translation

How serious projects close, shrink or report the gap between the code people run and the model they prove, and what `bend-ts` can do about it. Checked 2026-12-21 against Bend 2.0.41.

This is research, aimed at TypeScript. The current plan is [docs/PROVE-TS.md](../docs/PROVE-TS.md).

**The requirement every option is judged against.** A law enforces the real project code directly, or gets as close to that as possible. The developer never writes their code twice.

## Terms

- **Model**: the version of the code the prover reasons about. Here, the Bend translation.
- **Faithful translation**: the model gives the same answer as the original on every input.
- **Trusted computing base (TCB)**: everything that has to be right for the claim to be true and that nobody proved. A bug there can make a proven claim false.
- **Semantics**: a precise definition of what programs in a language mean. An **interpreter** is a semantics you can run.
- **Verified compiler**: a compiler with a proof that its output always means the same as its input.
- **Translation validation**: leave the translator unproven and check each output it produces.
- **Certificate**: evidence produced with a translation that a small checker can verify.
- **Differential testing**: run two implementations on the same inputs and compare.
- **Reader**: the part of `bend-ts` that turns TS source into the host IR. **Lowering** is the part that turns host IR into Bend.

## Summary

1. **Bend can check its own translation, today.** I wrote an interpreter for a small host IR in Bend (117 lines) and proved that running it on `step`'s IR gives what the generated Bend `step` gives, for every input. `--verdict` accepts it. A wrong lowering fails with the exact case. A `for...of` loop works too (section 3).
2. **Letting the app keep its original function is the more direct tie.** The law is about the code the developer wrote, that code is what runs, and nothing in the project changes. Running compiled Bend proves something about generated code that replaces theirs. This disagrees with the current plan (section 5).
3. **Running compiled Bend is still worth offering in TS.** It is the stronger choice for number-heavy code, because Bend stops where its numbers run out.
4. **Both modes cross the translator.** In one, a translator bug can make a law false of the running code. In the other, it changes what the app does. Neither mode removes the need to check the translation.
5. **Numbers are the sharpest hole when the original keeps running.** `a < a + 1` passes `--verdict` for every `Nat`. In JS it is false at 2^53. I ran both.
6. **A certificate does not replace testing.** I planted a reader bug, so the IR and the Bend were wrong in the same way. Every proof passed. Comparing against the original TS caught it.
7. **Comparison works, and it also misses things.** Cedar found 21 bugs with comparison and property tests. A bug in `contains_at_least_two` still reached production, and a model checker found it ([Kani paper](https://arxiv.org/pdf/2607.01504)).
8. **Bugs in verified systems sit at the edges.** A study of three verified distributed systems found 16 bugs, 11 of them in the unverified glue code and none in the proven protocols ([Fonseca et al.](https://www.cs.purdue.edu/homes/pfonseca//papers/eurosys2017-dsbugs.pdf)).
9. **Bend itself belongs in the TCB we show.** `--verdict` in 2.0.32 accepted a file with a definition of the empty type, which should be impossible. The Bend team called it "a real hole", fixed in 2.0.35 ([#2168](https://github.com/bendlang/bend/issues/2168)).

## 1. Proving the translator once

| Project | What is proven | Cost and result |
|---|---|---|
| CompCert (C to assembly) | 15 separate proofs, one per compiler pass, plus the parser. "the remaining 10% (including elaboration, presimplifications, assembling and linking) are not verified" ([manual](https://compcert.org/man/manual001.html)) | About 100,000 lines of Coq and six person-years ([AbsInt](https://www.absint.com/compcert/structure.htm)). In 2009 its output was 7% slower than `gcc -O1` ([Leroy](https://xavierleroy.org/publi/compcert-CACM.pdf)) |
| CakeML (ML to machine code) | The compiler, down to machine code. The machine model and the prover stay trusted ([POPL 2014](https://cakeml.org/popl14.pdf)) | It compiled itself inside the prover and ships verified binaries ([cakeml.org](https://cakeml.org/)) |
| CakeML's translator (logic functions to ML) | Not the translator. Each run produces a certificate theorem that "the generated code has exactly the behaviour (including termination) of the original logic function" ([JFP 2014](https://www.cl.cam.ac.uk/~mom22/jfp14.pdf), abstract) | Extraction leaves the TCB "without requiring any additional work from the user" (same) |
| Œuf (Coq to assembly) | The compiler. Its front end turns a Coq function into syntax data, then proves that evaluating the data equals the original function ([CPP 2018](https://homes.cs.washington.edu/~ztatlock/pubs/oeuf-mullen-cpp18.pdf)) | Covers a subset of Coq. Used for a verified `sha256sum` |
| MetaCoq and CertiCoq | MetaCoq proves a type checker and an erasure step for Coq, in Coq, and can feed the CertiCoq compiler ([overview](https://arxiv.org/pdf/2107.07670)) | A verified Coq to OCaml pipeline followed in [PLDI 2024](https://pldi24.sigplan.org/details/pldi-2024-papers/3/Verified-Extraction-from-Coq-to-OCaml). Parts are still unverified ([repo](https://github.com/yforster/coq-malfunction)) |
| ariadne (TS subset to Lean) | One theorem for every accepted program: running the TS in a JS model gives what the generated definitions compute ([README](https://github.com/nathsou/ariadne)) | Per file, Lean only checks that the pieces match. The JS model and the parser stay trusted |

**What carries over.** CompCert's price is out of reach for a small team. CakeML's translator and Œuf did something much cheaper: turn the program into data, define what the data means inside the prover, and check each translation. Section 3 does that in Bend.

ariadne is the direct competitor. It already has a stronger result than a certificate per program, because its theorem covers all programs at once and "there are no per-program proofs" ([DESIGN](https://github.com/nathsou/ariadne/blob/main/docs/DESIGN.md)). So "TS with a checked translation" is not unique to us. Its laws are written in Lean. Ours can be written in TS.

## 2. Checking each output

- **Pnueli, Siegel and Singerman (1998)** proposed checking each compilation instead of proving the compiler. I could not open the original. This is how Necula describes it ([PLDI 2000](https://people.eecs.berkeley.edu/~necula/Papers/tv_pldi00.pdf)).
- **Necula (2000)** did it for gcc without changing gcc. It isolated a known gcc bug and slowed compilation by a factor of four. For some optimizations it gave false alarms in about 10% of functions (same paper).
- **Alive2 (2021)** checks LLVM optimizations with a solver, up to bounds on loops, time and memory. It found 47 new bugs by running LLVM's own test suite and led to eight patches to LLVM's language reference ([paper](https://users.cs.utah.edu/~regehr/alive2-pldi21.pdf)). Writing the semantics down exposed mistakes in the spec, not only in the code.
- **seL4 (2013)** proved that unmodified gcc's binary matches the verified C, for all previously verified functions at `-O1`. The kernel is 9,500 lines of C. Assembly routines and direct hardware access are left out ([paper](https://www.cl.cam.ac.uk/~mom22/pldi13.pdf)).

seL4's reason for not relying on CompCert applies to us. There was "a remaining chance of a mismatch" between CompCert's reading of C and the reading used by the proof (same paper). Two careful definitions of one language can disagree, so `bend-ts` should have one definition of each operation and test it against the real JS engine.

## 3. Can Bend check the certificate? Yes

### The idea

1. The reader turns the TS function into host IR. `bend-ts` prints that IR as plain Bend data.
2. A fixed Bend file defines `run(ir, env)`, an interpreter that says what the IR means.
3. For each function, `bend-ts` generates a law: for all inputs, `run(step_ir, inputs)` equals the generated `step(inputs)`.
4. Bend proves it. The lowering, name choices, branch copying and the Bend printer are then no longer trusted.

### What I ran

The code is in `/tmp/claude-1000/s/334045785918/scratchpad/trust`. The IR has variables, field reads, object literals, `if` on a tag, assignment, calls, `for...of` and early return. It is a small version of `packages/core/src/host-ir.ts`, not the real one. I wrote the IR data by hand.

The interpreter's core. `then` runs what follows unless the body returned.

```python
def run(+s: S, vs: V, +env: V) -> R:
  match s:
    case End{}: Fell{env}
    case Ret{e}: Gave{eval(e, env)}
    case If{x, t, yes, no, next}:
      then(pickr(has_tag(get(env, x), t), run(yes, VNil{}, env), run(no, VNil{}, env)), env2 => run(next, VNil{}, env2))
    case Loop{x, body, next}:
      match vs:
        case VCons{k, v, rest}:
          then(run(body, VNil{}, set(env, x, v)), env2 => run(Loop{x, body, next}, rest, env2))
        case VNil{}: run(next, VNil{}, env)
    # the other cases are left out here
```

The certificate for `step`, with a proof a generator can write:

```python
law step_ok:
  for s: P.State
  for e: P.PayEvent
  {I.run(step_ir(), I.VNil{}, step_env(s, e)) == I.Gave{enc_state(P.step(s, e))} : I.R}

def step_ok(s, e):
  match s e:
    case P.Pending{} P.Pay{b}: {==}
    case P.Paid{a} P.Refund{}: {==}
    # one line per pair of cases, 12 in all, each {==}
```

`{==}` means both sides compute to the same term. The amounts stay symbolic, so this covers every amount.

| Experiment | Result |
|---|---|
| `step`, 12 case pairs | `ALL PROOFS CHECK`, 0.4 s |
| `replay`: `for (const e of events) state = step(state, e)`, proven by induction | `ALL PROOFS CHECK`, 0.8 s with `--verdict` |
| The same loop, reusing `step_ok` instead of splitting `step` again | `ALL PROOFS CHECK`, 0.9 s with `--verdict` |
| `if (amount < 100) return 5; return amount + 1` | `ALL PROOFS CHECK`, 0.3 s with `--verdict`. It needs one helper law that treats the comparison's answer as an unknown `Bool` |
| Generated state machines with 100, 400 and 1,000 case pairs | 2.5 s, 15.7 s and 56 s with `--verdict`. The 400 case takes 9.1 s without it |
| A law moved to the source: `run(step_ir, Paid{a}, Pay{b})` gives `Paid{a}` | One line: `C.step_ok(P.Paid{a}, P.Pay{b})` |
| The interpreter compiled to JS and compared with the real `examples/payments/src/payments.ts` | 100,000 inputs agree, 12 of 12 case pairs, 247 ms |

A lowering bug, where a second pay overwrites the amount, stops the build and names the case:

```
SOME PROOFS FAIL
- expected : I.Gave{I.VObj{"paid", I.VCons{"amountCents", I.VNum{a}, I.VNil{}}}}
- observed : I.Gave{I.VObj{"paid", I.VCons{"amountCents", I.VNum{b}, I.VNil{}}}}
52>|     case P.Paid{a} P.Pay{b}: {==}
```

A reader bug is not caught. I changed "decline while pending gives failed" to "gives pending" in both the IR and the Bend, as a wrong reader would. The proof passed, and the comparison against the original TS then failed (output shortened):

```
ALL PROOFS CHECK
DISAGREE { status: "pending" } { type: "decline" } ... tag: "pending" ... tag: "failed"
```

You need both checks, and each one tells you which half is broken.

### What it buys and what it leaves

| Part | Without a certificate | With one |
|---|---|---|
| Lowering, naming, branch copying, Bend printing | tested | **proven for this function, all inputs** |
| Reader (TS to IR) | tested | tested |
| Interpreter: what each IR operation means | does not exist | tested, one small file shared by all functions |
| Encoders between Bend types and interpreter values | do not exist | trusted, generated |
| Bend's checker and kernel | trusted | trusted |

**Watch the encoders.** An encoder that mapped every state to the same value would make the certificate true and worthless. Generate a law that decoding an encoded value returns the original. I have not run that law.

**It also unlocks fuzzing.** The interpreter runs as JS. So `bend-ts` can generate random IR programs, print them as TS, run them on the real engine, and compare. That tests our reading of TypeScript once, for all users. Goose's team did this for Go with Waddle, an interpreter proven to match their model, in 1,319 lines. They report four months on the implementation and proof, then two on tests and fixes ([thesis](https://vm-web.pdos.csail.mit.edu/papers/gibsons-meng.pdf)). It found that `<` and `<=` were both implemented as `<`, that an equality check compared a value with itself, and that `&&` did not short-circuit. A proof on top of any of those would have been about a different program.

### Limits I expect

- **Case count.** The proof splits every tag the function reads, so cost grows with the product of cases. Proving helpers separately, as the second loop proof does, keeps it down.
- **Loops and computed conditions need generated helper laws.** The generator knows the loop's variables and conditions, so it can write them. The rewrite step that reuses `step_ok` had to spell out the whole goal, which is fiddly to print.
- **`while`, strings, maps and callbacks are untested.**
- **A single theorem for all programs**, as ariadne has, would remove per-function proofs. I did not try it in Bend.
- **Stating laws on the interpreter alone**, with no generated Bend function, worked for one closed case. I do not recommend it for loops, because the proof author would face interpreter terms instead of a readable function.

## 4. Testing the gap

**Cedar (AWS)** writes a Lean model and separate production Rust, proves properties of the model, and compares the two on random inputs. Proofs found 4 bugs in the validator. Comparison and property tests found 21 more. Each target gets six hours of fuzzing a day ([paper](https://arxiv.org/pdf/2407.01688)). Three lessons matter here:
- A generator with full line coverage still spent many inputs on error handling, so they added type-directed generation (same paper).
- Generators that build syntax trees never found some parser bugs (same paper).
- `contains_at_least_two` could crash when searching for a multibyte character. The [Kani paper](https://arxiv.org/pdf/2607.01504) says the bug "survived into production code" despite the comparison. The fix is [cedar#1037](https://github.com/cedar-policy/cedar/pull/1037).

**ShardStore (Amazon S3)** checks a storage engine against small models written in the same language, 1% the size of the implementation. This stopped 16 issues from reaching production. The models and checks are 13% of the code base, and the paper contrasts that with full verification, reported at 3 to 10 times the size of the implementation ([SOSP 2021](https://www.cs.utexas.edu/%7Ebornholt/papers/shardstore-sosp21.pdf)).

**ariadne** compares its JS model with Bun on 41,700 calls and keeps a second, independent implementation of its rewrites ([README](https://github.com/nathsou/ariadne)).

| Technique | Evidence | Use in `bend-ts` |
|---|---|---|
| Random programs | Csmith reported over 325 compiler bugs, and also found some in the unverified parts of CompCert ([paper](https://users.cs.utah.edu/~regehr/papers/pldi11-preprint.pdf)). Similar tools found 24 Dafny compiler bugs, 9 of them soundness issues ([ICST 2024](https://www.doc.ic.ac.uk/~afd/papers/2024/ICST.pdf)) | In our own CI, to fuzz the reader, the lowering and Bend's JS output |
| Metamorphic testing: change a program without changing its meaning, and expect the same result | Pruning code that a test input never runs exposed 147 confirmed gcc and LLVM bugs ([EMI](https://web.cs.ucdavis.edu/~su/publications/emi.pdf)) | Rename locals, turn `switch` into `if`, extract a helper. The translation must behave the same |
| Bounded exhaustive testing: every value up to a size | SmallCheck does this for Haskell ([record](https://research.chalmers.se/en/publication/?id=111867)) | All pairs of cases with boundary numbers. For state machines I expect this to beat random sampling |
| Input generation from types | The type IR already exists | Add constants found in the source, each plus and minus one, and the numeric limits |
| Mutation testing: break the code on purpose and see whether a test fails | [Stryker](https://stryker-mutator.io/docs/) does it for JS | Break the generated Bend. A surviving mutant means the comparison is too weak. This gives an honest strength number |
| Concolic execution: run the code while a solver finds inputs for unvisited branches | [ExpoSE](https://github.com/ExpoSEJS/ExpoSE) does it for JS on Z3 | Later, where random inputs miss a branch |
| Solver equivalence check | UC-KLEE compares two C routines, but only on the finite paths it explores ([summary](https://alastairreid.github.io/RelatedWork/papers/ramos:cav:2011)) | Skip. The certificate covers all inputs and adds no solver |

## 5. Which code runs?

### The two modes

**Mode A, prove in place.** The app keeps calling its original function. The build translates it, proves the laws on the translation, checks the translation, and fails if anything breaks. Aeneas, hax and ariadne work this way. Microsoft verified 16.7 thousand lines of Rust cryptography like this ([paper](https://arxiv.org/pdf/2609.15648)). Cedar also runs its original code, but with a model written by hand, which breaks the write-once rule.

**Mode B, run the proven code.** The app calls code compiled from the proven form. Dafny, HACL\* and Coq extraction work this way. HACL\* is written in a subset of F\* and compiled to C ([README](https://github.com/hacl-star/hacl-star)). This is the current `bend-ts` plan, with the Bend generated from TS and compiled to a `.mjs`.

### Which is the more direct tie?

**Mode A.** The law names `step` in `payments.ts`, and `step` in `payments.ts` is what runs. In mode B the law names `step`, and a different function with the same type runs.

Mode B has one real advantage. The running code's meaning does not depend on our reading of JS. The laws are proven of the Bend that gets compiled, even if the reader misread the TS. But the developer reads the TS and believes the law is about it, so the reader still matters. The bug now shows up as changed behaviour.

| | Mode A: original TS runs | Mode B: compiled Bend runs |
|---|---|---|
| Code written twice | No | No, the Bend is generated |
| A translator bug means | A law may be false of the running code | The app behaves differently from its source |
| **Still unproven** | Reader. IR meaning against the real JS engine. Number range. Callers that break the types. Bend's checker | Reader, for behaviour. Bend's JS compiler. Input and output codecs. Bend's checker |
| **Imports** | None change | Callers move to the generated module, or a bundler plugin swaps it ([06](06-attaching-laws-to-code.md)) |
| **Wrappers** | None. Optional guards for untrusted input | A codec wrapper on every call |
| **Runtime dependency** | None | `@bend-bridge/ts` runtime and a generated `.mjs` |
| Number overflow | Not stopped unless we add a range condition | Bend stops past 2^48-1 |
| Bad input | Runs anyway, unless guarded | Rejected with a path |
| Speed | Unchanged | Values are converted both ways, and arrays become linked lists |
| Debugging | Their code, their stack traces | Generated code |
| Object identity, extra fields | Kept | Lost, a fresh value comes back |
| Turning it off | Delete the law | Undo the imports or the plugin |

**Mode B inherits Bend's runtime limits.** I compiled a plain recursive sum over a list. The `.mjs` handled 10,000 items and threw `Maximum call stack size exceeded` at 100,000. A TS `for` loop has no such limit. Bend lists this as a known limit of its JS output ([WONTFIX](https://github.com/bendlang/bend/blob/main/WONTFIX.txt)).

**Mode B trusts Bend's compiler, and it has been wrong.** In one bug, now fixed, the JS output silently read a different field while the checker accepted a law about the right one ([#868](https://github.com/bendlang/bend/issues/868)). Bend's README says "The backends can still differ" ([README](https://github.com/bendlang/bend)).

### The number hole in mode A

This passes `--verdict`:

```python
law inc_grows:
  for a: Nat
  {Nat.is_lt(a, Nat.add(a, 1n)) == True{} : Bool}
```

In JS, `a < a + 1` is `false` at `a = 2 ** 53`. LemmaScript, which also proves TS in place, has the same gap and documents it ([spec](https://github.com/midspiral/LemmaScript/blob/HEAD/SPEC.md)). ariadne closes it with a condition per function: "integer arithmetic stays within ±(2^53 − 1)" ([README](https://github.com/nathsou/ariadne)).

Use ariadne's answer. The interpreter returns an error when a result leaves the safe range, so the certificate only holds under a stated range condition. Then the condition is either proven from the input bounds or printed in the report. I have not built this part.

### Should both be offered?

Yes, from one pipeline, with mode A as the default. Reader, IR, lowering, laws, proofs and certificate are the same work. Mode B adds an export step. It suits code that handles money or untrusted input, where stopping is better than a wrong number, and whose owner accepts the wrapper and the limits.

Mode A is also the one that would carry to other languages later, since Bend has no library output for Go or Rust ([#813](https://github.com/bendlang/bend/issues/813)). Building only mode B now would block them.

## 6. Semantics that can act as an oracle

An **oracle** is something that tells you the right answer to compare against.

| Resource | What it is | Use here |
|---|---|---|
| [Test262](https://github.com/tc39/test262) | The conformance suite for ECMAScript | Too broad to run directly. Take the tests for operators we accept |
| [ESMeta](https://github.com/es-meta/esmeta) | Extracts an interpreter from the ECMA-262 text and generates programs from it | The best second opinion on a disputed corner case |
| JEST (the research tool, not the test runner) | Found 44 bugs in JS engines and 27 in the specification ([paper](https://arxiv.org/abs/2102.07498)) | Evidence that comparing several definitions finds bugs in all of them |
| [JSCert and JSRef](https://www.doc.ic.ac.uk/~mbodin/esplorado/popl14.pdf), [KJS](https://github.com/kframework/javascript-semantics) | Executable ES5 semantics, covered in the [earlier research](../docs/research/ts-to-bend-translation.md) | Design examples. Dated |
| [Goose semantics tests](https://github.com/goose-lang/goose) | Functions that must return true, run both in the real language and in the model | Copy this test format |

For our subset, the engine the user runs is the best oracle. It is fast and it is what matters in production. ESMeta is for arguments about what should happen.

## 7. Where verified systems failed

- **Fonseca et al. (2017)** studied IronFleet, Verdi and Chapar. Of 16 bugs, 11 were in the shim, the unverified code between the proven part and the world. The others were in specifications and verification tools. One tool bug let a crashed prover go unnoticed ([paper](https://www.cs.purdue.edu/homes/pfonseca//papers/eurosys2017-dsbugs.pdf)). Our shims are the codecs, the build script that reads Bend's output, and the comparison runner. Count success only from an explicit "ALL PROOFS CHECK", never from the absence of errors.
- **CompCert** had wrong-code bugs in its unverified front end ([Csmith paper](https://users.cs.utah.edu/~regehr/papers/pldi11-preprint.pdf)). That is the same position as our reader.
- **Dafny**: the authors of the fuzzing study call silent wrong code "arguably worse" than verifier bugs, because it evades both code review and verification ([ICST 2024](https://www.doc.ic.ac.uk/~afd/papers/2024/ICST.pdf)).
- **Rocq** keeps a public list of its critical bugs ([list](https://github.com/rocq-prover/rocq/blob/master/dev/doc/critical-bugs.md)). A 2026 termination-checker bug allowed a proof of false. An AI model found the underlying bug overnight and a person completed the exploit ([#21682](https://github.com/rocq-prover/rocq/issues/21682)).
- **Bend** is much younger. #2168 was a flaw in the step that translates Bend for the kernel. The README says that step and the parser "are not proven", and that the compiler is "99% AI-written and not yet fully audited" ([README](https://github.com/bendlang/bend)). A related trap is glued operators. `3n * 0n+0n + 5n` parses in a surprising way, so a law can say something other than what it seems to ([#1482](https://github.com/bendlang/bend/issues/1482)).

## 8. How tools word it

- **hax** has a page called "TCB & Assumptions". It splits failure into "The claim is not the intended one" and "The claim is the intended one, but a trusted component is wrong", and lists the translation as trusted ([FAQ](https://github.com/pereq-dev/hax/blob/main/docs/manual/faq/trust.md)).
- **ariadne** says of its untrusted parts: "a bug in any of them makes a per-file check fail, never a wrong theorem". A `trusted.lock` file records the trusted base, so a change to it shows up in review ([README](https://github.com/nathsou/ariadne)).
- **LemmaScript** says a passing check certifies the "generated prover model", and that moving the proof to JavaScript "rests on four parts of the trusted computing base" ([MODEL.md](https://github.com/midspiral/LemmaScript/blob/HEAD/MODEL.md)).
- **CompCert**: "For phase 4 (assembly and linking), we have no formal guarantees yet." ([manual](https://compcert.org/man/manual001.html))
- **seL4** has a page named "What the Proofs Assume", covering hardware, boot code and DMA ([page](https://sel4.systems/Verification/assumptions.html)). It timed out for me, so this comes from a search extract.
- **Bend**: "The checker has no proof and may have bugs; `--verdict` uses a proven kernel." ([README](https://github.com/bendlang/bend))

The good ones name the exact object that was proven, list what is trusted, and say it where the claim is made.

## The staged ladder for bend-ts

Ordered by assurance gained per effort. Rungs add up. The numbers in the wording are examples.

| Rung | What it adds | Effort | How close to "the law enforces my actual code" | Wording a user could see |
|---|---|---|---|---|
| 1. Test the law on the original | Runs the TS law on generated inputs | Small | **Direct, but only samples.** Your real code runs, on some inputs | "`step` obeyed this law on 10,000 generated inputs. Not proven." |
| 2. Prove a translated model, compare, refuse the rest | All inputs, for the model. The comparison links it to your code | Medium, in progress | **One step away.** The proof covers a translation of your code | "Proven for a model translated from `step`. `step` and the model agreed on all 10,000 inputs compared." |
| 3. Make the comparison strong | All case pairs, boundary values, branch coverage, broken copies that must be caught | Small | **Same step, better tested** | "The comparison covered every pair of cases and every branch, and caught 41 of 41 deliberately broken copies." |
| 4. Interpreter, plus random TS programs in our CI | One tested definition of each operation. Tells reader bugs from lowering bugs | Medium | **Same step.** Catches bugs that one project's functions would not show | "bend-ts's reading of TypeScript is tested against the real engine on random programs in each release." |
| 5. Certificate per function | Lowering proven right for every input | Medium | **Very close.** The proof starts from your source as we read it | "Proven for `step` as bend-ts reads your source, for every input. That reading agreed with the real `step` on 10,000 inputs." |
| 6. Number range conditions | Removes the known false case at large numbers. Required before mode A accepts arithmetic | Medium | **Very close, with the limits printed** | "Holds while every number stays at or below 9,007,199,254,740,991." |
| 7. Guards where untrusted data enters | Casts and raw JSON cannot break the types the law assumes. LemmaScript [generates such wrappers](https://github.com/midspiral/lemmascript-guard) | Small, optional | **As close as we can get without a proven JS engine** | "Inputs from outside TypeScript are checked before `step` runs." |
| 8. One theorem for all programs, or a second reader | Fewer proofs per build, fewer reader bugs | Large | Same claim, less to trust | Same as rung 7 |

**Running the compiled Bend (mode B)** can start at rung 2. Bend's own stops and the codecs give it rungs 6 and 7 without extra work, although Bend's limit is 2^48-1. It is close in a different way: the law is proven for the source of the code that runs, and that code replaces the developer's. Its wording:

> "Your app runs JavaScript compiled from Bend that is proven to obey this law. It replaces your `step`, and agreed with it on all 10,000 inputs compared. Bend's compiler and the value converters are tested, not proven."

**Never say** "your TypeScript is proven" on any rung. From rung 5, "this law is proven for `step`" is fair if the assumptions sit next to it.

## What this means for bend-bridge

1. **Make mode A the default in `bend-ts`.** It meets the owner's requirement best. The developer writes `step` once, writes a law that names it, and the build fails if they disagree. No import, wrapper or runtime dependency changes.
2. **Keep mode B as a setting per function.** The bindings and codecs already exist. In slice 1, the public module, the import switch and the route check would move behind that setting, since mode A needs none of them.
3. **Slice 1 can use mode A right away.** `step` moves numbers around and does no arithmetic, so the number hole does not touch it. Until rung 6 exists, refuse arithmetic in mode A or require mode B for it.
4. **Treat the comparison as the tie to production.** In mode A it is what connects the proof to the running code. A stop in Bend where TS returned must fail the build, unless the law's range excludes that input.
5. **Write the host IR interpreter in Bend next**, as one file in `packages/core/bend`, kept in step with `host-ir.ts`. Every new IR node arrives with its interpreter case, its lowering, and a test against the JS engine.
6. **Then generate certificates**, tags first, then `for...of`, then comparisons and arithmetic. If one cannot be generated, report "compared, not certified" and do not hide it.
7. **Give the interpreter JS's number limits, not Bend's `Nat`.** Keep the number rule a named choice in the IR (`js-safe-int`, and so on). That costs little now and avoids blocking other languages later.
8. **Report per law, in fixed fields**: what was proven, for which function, under which conditions, which code runs, how it was compared (inputs, case pairs, mutants caught, seed), certified or not, and the Bend version.
9. **Commit a trust file**, as ariadne does with `trusted.lock`. It lists the reader, interpreter, encoders, Bend version and assumptions.
10. **Refuse Bend older than 2.0.35, and always run `--verdict`.** Print spaces around every generated operator.

**What would set bend-ts apart.** Laws written in TS, no change to the app, and a translation the prover checks for each function. I found no tool with all three. ariadne has the last two, with laws in Lean. LemmaScript has the first two, with a trusted translator.

### Where this disagrees with the current docs

- **[PROVE-TS.md](../docs/PROVE-TS.md)**, "Production runs the checked code" and slice 1 step 6, sends production to the generated code. This research recommends the opposite default.
- **[ts-to-bend-translation.md](../docs/research/ts-to-bend-translation.md), section 5**, says running the Bend output is an advantage over every other tool, because "The proven code is the running code no matter what the translator did". That leaves out Bend's unproven JS compiler and the codecs.
- **The same file** says a proved theorem like ariadne's is "out of reach while Bend has no JS model". A small model of only our subset is within reach. I built one for tags, one loop and one comparison. The link from that model to the real JS engine is still tested, not proven.
- **[DESIGN.md](../docs/DESIGN.md)** says that if a call returns, "every law proven about that function holds for this call". That also needs Bend's compiler and checker to be right. The doc does say the bridge's own code is tested, not proven.
- **PROVE-TS.md** says "no theorem connects them yet". That is still true. Rung 5 would connect Bend to our reading of the source, not to the JS engine.

## Open questions

- Do certificates stay fast for real functions with strings, maps, nested loops and callbacks?
- Can Bend state and prove one theorem for all IR programs? Its termination and affine rules may make that awkward.
- How should a range condition be shown when it is about an intermediate result and not an input?
- In mode A, what protects a law from callers that mutate a shared object after `step` returns it? The reader refuses mutation inside `step`, but does not see its callers.
- Should mode A offer a sampled check in staging, running original and model side by side on real traffic?
- When a certificate fails, it is our bug. How does the build say "please report this" without looking like the developer's mistake?

## Not verified

- Pnueli et al. 1998 and the UC-KLEE paper were read only through other pages.
- The "no tool with all three" claim rests on this search and the project's earlier research, not an exhaustive survey.
- Timings are single runs on one WSL2 machine.
- The mutation, range-condition and encoder-check ideas are proposals. None were run.

## Sources

Compilers and translators
- CompCert: [manual](https://compcert.org/man/manual001.html), [structure](https://www.absint.com/compcert/structure.htm), [CACM 2009](https://xavierleroy.org/publi/compcert-CACM.pdf)
- CakeML: [site](https://cakeml.org/), [POPL 2014](https://cakeml.org/popl14.pdf), [translator, JFP 2014](https://www.cl.cam.ac.uk/~mom22/jfp14.pdf)
- [Œuf](https://homes.cs.washington.edu/~ztatlock/pubs/oeuf-mullen-cpp18.pdf), [MetaCoq](https://arxiv.org/pdf/2107.07670), [Verified extraction, PLDI 2024](https://pldi24.sigplan.org/details/pldi-2024-papers/3/Verified-Extraction-from-Coq-to-OCaml), [coq-malfunction](https://github.com/yforster/coq-malfunction)
- [Necula 2000](https://people.eecs.berkeley.edu/~necula/Papers/tv_pldi00.pdf), [Alive2](https://users.cs.utah.edu/~regehr/alive2-pldi21.pdf), [seL4 binary verification](https://www.cl.cam.ac.uk/~mom22/pldi13.pdf)

Tools that prove existing code
- [ariadne](https://github.com/nathsou/ariadne) and its [design](https://github.com/nathsou/ariadne/blob/main/docs/DESIGN.md), [LemmaScript spec](https://github.com/midspiral/LemmaScript/blob/HEAD/SPEC.md) and [model](https://github.com/midspiral/LemmaScript/blob/HEAD/MODEL.md), [hax trust page](https://github.com/pereq-dev/hax/blob/main/docs/manual/faq/trust.md), [SymCrypt with Aeneas](https://arxiv.org/pdf/2609.15648), [HACL\*](https://github.com/hacl-star/hacl-star), [Goose](https://github.com/goose-lang/goose), [Waddle thesis](https://vm-web.pdos.csail.mit.edu/papers/gibsons-meng.pdf)

Testing
- [Cedar](https://arxiv.org/pdf/2407.01688), [Kani](https://arxiv.org/pdf/2607.01504), [cedar#1037](https://github.com/cedar-policy/cedar/pull/1037), [ShardStore](https://www.cs.utexas.edu/%7Ebornholt/papers/shardstore-sosp21.pdf)
- [Csmith](https://users.cs.utah.edu/~regehr/papers/pldi11-preprint.pdf), [EMI](https://web.cs.ucdavis.edu/~su/publications/emi.pdf), [Dafny compiler fuzzing](https://www.doc.ic.ac.uk/~afd/papers/2024/ICST.pdf), [SmallCheck](https://research.chalmers.se/en/publication/?id=111867), [Stryker](https://stryker-mutator.io/docs/), [ExpoSE](https://github.com/ExpoSEJS/ExpoSE), [UC-KLEE summary](https://alastairreid.github.io/RelatedWork/papers/ramos:cav:2011)
- [Test262](https://github.com/tc39/test262), [ESMeta](https://github.com/es-meta/esmeta), [JEST](https://arxiv.org/abs/2102.07498), [JSCert](https://www.doc.ic.ac.uk/~mbodin/esplorado/popl14.pdf), [KJS](https://github.com/kframework/javascript-semantics)

Failures and trust
- [Fonseca et al. 2017](https://www.cs.purdue.edu/homes/pfonseca//papers/eurosys2017-dsbugs.pdf), [Rocq critical bugs](https://github.com/rocq-prover/rocq/blob/master/dev/doc/critical-bugs.md), [rocq#21682](https://github.com/rocq-prover/rocq/issues/21682), [seL4 assumptions](https://sel4.systems/Verification/assumptions.html)
- Bend: [README](https://github.com/bendlang/bend), [WONTFIX](https://github.com/bendlang/bend/blob/main/WONTFIX.txt), [#813](https://github.com/bendlang/bend/issues/813), [#868](https://github.com/bendlang/bend/issues/868), [#1482](https://github.com/bendlang/bend/issues/1482), [#2168](https://github.com/bendlang/bend/issues/2168)
