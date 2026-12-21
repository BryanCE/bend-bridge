# Getting TypeScript laws proved without writing proofs by hand

Researched 2026-12-21 against Bend 2.0.41. Scope: `bend-ts`, laws written in TypeScript about real TypeScript functions.

Claims marked **[ran]** were checked on this machine with `bend` and `--verdict`. Claims marked **[read]** come from the linked source. Claims marked **[unverified]** are my judgment or a figure I could not open at its source.

## Summary

1. **All eight example payment laws can be proved with no proof text.** I wrote a small prover outside Bend. It tries computation, case splits, induction and rewriting, and hands each attempt to Bend's checker. It proved 8 of 8, using 1 to 6 checker calls per law, and `--verdict` accepted the result. **[ran]**
2. **The current build asks for proofs it could find itself.** Both laws in `examples/payments/src/payments.laws.ts` are proved by `{==}`, which means "both sides compute to the same thing". The build still stops until someone types that into `proofs.bend`.
3. **A stored proof breaks on a harmless refactor, and a search does not.** I rewrote `step` to look at the event before the state. Behavior was identical. The handwritten proof of `refunded_is_final` failed. The prover found a new one from the same law. **[ran]**
4. **Bend cannot tell you whether the law is false or the proof is stale.** The harmless refactor and a real bug gave the same error text, word for word. Only running the law against the TypeScript separates them, so sampling must come first. **[ran]**
5. **Loops are the first real difficulty.** `line_adds_price_times_qty` proves by computation only because the Bend `subtotal` was hand-written recursively. Written the way `docs/PROVE-TS.md` translates a `total +=` loop, the same law needs a helper fact about the running total. The prover found the proof once that helper was stated. **[ran]**
6. **When the search gets stuck, the missing piece is usually another law.** The developer can write that law in TypeScript. That makes a "proof" a smaller claim about the same functions, and no Bend is needed.
7. **The example laws are weak.** Of 36 single-branch changes to `step`, 16 still satisfied all eight laws. One of them made refunds do nothing. **[ran]**
8. **Models are now good at this, but cost varies widely.** Results on Lean and Verus went from single digits in 2025 to over 90% on some 2026 benchmarks. Whole-repository results are much lower. I found no published benchmark for Bend.
9. **SMT solvers should find counterexamples here, not proofs.** Turning a solver's proof into Bend would need a large rule library that does not exist.

## Terms

| Term | Meaning |
|---|---|
| Goal | What is still left to prove at one point in a proof. |
| Checker, or kernel | The program that accepts or rejects a finished proof. Only it needs to be trusted. |
| Induction | Prove the empty list. Then prove a longer list, assuming the claim for its tail. That assumption is the induction hypothesis (IH). |
| Rewrite | Replace one side of a known equality with the other inside the goal. |
| Lemma | A helper law, proved only so another law can use it. |
| Sampling | Running the law on generated inputs. Also called property-based testing. |
| Shrinking | Making a failing input smaller while it still fails. |
| Vacuous law | A law that is true only because its precondition can never hold. |
| SMT solver | A program (Z3, cvc5) that decides logic and arithmetic formulas, and returns a model when a claim is false. |

## Which laws need proof text

### The eight payment laws

These are the laws in `examples/payments/bend/LAWS.bend` when this research began. `first_pay_wins` has since moved to `src/payments.laws.ts`.

| Law | What proves it | Proof text needed |
|---|---|---|
| `first_pay_wins` | Computation | None |
| `empty_cart_is_free` | Computation | None |
| `net_of_nothing_is_zero` | Computation | None |
| `line_adds_price_times_qty` | Computation, for the recursive `subtotal` | None today. A loop version needs a generated helper, see below. |
| `refunded_is_final` | Induction on `events` | None |
| `failed_is_final` | Induction on `events` | None |
| `nothing_left_after_refund` | Rewrite with `refunded_is_final` | None, if that law is available to the search |
| `charge_and_reversal_cancel` | Two rewrites with `Int` library laws | None |

`refund_returns_the_amount`, the newer law, also holds by computation.

### More laws, to find the edge

I ran the same prover on harder laws. **[ran]**

| Law | Result | Why |
|---|---|---|
| Handling the same event twice equals once | Proved | Finite cases |
| Negating twice gives the number back | Proved | Finite cases |
| Replaying `xs` then `ys` equals replaying them joined | Proved | Induction |
| Any events after a payment keep its amount | Proved only when `refunded_is_final` was available | Needs that fact, or a stronger claim |
| Subtotal of joined carts is the sum of subtotals | Proved only when "addition is associative" was available | Library gap |
| `a + b == b + a` for `Nat` | Not found | Needs two standard lemmas |
| `a - b <= a`, and "refundable is at most the amount" | Not found | No order lemmas in the search |
| `net` of joined lists is the sum of the nets | Not found | `int.bend` has no associativity law |
| Balance after an adjustment is the old balance plus the change | Not found | Needs a fact about `Map` set then get |

### What to promise developers

**No proof text.** Expect this for:
- one or two concrete steps of a function
- a rule over a fixed set of cases, such as "failed is final" for one event
- "once in this state, no list of events leaves it"
- laws that follow from an earlier law

**A hint.** Expect to name another law, or to state one more law, for:
- a property that is true only together with a second property
- a running total, unless the tool generates the helper
- facts about joined, reversed or filtered lists

**A real proof.** Expect real work for:
- general arithmetic, above all multiplication, division and rounding. "A discount never exceeds the price" is in this group until a bounds library exists.
- `Map` laws where two keys may or may not be equal
- sorting, permutations and "same items in a different order"
- laws with preconditions that must be carried through a loop
- anything where the needed invariant is not visible in the code

Bend cannot prove anything about `F32` arithmetic. Its README says so: "F32 is axiomatic: nothing about floating point can be proven" ([README](https://github.com/bendlang/bend)). **[read]** TypeScript money code using fractional numbers must move to whole cents first.

The boundary moves mainly by growing the lemma library, once, for every user.

## How the prototype works

It is about 170 lines of Python in `/tmp/claude-1000/s/334045785918/scratchpad/proofs/exp/prover.py`. That folder is temporary, so the method is written down here.

1. Try `{==}`.
2. Put `?goal` in the proof. Bend prints the goal, already simplified. Read it.
3. Look in the goal for the left side of a known law, or of the induction hypothesis. Rewrite it to the right side. Up to three rewrites.
4. If still stuck, split on a parameter by its type's cases, and repeat inside each case. Up to two nested splits.
5. A split on the first parameter's own type gives an induction hypothesis for the smaller value.

Bend did all the checking and simplifying. The prover never decides that something is true.

This is what it wrote for `charge_and_reversal_cancel`: **[ran]**

```python
def charge_and_reversal_cancel(c):
  %Equal.sym(I.Int, I.Int.add(I.Int.neg(c), I.IntPos{0n}), I.Int.neg(c), I.Int.add_zero(I.Int.neg(c))) : {I.Int.add(c, _) == I.IntPos{0n} : I.Int}
  %Equal.sym(I.Int, I.Int.add(c, I.Int.neg(c)), I.Int.zero(), I.Int.sub_self(c)) : {_ == I.IntPos{0n} : I.Int}
  {==}
```

Nobody should write or read this. It is build output.

**Cost.** One Bend run took about 0.25 seconds on this machine. The laws above took 1 to 23 runs each. Timings are rough, because the machine's clock was adjusting and other work was running. The run counts are exact.

**Limits.** Bend stops at the first error, so each run answers one question. The prototype only rewrites left to right, handles only equality laws, and had its lemma list typed in by hand.

### The running-total problem

`docs/PROVE-TS.md` says a loop becomes `f.loop0(shrinking, ...carried)`. A subtotal written as

```ts
let total = 0;
for (const l of items) total += l.priceCents * l.qty;
return total;
```

becomes a function that carries `total`. I wrote that Bend by hand to match the documented shape, because the translator does not support loops yet. Bend then reports: **[ran]**

```text
- expected : P.subtotal.loop0(rest, Nat.mul(p, q))
- observed : Nat.add(Nat.mul(p, q), P.subtotal.loop0(rest, 0n))
```

Plain induction fails here. The search needs "starting the loop at `a + b` gives `a` plus the loop started at `b`". The prover proved that helper itself, given associativity of addition. It then proved the law using the helper. **[ran]**

The developer cannot state this helper, because `loop0` is not in their code. The translator knows the loop, so **the translator should emit this helper law for every loop that only adds to a total**. The same applies to push-then-reverse and count loops.

## Counterexamples first

### What existing tools do

| Tool | Useful idea |
|---|---|
| [fast-check](https://github.com/dubzzz/fast-check) (TypeScript) | Runs 100 cases by default. Reports a seed and a path that replay the shrunk failure. A run fails when too many inputs miss the precondition; the default limit is 100 skips per run ([source](https://github.com/dubzzz/fast-check/blob/main/packages/fast-check/src/check/runner/configuration/Parameters.ts)). **[read]** |
| [Hypothesis](https://hypothesis.readthedocs.io/en/latest/reference/api.html) (Python) | Has a `filter_too_much` health check for tests that discard most inputs. **[read]** |
| [SmallCheck](https://hackage.haskell.org/package/smallcheck) (Haskell) | Tries every value up to a small depth instead of random ones, because a failing program usually fails on a small input. **[read, search summary]** |
| [Plausible](https://github.com/leanprover-community/plausible) (Lean) | Runs inside the prover. A failed guess prints the input and the guard that applied. Derives generators for user types. **[read]** |
| [QuickChick](https://github.com/QuickChick/QuickChick) (Rocq) | Derives generators that satisfy a precondition, instead of generating and discarding. Has a `MutateCheck` command. **[read]** |
| [Nitpick](https://isabelle.in.tum.de/doc/nitpick.pdf) (Isabelle) | Searches for finite counterexamples with a solver, can run automatically, and labels each result "genuine" or "potentially spurious". **[read]** |

Two results support doing this before any proof:

- A study of 40 Python projects estimated that one property test catches about 50 times as many injected bugs as an average unit test ([OOPSLA 2025](https://2025.splashcon.org/details/OOPSLA/102)). **[read, abstract]**
- EasyProver, a 2026 Lean system, screens statements with Plausible before spending prover time on them ([arXiv 2610.38174](https://arxiv.org/abs/2610.38174)). **[read]**

An interview study of 30 experienced users at Jane Street names the weak spots: writing properties, writing generators, and knowing whether the test was any good ([ICSE 2024](https://cis.upenn.edu/~bcpierce/papers/icse24-pbt-in-practice)). bend-ts already removes the second by generating from types.

### What bend-ts should add to its sampler

`packages/ts/src/runtime/check.ts` already generates from types, uses a seed and shrinks. Five gaps remain:

- **Small cases first.** Try every combination of small values before random ones. For `step`, that covers all state and event pairs.
- **Reuse values.** Many bugs need the same key or amount twice. Draw some inputs from values already drawn in that case. Random strings rarely collide.
- **Preconditions.** Add `implies(pre, () => claim)`. Count how many cases met `pre`, and fail when none did. `PROVE-TS.md` asks for this; `laws.ts` does not have it yet.
- **Shrink `Map` and `Date`.** The current shrinker returns nothing for either.
- **Build the input to fit.** For a precondition like `a <= b`, generate `a` and then `b = a + something`. Do not generate and discard.

### A counterexample can be a checked result too

A false law can be refuted by a Bend proof of its opposite. For a version of `step` where a pay overwrites a refund, this passed `--verdict`: **[ran]**

```python
law refunded_is_final.refuted:
  {P.replay([T.Pay{0n}], T.Refunded{0n}) != T.Refunded{0n} : T.PaymentState}
```

This is useful for testing the translator: the TypeScript and the translation should fail on the same input. The developer should see only the TypeScript values.

## Automatic proof search

### What the older systems teach

- **ACL2** passes each goal through fixed steps: simplify, remove destructors, use equalities, generalize, drop irrelevant parts, and only then induct ([ACL2 docs source](https://github.com/acl2/acl2/blob/master/books/system/doc/acl2-doc.lisp), topic `hints-and-the-waterfall`). **[read]** The order matters: cheap steps go first and induction goes last.
- **HipSpec** guesses lemmas by testing small expressions, proves them, and uses them in the main proof ([overview](https://arxiv.org/abs/2109.03721)). In that paper's experiment on 50 induction problems, Vampire proved 7 alone and 25 with guessed lemmas. HipSpec proved 44 and Zeno 21, by earlier reports. **[read]** Lemmas decide the outcome.
- **CCLemma** looks for lemmas in the stuck goal instead of guessing broadly ([ICFP 2024](https://par.nsf.gov/servlets/purl/10555783)).

From CCLemma's Table 1, with a 60-second limit per law: **[read]**

| Problem set | Laws | CCLemma | HipSpec | CVC4 | TheSy |
|---|---|---|---|---|---|
| IsaPlanner (easy) | 87 | 75 | 77 | 67 | 44 |
| CLAM (medium) | 50 | 38 | 38 | 22 | 34 |
| Optimization (hard) | 96 | 28 | 11 | 18 | 6 |

Simple data-structure laws are largely automatic. Laws needing several unseen lemmas are not.

**Rippling** steers rewriting so the goal moves toward the induction hypothesis. The CLAM figures come from that line of work.

**Equality saturation** keeps every equal form of an expression at once, instead of choosing one rewrite order ([egg](https://arxiv.org/abs/2004.03082)). Lean's `egg` tactic built on it is now deprecated in favor of Lean's `grind` ([repo](https://github.com/marcusrossel/lean-egg)). **[read]** `grind` combines equality reasoning, case analysis and arithmetic solvers, and outputs ordinary proof terms ([docs](https://lean-lang.org/doc/reference/latest/The--grind--tactic/)). **[read]**

### What fits outside Bend's checker

| Method | Fit for Bend |
|---|---|
| Computation (`{==}`) | Free. Try it on every law. |
| Case split plus induction | Works now. Follows directly from the types. |
| Rewriting with known laws | Works now. Each step is one `%` line. |
| Lemma guessing | Good second step. Sample guesses on the TypeScript or the translation, keep the ones that hold, then prove them. |
| Equality saturation | Worth adding when rewrite order becomes the blocker. Needs an engine that records why two terms are equal, so each step can be printed as a `%` line. |
| Proof by reflection | Write a checked simplifier in Bend, prove it once, and let computation do the rest. Best long-term answer for `Nat` and `Int` sums. **[unverified]** for Bend's speed on this. |
| Full rippling, Zeno, ACL2 | Use the ideas. Their code targets other logics. |

## SMT solvers

There are two ways to use one:

- **Trust it.** Dafny hands its proofs to an SMT solver ([Laurel paper](https://arxiv.org/abs/2405.16792)). This gives strong automation, and the solver becomes part of what must be trusted.
- **Check it.** The solver returns a proof, and another tool rebuilds it for a small checker. Isabelle's Sledgehammer, [SMTCoq](https://github.com/smtcoq/smtcoq) and [lean-smt](https://arxiv.org/abs/2505.15796) do this. [Alethe](https://arxiv.org/abs/2107.02354) is a shared proof format for it.

Rebuilding is real work. lean-smt reimplemented about 200 of cvc5's proof rules, roughly 30% of them. On its standalone test it fully verified 15,271 proofs, or 71%. **[read]**

Trusting a solver also brings unstable results. Mariposa changed 17,043 verification queries in ways that keep their meaning, and 2.6% became unreliable under a recent Z3 ([paper](https://www.andrew.cmu.edu/user/bparno/papers/mariposa.pdf), [summary](https://www.cs.cmu.edu/~csd-phd-blog/2024/mariposa/)). **[read, summary]** Bend has no such randomness: the same file gives the same answer.

**For bend-ts:**

- Do not put a solver in the trusted part.
- Later, use one to find rare counterexamples in arithmetic, such as a rounding error at one exact amount. Run its answer through the original TypeScript. If the TypeScript law fails, it is a real counterexample. If not, discard it.
- Do not build proof reconstruction now. Bend's Base has almost no arithmetic or order laws to build it from. The same effort spent on a bounds and sums library helps every law.

## Language models writing proofs

### Published results

| Date | System or benchmark | Result |
|---|---|---|
| 2024-06 | [DafnyBench](https://arxiv.org/abs/2406.08467), 750+ programs | Best model 68% |
| 2024-09 | [AutoVerus](https://arxiv.org/abs/2409.13082), 150 tasks | Over 90%, more than half within 30 seconds or 3 calls |
| 2025-05 | [VERINA](https://arxiv.org/abs/2505.23135), 189 Lean tasks | 4.9% of proofs in one try |
| 2025-09 | [Vericoding](https://arxiv.org/abs/2509.22908), 12,504 specs | Dafny 82%, Verus 44%, Lean 27% |
| 2026-02 | [AlgoVeri](https://arxiv.org/abs/2602.09464), 77 algorithms, same contracts | Dafny 40.3%, Verus 24.7%, Lean 7.8% |
| 2026-05 | [CLEVER audit](https://arxiv.org/abs/2605.23772), 161 Lean tasks | Up to 96.2% on tasks with sound premises. The authors found 80 of 161 reference specs arguably wrong. |
| 2026-05 | [Agent-guided search](https://arxiv.org/abs/2605.27485), 423 Lean specs | 95.0% with 50 model calls |
| 2026-09 | [Vero](https://rdi.berkeley.edu/blog/vero), 43 Lean repositories | Best agent fully solves 27 of 43, and 87.3% of single specs |
| 2026-10 | [EasyProver](https://arxiv.org/abs/2610.38174) | All 189 VERINA tasks proved or refuted. 52.7% of 2,000 statements about real translated Rust. |
| 2026-11 (v3) | [VeruSAGE](https://arxiv.org/abs/2512.18436), 849 systems tasks | Best model 94%, average 15.3 minutes and $13.65 per task |

I did not find a comparable current benchmark for Rocq or Isabelle. An older Isabelle result, [Baldur](https://arxiv.org/abs/2303.04910) (2023), proved 65.7% of 6,336 theorems together with Thor, and showed that feeding back the error message helps.

What this means for us:

- **Translated code is harder than textbook tasks.** EasyProver's 52.7% is on code translated from Rust into a proof language, which is the closest match to bend-ts.
- **Deep chains of helpers fail.** Vero reports 83.9% success on specs with no helper and 50.6% at depth four or more. **[read]**
- **Removing human lemmas costs success and money.** On 460 VeruSAGE tasks, the best model fell from 92% to 87%, at $52 per task. **[read]**
- **Trying again matters more than the first answer.** In VeruSAGE, Sonnet 4.5 was right first time on only 3% of tasks. It succeeded on 81% after repeated runs. **[read]**

### Bend specifically

- I found no published success rate for models writing Bend proofs. **[unverified that none exists]**
- Bend's authors sell a proving agent, BendAI, named in the [changelog](https://github.com/bendlang/bend/blob/main/CHANGELOG.md). I found no measured results for it.
- One aggregator page reports a team whose agent proposed about 20 laws, 4 of them false ([Digg](https://digg.com/ai/ldkabmfy)). This is one secondhand anecdote.
- Bend is new, so models have seen little of it. AlgoVeri found that models get stuck on syntax in Verus and Lean. Expect the same. The repair loop should include `bend guide`, Base's laws and working proofs from the same project.

### How the loop should work

1. Input: the fixed law, the translated functions, available laws, the goal, and the attempts so far.
2. Ask for a proof with holes (`?name`) first, then fill each hole. Sketching first raised one prover from 20.9% to 39.3% on competition problems ([DSP](https://arxiv.org/abs/2210.12283)). **[read]**
3. Run Bend. Send back the exact expected and observed terms.
4. Give each hole to the automatic search before asking the model again.
5. Allow new helper laws. Sample each one before trying to prove it.
6. Feed counterexamples back when a helper is false. [ExVerus](https://arxiv.org/abs/2603.25810) reports better accuracy and token use from this. **[read]**
7. Stop at a budget, keep the best partial proof, and show the remaining goal.

Better: ask the model for **TypeScript helper laws**, and let the search write all the Bend. A person can review a helper law. Nobody will review a page of rewrites.

### Stopping a model from cheating

A checker proves only the statement it is given. Known tricks are changing the statement, adding an axiom, and relying on code that skips checks. A NeurIPS 2026 paper shows that blocklists miss some of these, with agents fooling up to 39.1% of tasks in one test setup ([abstract](https://neurips.cc/virtual/2026/171449)). **[read, abstract]**

EasyProver's rule is a good model: freeze everything up to the statement, allow edits only in the proof, and check the assumptions used. **[read]** For bend-ts:

- The build generates the law statements from TypeScript. The model never writes them.
- The model returns only `def` bodies and helper laws. The build puts them into a fresh folder it generated itself.
- Reject `@unsafe`, the `def f?` form, foreign imports, and any import outside an allowed list.
- Require `--verdict`. Bend refuses a proof that relies on `@unsafe` and names the def. **[ran]**
- Refuse changes to the TypeScript function during a proof run.

## Helping people write good laws

### A catalogue

Offer these as snippets or suggestions, based on the function's type:

| Kind | Example for payments | Likely effort |
|---|---|---|
| Final state | Nothing changes a refunded payment | None |
| Applying twice | The same event twice equals once | None |
| First one wins | A second pay keeps the first amount | None |
| Empty input | An empty cart costs zero | None |
| One more item | A new line adds price times quantity | None or a generated helper |
| Split and join | Subtotal of two carts joined is the sum | Library lemma |
| Conserved total | A transfer leaves the sum unchanged | Hint or proof |
| Limit | A refund never exceeds what was paid | Bounds library |
| Round trip | Decode after encode gives the value back | Varies |
| Order does not matter | Two adjustments in either order | Library lemma or proof |

"Events commute" is false for `step`. The catalogue must send suggestions through the sampler and never present them as facts.

### Suggesting laws

- [Daikon](https://homes.cs.washington.edu/~mernst/pubs/daikon-tool-scp2007.pdf) watches runs and reports properties that held, such as ranges and ordering. These are only "likely". They depend on the tests that ran. **[read]**
- Models can turn comments into checkable postconditions that are often correct and catch bugs ([nl2postcond](https://arxiv.org/abs/2310.01831)). **[read, abstract]**
- For bend-ts: suggest, sample, then ask the developer to accept each law. Never add one silently. A law inferred from the code will happily describe the bug.

### Checking that laws are worth having

**Vacuous laws.** Bend accepts them. I proved that a payment has 999 refundable cents for every `n` below zero, and `--verdict` passed, because no `Nat` is below zero. **[ran]** IBM's model-checking group reports that one common form of this always pointed to a real problem ([CONCUR 2007](https://rd.springer.com/chapter/10.1007/978-3-540-74407-8_33)). **[read, search summary]** Require at least one sampled case that meets the precondition. Dafny has a comparable warning, `--warn-contradictory-assumptions` ([docs](https://github.com/dafny-lang/dafny/blob/master/docs/DafnyRef/UserGuide.md)). **[read]**

**Weak laws.** Change the code slightly and see whether any law notices. [MutDafny](https://arxiv.org/abs/2511.15403) did this on 794 Dafny programs. Hand analysis of part of the results found five weak real-world specs. **[read]**

I did the same to `step`, replacing the result of one branch at a time. **[ran]**

- 36 changed versions, 16 still proved against all eight laws.
- Among those 16, `refund` on a paid payment could return `paid`, `pending`, `failed` or `refunded` with amount zero.
- Those five are exactly what the newer `refund_returns_the_amount` law excludes. The other 11 concern refunding or declining a pending payment, and declining a paid one.

The message to a developer would be:

```text
Your laws allow this change to step (src/payments.ts):
  a declined paid payment becomes "pending"
No law says what "decline" does to a paid payment.
```

## Keeping proofs working when the code changes

### What the field reports

- The seL4 kernel team found that small local changes cost little to re-verify, roughly in proportion to the change. One new system call took a day to build and under a week to re-prove. A large cross-cutting change touched about 12% of existing code, added 37%, and cost 1.5 to 2 person-years to re-verify ([paper, section 5.2](https://www.read.seas.harvard.edu/~kohler/class/cs260r-s17/klein10sel4.pdf)). **[read]**
- Proof repair tools can update proofs when a type changes to an equivalent one ([PUMPKIN Pi](https://arxiv.org/abs/2010.00774)). **[read]**
- I found no reliable figure for "proof lines changed per code line changed". **[unverified]**

### What I saw here

| Change to the code | Handwritten proof | Search |
|---|---|---|
| `step` checks the event first, same behavior | `refunded_is_final` fails | All eight proved again |
| `subtotal` becomes a running total, same result | `line_adds_price_times_qty` fails | Proved, once the loop helper is available |
| A pay overwrites a refund (a bug) | `refunded_is_final` fails | Correctly finds nothing |

Bend prints this for both the first and third row: **[ran]**

```text
- expected : {P.replay(rest, P.step(T.Refunded{n}, e)) == T.Refunded{n} : T.PaymentState}
- observed : {P.replay(rest, T.Refunded{n}) == T.Refunded{n} : T.PaymentState}
```

### The rule for bend-ts

**The law in TypeScript is the only thing a person maintains.** Proofs are a cache.

When a function changes, the build does this per affected law:

1. Sample the law on the new TypeScript. If it fails, show the input and stop.
2. Recheck the stored proof.
3. If it fails, search again, trying the last successful plan first (for example "induct on `events`, split the event").
4. If that fails and it is allowed, run the model loop.
5. If that fails, show the goal in TypeScript terms.

Store generated proofs in a generated file and commit it. Then CI only checks them. It needs no search, no model and no network. Never edit that file by hand.

A handwritten Bend proof stays possible, in its own file. When one exists, still try the search on every change, and tell the developer when their proof is no longer needed.

## Showing the developer what is wrong

### What studies report

- In a study of LiquidHaskell with 19 people, nine barriers came up, including unhelpful errors, unclear limits of the automation, and setup ([PLDI 2025](https://catarinagamboa.github.io/papers/pre_print_barriers_liquid_types.pdf)). **[read]**
- In a survey about verification languages, 64.5% struggled to design a proof strategy ([arXiv 2506.23696](https://arxiv.org/abs/2506.23696)). **[read]**
- Eight experts ran their verifiers 3.4 times a minute in F* and 9.1 in Verus ([arXiv 2508.02733](https://arxiv.org/abs/2508.02733)). **[read]** Feedback must be quick enough for that rhythm.
- At Facebook, the same static analysis had a fix rate near 0% as a separate report, and over 70% as comments during code review ([CACM 2019](https://discovery.ucl.ac.uk/10084236/1/O%27Hearn%20AAM%20scaling-static-analysis-at-facebook.pdf)). **[read]** Results belong where the developer is working.

### What other tools do

- Lean shows the current goal beside the cursor. Plausible prints counterexample values in the same place.
- Dafny verifies in the background and caches results per task ([Dafny IDE](https://arxiv.org/abs/1404.6602)). **[read]** It can extract a counterexample, but its manual says to treat that as a hint, because it may not violate the assertion. **[read]** bend-ts can do better, since it runs the real function.
- Verus has a guide to narrowing down failed proofs ([guide](https://verus-lang.github.io/verus/guide/develop_proofs.html)). I did not review it closely.

### Goals in TypeScript terms

Each part of a Bend goal came from something the translator already knows. `packages/core/src/host-ir.ts` keeps a source position on every expression. So the build can translate a goal back:

| In the Bend goal | Show |
|---|---|
| `T.Refunded{n}` | `{ status: "refunded", amountCents: n }` |
| `P.step(x, e)` | `step(x, e)`, linked to `src/payments.ts` |
| `P.subtotal.loop0(rest, t)` | "the loop at line 12, with `total = t` and `rest` still to go" |
| A case split | "when `event.type` is `"pay"`" |
| Induction hypothesis | "assuming this holds for the remaining events" |

A false law should look like this. The format is a proposal and nothing prints it yet:

```text
refunded_is_final is false                      src/payments.laws.ts:14

  events = [{ type: "pay", amountCents: 0 }]
  n      = 0

  replay(events, { status: "refunded", amountCents: 0 })
    returned  { status: "paid", amountCents: 0 }
    expected  { status: "refunded", amountCents: 0 }

  step took the "pay" branch at src/payments.ts:27
  Replay: bend-ts check --seed 81723
```

An unproved law should look different:

```text
amount_kept is not proved yet                   src/payments.laws.ts:21
  5,000 cases passed. No counterexample.

  Proved: no events left
  Proved: next event is "pay"
  Proved: next event is "decline"
  Stuck:  next event is "refund"

  Still to show, for any remaining events:
    amount(replay(rest, { status: "refunded", amountCents: a }))  is  a

  It would help to know what replay does to a refunded payment.
  Try a law like:  eq(replay(events, { status: "refunded", amountCents: n }), ...)
```

I ran this exact case. The search fails on `amount_kept` alone and succeeds once `refunded_is_final` is available. **[ran]**

If a goal contains something with no TypeScript name, say so and link the generated Bend. Hiding it would be worse.

## The pipeline

A Bend term that Bend accepts is the only thing that counts as "proved". A sampled counterexample stops the build but is not a proof of anything beyond that input.

| Stage | What it does | Payment laws it settles |
|---|---|---|
| 0. Sample | Runs the law on the original TypeScript, small cases first. Counts precondition hits. | Proves none. Caught the broken `step` and the false law tried here |
| 1. Compute | Tries `{==}` | `first_pay_wins`, `refund_returns_the_amount`, `empty_cart_is_free`, `net_of_nothing_is_zero`, `line_adds_price_times_qty` (recursive version) |
| 2. Templates | Splits finite cases. Adds generated helper laws for known loop shapes. | "Same event twice", `line_adds_price_times_qty` (loop version) |
| 3. Search | Induction, then rewriting with the library and the project's own proved laws | `refunded_is_final`, `failed_is_final`, `nothing_left_after_refund`, `charge_and_reversal_cancel`, `amount_kept` |
| 4. Model | Proposes TypeScript helper laws first and Bend second. Off unless enabled. | None needed. Candidates: `net` of joined lists, `Map` balance laws |
| 5. Person | Adds a helper law in TypeScript. As a last resort, writes Bend. | None needed |

Details that matter:

- **The current sampler already does stage 0 for these laws.** I ran `runChecks` from `check.ts` against the real TypeScript `step`, and against a copy where a pay overwrites a refund. Over three seeds of 200 cases, the good `step` passed and the broken one failed `refunded_is_final` every time. The shrunk input was always `[{ type: "pay", amountCents: 0 }], 0`. A deliberately false law, "the last pay wins", failed on `0, 1`. **[ran]**
- **Laws feed laws.** Try every law, add the proved ones to the pool, and retry the rest until nothing new is proved. `refunded_is_final` unlocks two others.
- **No circular proofs.** Bend requires a def to come after the ones it uses, so the build must write laws in the order they were proved.
- **Same result each time.** Bound the search by number of checks, not by seconds, so a slow CI machine gets the same answer.

### What the developer writes

Normal case, nothing but the law:

```ts
export const refunded_is_final = law((events: PaymentEvent[], n: Nat) =>
  eq(replay(events, { status: "refunded", amountCents: n }), { status: "refunded", amountCents: n }));
```

A hint, only when the search needs help. This is proposed syntax:

```ts
export const amount_kept = law(
  (events: PaymentEvent[], a: Nat) => eq(amount(replay(events, paid(a))), a),
  { using: [refunded_is_final] },
);
```

`using` refers to a real exported law, so renaming works and TypeScript catches a typo. In one project the search should try every law anyway. The hint mainly saves time and helps with large projects.

## What this means for bend-bridge

In order:

1. **Try `{==}` before asking for a proof.** In `packages/ts/src/generator/build.ts`, a law with no proof stops the build and prints a stub. Try computation first. The current example would then need no `proofs.bend`.
2. **Add the search as its own part of `packages/core`.** It takes laws, translated functions and a way to run Bend, and returns proof text or the stuck goal. It needs the term type in `bend-term.ts` and a reader for the goals Bend prints. The prototype shows a small version is enough to start.
3. **Treat proofs as generated.** One generated, committed proof file, plus an optional handwritten one. Update the lock to cover both.
4. **Emit helper laws with loops.** Do this in the same slice that adds loops to the translator. Without it, the first ordinary `total +=` loop will need a hard proof.
5. **Grow the lemma library before adding a model.** First: `Nat` and `Int` addition (associative, commutative), order and bounds, multiplication over addition, list join, and `Map` get after set. Each one removes work for every project.
6. **Say "false", "not proved yet" and "proved" as three different results.** Only sampling can say false. Never print a raw Bend goal as the main message.
7. **Report weak laws.** Change `step`-like branches in the TypeScript, sample the laws, and list changes that no law caught. This needs no prover, so it can ship early.
8. **Add the model last, and off by default.** It should return TypeScript helper laws where possible. Keep the build working with no API key.
9. **Leave SMT out for now.** Revisit it for counterexamples when bounded arithmetic such as `quote` arrives.

**Speed targets**, as proposals: sampling under a second on save, stored proofs rechecked in a second or two, search in the background with results shown per law. One Bend process per attempt costs about 0.25 seconds, so attempts should run in parallel or in one long-lived process.

## Where this disagrees with the current docs

- `docs/slices/S1-step.md` says the developer writes "the proof, in `bend/payments-proofs.bend`". For that slice's own law, no proof text is needed. The owner's "no double writing" rule also argues against it as the normal path.
- `docs/PROVE-TS.md` describes "owned proofs" kept beside regenerated statements. Owned proofs still copy the shape of generated code, and a harmless refactor breaks them. Owned laws with generated proofs avoid that.
- `docs/PROVE-TS.md` expects the loop slice to need "an induction proof with a recipe". That holds for `replay`. A running total also needs a helper law, which the docs do not mention.
- `examples/payments/bend/LAWS.bend` suggests `line_adds_price_times_qty` is trivial. Under the documented loop translation it is not.
- `PROVE-TS.md` asks to show the failing goal with its source branch. I agree, and would put the sampler's verdict above it, because the goal alone cannot say whether the law is false.

## Open questions

1. Can the search keep one Bend process open? Bend's CLI has no such mode that I found. Using Bend's TypeScript source directly would be faster but ties us to its internals.
2. How stable is the goal text Bend prints? The search reads it. A Bend upgrade could change it, so it needs tests.
3. How far does the search get on real TypeScript? Eight laws from one example is a small sample, and I knew them beforehand. Collect 50 or more laws from real projects and measure.
4. Can the generated loop helper cover early exits (`break`, `return`)? I tested only a plain loop.
5. Which model works best on Bend, and what does it cost? Nothing is published. Measure on the laws the search cannot do.
6. How should a developer state an invariant for a loop when it is not visible as a function? A named helper function in TypeScript works today. A dedicated form may be clearer.
7. How should laws with preconditions be searched? The prototype handles only plain equalities.

## Sources

Local: `docs/PROVE-TS.md`, `docs/slices/S1-step.md`, `examples/payments/`, `packages/core/bend/int.bend`, `packages/core/src/host-ir.ts`, `packages/ts/src/runtime/check.ts`, `packages/ts/src/generator/build.ts`, and the `bend guide` text for 2.0.41.

Bend: [repository and README](https://github.com/bendlang/bend), [changelog](https://github.com/bendlang/bend/blob/main/CHANGELOG.md), [Digg item (secondhand)](https://digg.com/ai/ldkabmfy).

Testing and counterexamples: [fast-check](https://github.com/dubzzz/fast-check), [Hypothesis](https://hypothesis.readthedocs.io/en/latest/reference/api.html), [SmallCheck](https://hackage.haskell.org/package/smallcheck), [Plausible](https://github.com/leanprover-community/plausible), [QuickChick](https://github.com/QuickChick/QuickChick), [Nitpick](https://isabelle.in.tum.de/doc/nitpick.pdf), [PBT in practice](https://cis.upenn.edu/~bcpierce/papers/icse24-pbt-in-practice), [PBT in Python](https://2025.splashcon.org/details/OOPSLA/102).

Automatic proof: [ACL2 docs source](https://github.com/acl2/acl2/blob/master/books/system/doc/acl2-doc.lisp), [theory exploration overview](https://arxiv.org/abs/2109.03721), [CCLemma](https://par.nsf.gov/servlets/purl/10555783), [egg](https://arxiv.org/abs/2004.03082), [lean-egg](https://github.com/marcusrossel/lean-egg), [Lean grind](https://lean-lang.org/doc/reference/latest/The--grind--tactic/).

SMT: [lean-smt](https://arxiv.org/abs/2505.15796), [SMTCoq](https://github.com/smtcoq/smtcoq), [Alethe](https://arxiv.org/abs/2107.02354), [Mariposa](https://www.cs.cmu.edu/~csd-phd-blog/2024/mariposa/), [Laurel](https://arxiv.org/abs/2405.16792).

Models: [DafnyBench](https://arxiv.org/abs/2406.08467), [AutoVerus](https://arxiv.org/abs/2409.13082), [VERINA](https://arxiv.org/abs/2505.23135), [Vericoding](https://arxiv.org/abs/2509.22908), [AlgoVeri](https://arxiv.org/abs/2602.09464), [CLEVER audit](https://arxiv.org/abs/2605.23772), [Agent-guided search](https://arxiv.org/abs/2605.27485), [Vero](https://rdi.berkeley.edu/blog/vero), [EasyProver](https://arxiv.org/abs/2610.38174), [VeruSAGE](https://arxiv.org/abs/2512.18436), [Baldur](https://arxiv.org/abs/2303.04910), [Draft, Sketch, and Prove](https://arxiv.org/abs/2210.12283), [ExVerus](https://arxiv.org/abs/2603.25810), [Beyond "assume false"](https://neurips.cc/virtual/2026/171449).

Laws and upkeep: [Daikon](https://homes.cs.washington.edu/~mernst/pubs/daikon-tool-scp2007.pdf), [nl2postcond](https://arxiv.org/abs/2310.01831), [MutDafny](https://arxiv.org/abs/2511.15403), [vacuity at IBM](https://rd.springer.com/chapter/10.1007/978-3-540-74407-8_33), [seL4](https://www.read.seas.harvard.edu/~kohler/class/cs260r-s17/klein10sel4.pdf), [PUMPKIN Pi](https://arxiv.org/abs/2010.00774).

Developer experience: [Liquid types barriers](https://catarinagamboa.github.io/papers/pre_print_barriers_liquid_types.pdf), [verification language survey](https://arxiv.org/abs/2506.23696), [expert proof writing](https://arxiv.org/abs/2508.02733), [Dafny IDE](https://arxiv.org/abs/1404.6602), [Dafny user guide](https://github.com/dafny-lang/dafny/blob/master/docs/DafnyRef/UserGuide.md), [Verus guide](https://verus-lang.github.io/verus/guide/develop_proofs.html), [Infer at Facebook](https://discovery.ucl.ac.uk/10084236/1/O%27Hearn%20AAM%20scaling-static-analysis-at-facebook.pdf).
