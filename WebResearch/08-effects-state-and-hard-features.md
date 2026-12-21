# Effects, state and other hard features: what a pure prover can check, and in what order

Survey material, checked 2026-12-21. It recommends, it does not decide. The live plan is [docs/PROVE-TS.md](../docs/PROVE-TS.md).

How to read the evidence: a claim with a link comes from that page. "Tested" means I ran the snippet on the installed Bend 2.0.41 and `--verdict` (Bend's second, Lean-proven checker) accepted it, or the stated error came back. "Unverified" and "judgment" mean what they say.

## Summary

1. **Turn effects into data before Bend sees them.** Errors become result values. Object state becomes a record. Answers from outside become inputs. Every technique below that is realistic in Bend is a form of this.
2. **Bend's own `IO` type cannot be used in proven code.** One foreign effect makes `bend` report SOME PROOFS FAIL and name every def that depends on it, with or without `--verdict` (tested). The translator must never emit `IO` into a proof file.
3. **An outside call can become an extra function parameter.** `const rate = await getRate()` turns into a parameter `rate`. Bend laws hold for all parameters, so the law is proven for every answer the service could give. LemmaScript does the same thing in Dafny with its `havoc` and `autohavoc` markers ([SPEC 2.10 to 2.12](https://github.com/midspiral/LemmaScript/blob/main/SPEC.md)). This is the cheapest way into real code.
4. **Classes and reducers pay the most for business code.** A class becomes a state record, an operation type and an `apply` function. One induction then proves an invariant over every sequence of calls. Tested on a payment: "never refunds more than was paid" took 83 non-blank lines in total.
5. **The textbook encoding of effects does not fit Bend.** A free monad (a program stored as a tree of requests with functions for "what comes next") fails Bend's termination check as soon as you write its `bind`. It runs with a fuel counter. A plain step function, `state + answer -> next state`, needs no fuel and proves easily (all tested).
6. **Skip heap logics.** Separation logic, Iris and Viper need a proof mode or an automatic solver, and Bend has no tactics. Refuse shared mutation, and handle mutation of fresh, unshared values by rebuilding them.
7. **Bend can prove small async races, and can prove the fix.** I proved that two interleaved withdrawals both succeed on a balance of 1, and that an atomic update stops this under every schedule. Larger protocols belong in a model checker such as Quint, P or TLC.
8. **No tool found splits an effectful TypeScript function into a pure core and a shell automatically.** The parts exist: purity analysis for JavaScript, and "fine slicing" for Java and Cobol. bend-bridge should start with the extra-parameter rule, which needs no code change from the user.
9. **Assumptions about services must be visible and satisfiable.** Bend has no axioms, so an assumed fact has to be a hypothesis of the law (tested). If no implementation can meet the hypothesis, the law is true and useless. Require a working fake for each assumption.

## Terms used throughout

- **Effect**: anything a function does besides return a value: throw, change shared state, read a clock, call a service.
- **Invariant**: a fact that is true at the start and that every step keeps true.
- **Precondition / postcondition**: what must hold before a call, and what then holds after it.
- **Pure core / shell**: the core decides using only its inputs. The shell does the I/O and calls the core.
- **Port**: an interface the app passes in to reach something outside, such as `PaymentGateway`.
- **SMT solver**: a program, such as Z3, that decides many logic formulas automatically. Dafny, Viper and Verus depend on one. Bend does not have one.
- **Tactic**: a proof command that searches or rewrites for you. Lean and Rocq have them. Bend does not.

## 1. Exceptions, errors and panics

### Two meanings of "throw"

Tools split failures into two groups, and bend-bridge needs the same split.

| Kind | Example | What it becomes |
| --- | --- | --- |
| Expected failure | insufficient funds, not found | A value: `Fail{TooMuch{}}` |
| Bug | "unreachable", broken assumption | A proof obligation: show this line is never reached |

- The Effect library for TypeScript uses this split. It tracks expected errors in the type and treats "defects" as failures you normally do not recover from ([docs](https://effect.website/docs/error-management/expected-errors/)).
- LemmaScript takes the bug reading for all of them. `throw new Error(...)` becomes `assert false` ([SPEC](https://github.com/midspiral/LemmaScript/blob/main/SPEC.md)). hax does this for Rust panics and Aeneas takes the value reading (see [the translation notes](../docs/research/ts-to-bend-translation.md)).
- Lean's `vcgen` lets a specification carry two postconditions, one for success and one for exceptions. If you leave out the second one, the program must be proven not to throw ([tutorial](https://lean-lang.org/doc/tutorials/latest/vcgen/)). That is a good default to copy.

### TypeScript

```ts
if (state.status !== "paid") throw new NotPaid();
if (back + n > amt) throw new TooMuch();
return { ...state, back: back + n };
```

```python
def refund.go(ok: Bool, amt: Nat, back: Nat, n: Nat) -> Result<&2, &2, Err, Pay>:
  match ok:
    case False{}: Fail{TooMuch{}}
    case True{}: Done{Paid{amt, Nat.add(n, back)}}

def refund(p: Pay, +n: Nat) -> Result<&2, &2, Err, Pay>:
  match p:
    case Pending{}: Fail{NotPaid{}}
    case Paid{+amt, +back}: refund.go(Nat.is_le(Nat.add(n, back), amt), amt, back, n)
```

Tested. Base already has `Result` with `bind` and `pure`, so `do` blocks work for chains of calls that can fail.

Rules the translator needs:

- TypeScript types do not say what a function throws. Collect the thrown classes from the body and from translated callees into one generated error type.
- Accept `throw new KnownClass(fields)` where the class carries plain data. Refuse `throw someValue`, and errors compared by message or stack.
- `try { f() } catch (e) { ... }` is a `match` on the result, accepted when `f` is translated. If the body assigns locals before failing, the `catch` arm must see the values at the point of failure, so those locals travel in the failure value.
- `finally` is copied to each exit. Refuse a `finally` that returns or throws, since it replaces the original outcome.
- The generated binding throws the original class again, so callers see no change. The comparison run must compare failures as well as results.

### Go

Go's `(value, error)` pair looks like a `Result`, but both halves can matter together. `io.Reader` may return bytes and a non-nil error from the same call, and callers are told to process the bytes first ([docs](https://pkg.go.dev/io#Reader)). I tested that collapsing the pair into `Result` makes `(3, EOF)` equal to `(0, EOF)`.

So translate the pair as a pair. Convert it to `Result` only when every return in the function is either `(zero value, err)` or `(value, nil)`. Go's convention is that a package may panic internally but its public API returns explicit errors ([Go blog](https://go.dev/blog/defer-panic-and-recover)), so treat `panic` as "must be unreachable" and refuse `recover` at first.

### Partial functions and preconditions

A function that only works for some inputs needs a stated precondition. A Bend law can take one (`for y: B where P(y)`, per the [guide](https://github.com/bendlang/bend/blob/main/guide/GUIDE.md)). At run time, something must check it. LemmaScript ships a separate tool that writes a `*.guarded.ts` wrapper to check `requires` clauses at app boundaries ([README](https://github.com/midspiral/LemmaScript)). bend-bridge's generated binding is the natural place for the same check.

## 2. State and the heap

| Technique | In plain words | Realistic in Bend? |
| --- | --- | --- |
| Rebinding locals | `x = x + 1` makes a new `x` | Yes, planned |
| State passing | The function takes the old state and returns the new one | Yes. The main technique |
| State monad | The same, with a `bind` that hides the passing | Possible, little gain. Generated code can pass state directly |
| Fresh-object analysis | If only this function can see an object, changing it equals making a new one | Yes, as a check in the frontend |
| Ownership (Rust) | The compiler already proves nobody else can see the value | Yes for Rust. TypeScript and Go have no such proof |
| Explicit heap | Memory is a map from address to value | Expressible, expensive |
| Separation logic, Iris | Formulas say which piece of memory you own | No |
| Implicit dynamic frames (Viper) | The same idea with permissions beside ordinary formulas | No |

**Why ownership works.** Aeneas uses Rust's rules to translate programs with "no notion of memory, addresses or pointer arithmetic", as long as they avoid interior mutability and unsafe code ([paper](https://arxiv.org/abs/2206.07185)). TypeScript offers no such help, so the frontend has to show freshness itself.

**Fresh-object analysis is proven practical.** ariadne changes an object in place only if the function created it and it has not escaped. It also has a proof that its shared-object model equals its value model for its class subset ([LANGUAGE.md](https://github.com/nathsou/ariadne/blob/main/docs/LANGUAGE.md)). A JavaScript purity analysis found that tracking freshness makes its results more precise ([Nicolay et al.](https://qstievenart.gitlab.io/pdfs/jsep2017.pdf)).

**Explicit heap.** I tested the basic fact that writing address `i` leaves address `j` alone. It is a short induction. The trouble is what follows. Without separation, every law about two objects needs "these addresses differ" as a hypothesis, for every pair. Reynolds shows this style "scales poorly" even in a two-list example, and separation logic exists to fix it ([paper](https://www.cs.cmu.edu/~jcr/seplogic.pdf)).

**Separation logic.** Its `P * Q` says that P and Q hold for disjoint parts of memory. The frame rule then says a proof about the part you touch leaves the rest unchanged ([same paper](https://www.cs.cmu.edu/~jcr/seplogic.pdf)). Iris extends this to concurrent programs, and people use it through a set of Rocq tactics called the Iris Proof Mode ([site](https://iris-project.org/)). A Lean port exists and has its own tactics ([iris-lean](https://github.com/leanprover-community/iris-lean)). Building the logic in Bend would be a research project, and using it without tactics would be painful (judgment).

**Viper and Gobra.** Viper tracks a permission for each field. A call gives up the callee's precondition ("exhale") and receives its postcondition ("inhale") ([paper](https://arxiv.org/pdf/1603.00649)). Gobra verifies Go this way, including channels and interfaces ([paper](https://arxiv.org/abs/2105.13840)). If someone needs proofs about pointer-heavy concurrent Go, Gobra is the right referral.

## 3. Reasoning about effects in general

**Weakest precondition (WP).** Work backwards. Given the result you want, compute the least you must know beforehand. For `x = x + 1` with goal `x > 5`, the WP is `x > 4`. For code that can fail, you state a goal for success and one for failure.

The definition and its key rule fit in Bend. Tested:

```python
def wp(r: Result<&2, &2, Nat, Nat>, Q: Nat -> Type, F: Nat -> Type) -> Type:
  match r:
    case Fail{e}: F(e)
    case Done{a}: Q(a)

# To prove "r then f", prove r with "f works" as its goal.
law wp_bind:
  for r: Result<&2, &2, Nat, Nat>
  for -f: Nat -> Result<&2, &2, Nat, Nat>
  for -Q: Nat -> Type
  for -F: Nat -> Type
  for h: wp(r, a => wp(f(a), Q, F), F)
  wp(bindr(r, f), Q, F)
def wp_bind(r, f, Q, F, h):
  match r:
    case Fail{e}: h
    case Done{a}: h
```

What Bend lacks is the program that applies the rule at each step and discharges the leftovers. bend-bridge would have to generate those proof terms.

**Lean's `mvcgen` and Std.Do.** This is that program for Lean. It walks an imperative program, applies known specifications, asks for loop invariants and leaves smaller goals. It has been superseded by `vcgen`, and new code should use that ([Lean reference](https://lean-lang.org/doc/reference/latest/The--mvcgen--tactic/)). Copy the idea, which is one specification per function so that callers never unfold the body.

**Dijkstra monads (F\*).** The type of an effectful program carries its WP. The type checker computes the WP and sends it to an SMT solver. The 2019 paper covers exceptions, nondeterminism, state, I/O and general recursion ([paper](https://arxiv.org/abs/1903.01237)). Bend could state such types, but the user would write each obligation by hand. Skip.

**Free monads.** A program is data: "ask X, then continue with this function". Swierstra and Baanen give WPs to free monads for exceptions, state, nondeterminism and recursion, in Agda ([paper](https://webspace.science.uu.nl/~swier004/publications/2019-icfp-anne.pdf)). In Bend I tested:

- `bind` over `Get{next: Nat -> Prog<R>}` is **refused**: "expected: a call smaller than bind(...)". Bend's checker does not count `next(v)` as a smaller part of the program.
- An interpreter with a `Nat` fuel argument is accepted, and small laws about it check.
- Closures can be called at most once, which rules out handlers that resume twice.

**Interaction trees.** Free monads that may run forever. They depend on coinduction, meaning infinite data with its own proof rules ([paper](https://arxiv.org/abs/1906.00046)). Bend requires termination and the guide describes no coinductive types. Use a fuel counter or a finite list of events.

**Algebraic effects.** Code performs named operations and a handler gives them meaning. This is a clean way to think about ports. As an encoding it has the free monad's problems.

| Approach | Cost in Bend (judgment) | Use it? |
| --- | --- | --- |
| Result plus step function | Small. Ordinary `match` and induction | Yes |
| WP rules for `Result` | Medium. Rules are easy, applying them needs generated proofs | Later, inside generated proofs |
| Free monad with fuel | Medium. Every law must also mention fuel | No |
| Dijkstra monads | Large. No solver to discharge the obligations | No |
| Interaction trees | Large. No coinduction | No |

## 4. I/O and outside services

### Unknown answers as parameters

```ts
async function transfer(id: string, want: number) {
  const acct = await db.find(id);          // outside
  if (!acct) throw new NotFound();
  if (acct.balance < want) throw new TooMuch();
  await db.save({ ...acct, balance: acct.balance - want });  // outside
}
```

The generated core is `transfer(want, acct: Maybe<Account>) -> Result<Err, Commands>`. The query's answer is a parameter, and the write is part of the result. A law such as "a missing account never produces a write" now holds for every database answer. I tested the shape with two reads that may disagree.

LemmaScript's version replaces each out-of-model expression with an arbitrary value. Its documentation argues that this can make a proof fail but can never make a false one pass, and the tool prints every call it discarded so that a dangerous one is noticed. It still checks preconditions on calls that have a contract ([SPEC 2.12](https://github.com/midspiral/LemmaScript/blob/main/SPEC.md)).

Conditions bend-bridge must add for the claim to hold:

- An outside call has two outcomes, an answer or a failure. Both must be in the parameter's type.
- Two calls are two parameters, even with equal arguments.
- A call inside a loop needs a list of answers, one per iteration.
- The answer must be checked against its TypeScript type when it arrives. The bridge already does this at its boundary.
- Anything mutable that is passed to the outside call, or shared with other code, is unknown afterwards.

### Ports with assumed laws

Sometimes a law needs a fact about the service, such as "the rate is positive". Bend has no axioms. Using an unproven law inside a proof is refused, so the fact must be a hypothesis. Tested:

```python
law port_law:
  for -rate: Nat -> Nat
  for positive: @x:Nat -> {Nat.is_gt(rate(x), 0n) == True{} : Bool}
  for x: Nat
  {Nat.is_gt(twice(rate, x), 0n) == True{} : Bool}
```

This is a benefit. The assumption sits in the statement where a reviewer can see it. Two cautions:

- A function parameter always returns the same answer for the same argument. That is wrong for a database read or a clock. LemmaScript has the same split: its default outside function is deterministic, and `impure` gives each call an independent result ([SPEC 2.9](https://github.com/midspiral/LemmaScript/blob/main/SPEC.md)). bend-bridge should default to independent results.
- An impossible assumption proves anything. Ask for a fake implementation that satisfies the assumption, run it in the property tests, and use the same check against recorded real answers.

### Commands and replies

For a flow with several calls, write a machine: the current state says which command to run, and the reply gives the next state. Python's network community calls this style sans-I/O, meaning a protocol "defined entirely in terms of synchronous functions returning synchronous results" ([guide](https://sans-io.readthedocs.io/how-to-sans-io.html)).

I tested a charge with retries. The replies are `Approved`, `Declined` and `Timeout`:

```python
def step(s: St, r: Reply) -> St:
  match s r:
    case Over{ok} _: Over{ok}
    case Asking{t, k, c} Approved{}: Over{True{}}
    case Asking{t, k, c} Declined{}: Over{False{}}
    case Asking{0n, k, c} Timeout{}: Over{False{}}
    case Asking{1n+t, k, c} Timeout{}: Asking{t, k, c}

# For every list of replies, every charge sent has the same key and amount.
law retries_reuse_key:
  for rs: List<&2, Reply>
  for t: Nat
  for +key: Nat
  for +cents: Nat
  {allok(key, cents, trace(rs, Asking{t, key, cents})) == True{} : Bool}
```

This law matters. Stripe's v1 API returns the saved result when a key is repeated, compares the parameters with the original request, and may forget a key after 24 hours ([docs](https://docs.stripe.com/api/idempotent_requests)). The proof covers our half, "we always resend the same key and amount". Stripe's half stays an assumption.

### Record and replay

Temporal runs workflow code in a sandbox where `Date` and `Math.random()` are replaced by deterministic versions, and requires other side effects to go through Activities ([docs](https://docs.temporal.io/develop/typescript/workflows/basics)). Such code is already a function of its inputs and recorded replies, so workflow files are a promising target for the command form. For other apps, recorded replies make good comparison inputs. They are tests, not proofs.

### Evidence that a proven core with a tested shell is enough

- Cedar, the AWS authorization language, has a Lean model with proofs and compares it with the Rust code on random inputs. Proof work found 4 bugs in the policy validator, and testing found 21 more elsewhere ([paper](https://arxiv.org/abs/2407.01688)). bend-bridge already plans both halves.
- An LLM pipeline that splits a project into a proven Rocq core and a thin host layer reported 1,859 lines of Rocq and 88 lines of host C++. The host layer is covered only by testing ([paper](https://arxiv.org/html/2605.26017v1)). It is one case study of an instruction-set emulator.
- LemmaScript's Hono rate limiter proves the admission rule and names its trust boundary: a clock that never goes backwards, and a store with atomic updates per key ([case studies](https://github.com/midspiral/LemmaScript/blob/main/CASE_STUDIES.md)).

## 5. Async and concurrency

### What JavaScript gives us

Each job runs to completion before the next one starts, so a function cannot be interrupted mid-way ([MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Execution_model)). After an `await`, the rest of the function runs as a later job. So:

- Between two awaits, code is ordinary sequential code.
- Locals that nobody else can see are safe across an await.
- Shared state (module variables, `this`, the database) may be different after an await. Treat it as a fresh unknown.

LemmaScript does not support this. An `async` function without `await` is accepted, and a real `await` is "unmodellable" ([SPEC section 9](https://github.com/midspiral/LemmaScript/blob/main/SPEC.md)). ariadne refuses `async` ([LANGUAGE.md](https://github.com/nathsou/ariadne/blob/main/docs/LANGUAGE.md)). I found no proof tool for TypeScript that handles `await`. Supporting it would set bend-bridge apart.

The method is to cut the function at each `await`. Each piece becomes one step of a machine, and the locals still needed become the state. Compilers already make this kind of transformation, for example [regenerator](https://github.com/facebook/regenerator) for generators.

### Races

I modelled two handlers that each read a balance, await, then write. A schedule is a list saying who runs next. Tested:

```python
# balance 1, two withdrawals of 1, interleaved: both are paid
law double_spend:
  {sched([A{}, B{}, A{}, B{}], W{1n, Start{}, Start{}}) == W{0n, End{True{}}, End{True{}}} : W}

# same handlers with an atomic "update where balance >= 1": never both, for every schedule
law no_double_spend:
  for s: List<&2, Who>
  {both(sched(s, W{1n, Start{}, Start{}})) == False{} : Bool}
```

The second proof needed four helper laws, one for each kind of state the system can reach. That count grows with the number of actors and steps. A model checker lists those states for you.

### What to hand to other tools

- **Quint** is a specification language with a random simulator and two model checkers, Apalache and TLC ([docs](https://quint.sh/docs/what-does-quint-do)). It can also generate traces to drive a real implementation ([docs](https://quint.sh/docs/model-based-testing)). It looks like the best match for generated machines (judgment).
- **P** models systems as communicating state machines. AWS teams use it for S3, DynamoDB and others ([README](https://github.com/p-org/P)). PObserve checks service logs against P specifications ([same page](https://github.com/p-org/P)).
- A model checker covers a finite model, or bounds the search. A Bend induction covers any length. Say which one produced a result.

### What proving whole systems costs

IronFleet proved a Paxos library and a key-value store correct in Dafny, at about 3.7 person-years. Its rule for connecting proofs to real execution is worth copying: a step does all its receives before all its sends, with at most one clock read or similar in between. Then each step can be treated as atomic ([paper](https://6826.csail.mit.edu/2019/papers/ironfleet.pdf), section 3.6).

For bend-bridge this gives a cheap lint. A handler shaped "read everything, decide once, write everything" can be treated as one step against its own replies. It still needs a database transaction or a version check to be atomic against other handlers.

Verus asks the author to build a state machine by hand and then produces ghost tokens (proof-only values) that tie the code to it ([guide](https://verus-lang.github.io/verus/state_machines/high-level-idea.html)). Its own guide says there is "an art" to choosing the abstraction.

### Goroutines and channels

These run in parallel and share memory, so the run-to-completion argument does not apply. Goose translates a Go subset to Rocq for concurrency proofs, with a trusted translator, on top of Perennial ([README](https://github.com/goose-lang/goose)). Channel support came later, in a separate thesis ([MIT](https://dspace.mit.edu/handle/1721.1/159079)). Refuse goroutines and channels in translated functions, and prove the pure function each goroutine calls.

## 6. Classes and modules with private state

A class with private fields and a module with private variables are the same thing: hidden state plus functions that change it.

```ts
class Payment {
  #amt = 0; #back = 0; #paid = false;
  charge(n: Nat) { ... }
  refund(n: Nat) { ... }
}
```

Generated pieces:

1. `type State`, one field per private field.
2. One function per method: `(state, args) -> (state, result)`.
3. `type Op`, one case per public mutating method.
4. `apply(op, state)` and `run(ops, state)`, which folds over a list of calls.
5. The induction theorem that lifts "each step keeps the invariant" to every sequence.

The user writes only the invariant, in TypeScript: `(s) => s.back <= s.amt`. Tested, and accepted by `--verdict`:

```python
law step_ok:
  for op: Op
  for +p: Pay
  for h: {inv(p) == True{} : Bool}
  {inv(apply(op, p)) == True{} : Bool}

law never_over_refunded:
  for ops: List<&2, Op>
  for +p: Pay
  for h: {inv(p) == True{} : Bool}
  {inv(run(ops, p)) == True{} : Bool}
def never_over_refunded(ops, p, h):
  match ops:
    case Nil{}: h
    case +op <> rest: never_over_refunded(rest, apply(op, p), step_ok(op, p, h))
```

The last proof has the same form for every class, so bend-bridge can generate it. Only `step_ok` needs thought. A third fact is also needed: the constructor's state satisfies the invariant.

Others have shipped this pattern:

- Midspiral's Dafny kernels prove undo/redo and sync logic once. A domain supplies `Model`, `Action` and `Inv`, and proves that valid actions keep the invariant ([post](https://midspiral.com/blog/from-intent-to-proof-dafny-verification-for-web-apps/)).
- Their collaborative to-do app keeps a 16-part invariant across 25 actions with 123 lemmas ([case studies](https://github.com/midspiral/LemmaScript/blob/main/CASE_STUDIES.md)).
- ariadne accepts one class per file whose fields are private string maps, where a method either changes state and returns nothing, or returns a value and changes nothing ([LANGUAGE.md](https://github.com/nathsou/ariadne/blob/main/docs/LANGUAGE.md)).

Accept at first: private fields with data types, a constructor that only assigns, methods that call each other without recursion, no inheritance. `private` in TypeScript is not enforced at run time, so prefer `#fields`, or check that nothing casts around it.

Refuse: returning or storing a reference to internal mutable state (it lets outside code change it), subclassing, `this` as a value, static mutable state. An `async` method is a separate problem, because another call can run between its awaits. The theorem above assumes whole calls.

## 7. Closures, dynamic features, time and randomness

**Closures.** Bend closures can be called at most once (tested: `f(f(x))` is refused), and template arguments may not mention local variables. Three translations cover most code:

1. Known callback: copy the function that takes it and pass captured values as parameters. Planned already.
2. Small known set of callbacks, such as a list of rules: make them data. `atLeast(2)` becomes `AtLeast{2n}` and one `holds(rule, x)` function interprets it. This is called defunctionalization ([overview](https://en.wikipedia.org/wiki/Defunctionalization), after Reynolds 1972). Tested with nested rules. It suits permission rules very well.
3. Unknown callback: treat its result as an unknown answer.

A callback that changes a captured variable is a loop that carries that variable. Accept it in `forEach` and `reduce`, and refuse it elsewhere.

**Dynamic features.** Refuse reflection, prototype changes, `eval`, `Proxy` and computed method names. JaVerT, which models JavaScript in depth, left out getters, setters and higher-order functions ([paper](https://www.doc.ic.ac.uk/~pg/publications/FragosoSantos2018JaVerT.pdf)). A getter on a translated class is only a method with no arguments, so accept it there. In Go, refuse `reflect` and `unsafe`.

**Time and randomness.** Both are inputs. PROVE-TS.md already makes `now` a parameter. When code reads the clock twice, that is two parameters. If a law needs time to move forwards, that is an assumption, and the rate limiter above names it as one. For random values, prove the law for every value. Laws about probability ("tokens are hard to guess") are out of scope.

## 8. Finding the pure part automatically

| Work | What it does | Usable here? |
| --- | --- | --- |
| [Purity analysis for JavaScript](https://qstievenart.gitlab.io/pdfs/jsep2017.pdf) | Sorts functions into pure, observer (reads outside state) and procedure (changes it). Handles higher-order functions and prototypes | Copy the three classes for the readiness report |
| [Fine slicing](https://rd.springer.com/content/pdf/10.1007/978-3-642-28872-2_32.pdf) | A slice is the part of a program that affects a chosen value. This one can stop at chosen dependencies and pass those in as parameters. Prototype for Java and Cobol | Copy the idea. It is the closest match to "extract the decision" |
| [LemmaScript autohavoc](https://github.com/midspiral/LemmaScript/blob/main/SPEC.md) | Leaves code in place and replaces unmodelled expressions with unknowns | Copy it first |
| [Rocq core pipeline](https://arxiv.org/html/2605.26017v1) | An agent plans the split when writing a new project | New projects only |
| [LLM backend verification](https://arxiv.org/abs/2506.10998) | Turns Scala backend code into Lean. Proved over 50% of test requirements at $2.19 per API on average | The abstract does not say how effects are modelled |

The fine slicing numbers are useful. In 25 non-trivial SQL-building cases, a normal slice averaged 13 lines and the fine slice averaged 6, and the fine slice always matched what the authors would have extracted by hand (section 4.2).

A workable algorithm for bend-bridge:

1. Label each expression: pure, outside read, outside write, or unsupported.
2. Replace each outside read with a parameter that holds its answer or its failure.
3. Collect outside writes, in order, into a command list that becomes part of the result.
4. If a read depends on an earlier write or an earlier answer, cut there. One cut gives two functions, `decide1` and `decide2`. More cuts give the machine from section 4.
5. If the read is inside a loop, ask for the machine form or refuse.
6. Show the developer the resulting signature and the list of unknowns before proving anything.

Step 2 needs care. The proof covers the function's logic given its answers. It does not cover what the services do with the commands, or crashes between two commands.

## Support ladder

Cost is my estimate of work in this project: **S** is one lowering plus its three required tests, **M** is several lowerings or a new law form, **L** is a new subsystem. Payoff is for payments, permissions and workflows.

| # | Feature | How it is translated | What the user adds | Laws it makes possible | Cost | Payoff |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | Pure functions, loops, fresh local mutation | As planned in PROVE-TS.md | Laws | Input to output | Planned | High |
| 1 | Laws with preconditions | Hypothesis on the law, run-time check in the binding | `implies(pre, post)`, or `requires` on the function | "For valid orders, ..." | S | High. Most later rows need it |
| 2 | Expected errors: `throw`, `Result`, Go `(v, err)` | `Result`, or a pair for Go. The binding throws the original class | Nothing, or a marker for "this is a bug" | "Over-refund always fails with TooMuch"; "never throws when ..." | M | High |
| 3 | Unreachable `throw`, `panic` | Proof that the branch is impossible | A precondition, sometimes a proof | "Never panics" | S after 1 and 2 | Medium |
| 4 | Time, randomness, ids, config | A parameter for each read | Nothing | "Expired grants are denied at any time" | S | High for permissions |
| 5 | Reducers: `(state, event) => state` | Generated `run` and induction theorem | One invariant | "True after any sequence of events" | S | Very high |
| 6 | Classes and modules with private state | State record, `Op` type, `apply`, `run` | One invariant | "No sequence of calls breaks it" | M | Very high |
| 7 | Outside reads | Fresh parameter for the answer or failure | Optional port assumption plus a fake | "For any database answer, no access without a grant" | M | Very high. Opens real handlers |
| 8 | Outside writes at the end | Command list in the result | Nothing. Reviews the list | "At most one charge"; "every debit has a credit" | M | Very high |
| 9 | Sequential `await` | Rows 7 and 8, with a cut where needed. Shared state is unknown after each cut | Nothing for simple handlers | The same, for async handlers | M | High |
| 10 | Retries and multi-step flows | State machine of commands and replies | The machine, or accepts a generated one | "Retries reuse the key"; "ends in at most N steps" | L | High for payments and workflows |
| 11 | Rules as closures | Rule data plus one interpreter function | Nothing if the set is closed | "Deny beats allow"; "order does not matter" | M | High for permissions |
| 12 | Two or three interleaved handlers | Schedule list over the row 10 machine | Which steps are atomic | "No double spend under any order" | L | Medium |
| 13 | Many actors, message loss, crashes | Export the machine to Quint or P | A model of the network and store | "Safe within the model" | L | Medium. Not a Bend proof |
| 14 | Goroutines, channels, shared pointers | Refuse. Point to Gobra or Perennial | | | | Low here |
| 15 | Heap model, separation logic | Refuse | | | | Low here |
| 16 | Reflection, `Proxy`, `eval`, prototype changes | Refuse. Treat a call to such code as row 7 | | | | Low |

The order follows two rules. Each row uses only rows above it, and rows that give a real handler its first law come before rows that make laws stronger.

## What this means for bend-bridge

**1. Make "effects become data" the stated rule of the host IR.** Frontends resolve their language's effects into values, and core never sees `IO`. Add a build check that no generated proof file contains a foreign effect.

**2. Close these gaps in core first, before any feature that needs them.**

- `HostLaw` in [host-ir.ts](../packages/core/src/host-ir.ts) is one equality with no hypotheses. Rows 1, 5, 6 and 7 need hypotheses.
- `Stmt` has `return` and `branch` only. Row 2 needs a `fail` statement with a typed error.
- `Value` has no outside call. Row 7 needs an `ask` form with a port name, arguments, an answer type and an error type.
- Nothing represents a machine: a state type, an operation type and an initial state. Rows 5, 6, 10 and 12 all need one. Build it once, since reducers, classes and workflows are the same shape.

These forms carry no TypeScript detail, so Go can use them too.

**3. After slice 1, do reducers next.** `step` already exists as a reducer in the example. Letting a developer write `invariant(step, s => ...)` and generating the induction gives "true after any sequence of events" for little extra work. Then errors, then classes.

**4. Ship the unknown-answer rule before any refactoring tool.** Accept a marker on a function that has outside reads. Turn each read into a parameter, and print the list of unknowns every time. This moves the project from "write your code our way" to "mark the code you have".

**5. Keep the claim honest when a shell is involved.** PROVE-TS.md promises that production runs the checked code. With outside calls there are two ways to do that:

- **Generated driver (preferred).** The app calls the proven decision, and one small generic loop runs the commands. The trusted code is that loop and the port implementations.
- **Original function stays in place.** Only its model is proven, and the comparison test links the two. Report this as a weaker status, such as "model proven, shell compared". Never show it as proven code in production.

**6. Print assumptions as part of the result.** For each law: which answers are unknown, which facts about services are assumed, and which fake satisfies them. Fail the build for an assumption with no fake.

**7. Do not build a verification-condition engine now.** Generate the two proof patterns that repeat: induction over a call sequence, and case splits on `Result`. Revisit WP rules if generated proofs become too large.

**8. Treat `await` as the first point of difference from LemmaScript and ariadne.** Rows 7 to 9 cover "load, decide, save", which is most request handlers I would expect to see (judgment, not measured).

**9. Refuse with a direction.** For shared mutation: "copy it, or make it a private field of a class". For goroutines: "extract the function it runs". For a loop of awaits: "use the command form".

**Suggested laws per area**

| Area | First law worth proving | Rows |
| --- | --- | --- |
| Payments | Refunds never exceed the charge, after any sequence of events | 2, 5 |
| Payments | A handler issues at most one charge for any provider reply | 7, 8, 10 |
| Permissions | No grant means denied, for any database answer and any time | 4, 7 |
| Permissions | Adding a deny rule never grants access | 11 |
| Workflows | A final state never changes | 5 |
| Workflows | Every run ends within N steps for any replies | 10 |

## Open questions

- **Large proof files.** How long does `bend --verdict` take on a class with 20 methods and a 10-part invariant? My examples were under 110 lines.
- **Invariant proofs.** Can an AI prove `step_ok` for typical classes against fixed statements? Midspiral's results suggest so for Dafny, which has a solver. Bend is unmeasured.
- **Failures from callees.** Should an unlisted exception from an outside call end the function in the model, or be a separate outcome? Go and TypeScript may need different defaults.
- **Partial commands.** If the first of two writes succeeds and the second fails, which laws still hold? Require a transaction, an outbox table, or a machine with a state for "half done"?
- **Escape tracking.** How precise must the frontend be about references captured across an `await`? TypeScript types do not prevent aliases.
- **Real code survey.** How many functions in a real service fall into each row? Running the three purity classes over a few open source backends would test this ordering.
- **Bend updates.** The free-monad refusal is a fact about 2.0.41. A later termination checker may accept it.

## Checked and not checked

**Tested on Bend 2.0.41 with `--verdict`:** errors as results, class invariant over all call sequences, retry machine, read-write race and its atomic fix, port assumption as a hypothesis, WP rule for `Result`, rules as data, writing one heap address leaves others alone, fuelled free monad, Go pair collapse, two independent reads. **Expected errors confirmed:** free monad `bind`, a closure called twice, an unproven law used in a proof, foreign effects in a proof file.

**Not tested:** the TypeScript in this file is illustrative and was not translated. No snippet used bend-bridge's generated types. Bend snippets above are excerpts, so they need their surrounding definitions to run.

**Unverified:** anything labelled judgment; whether LemmaScript models a havoc'd call that throws; how [arXiv 2506.10998](https://arxiv.org/abs/2506.10998) models databases; the state of Goose's channel support today, since its repository says development moved into Perennial. The purity and slicing papers' tools were not run.

## Sources

**Prior art for TypeScript:** [LemmaScript](https://github.com/midspiral/LemmaScript), [its SPEC](https://github.com/midspiral/LemmaScript/blob/main/SPEC.md), [its case studies](https://github.com/midspiral/LemmaScript/blob/main/CASE_STUDIES.md), [ariadne LANGUAGE.md](https://github.com/nathsou/ariadne/blob/main/docs/LANGUAGE.md), [Midspiral on Dafny kernels](https://midspiral.com/blog/from-intent-to-proof-dafny-verification-for-web-apps/), [JaVerT](https://www.doc.ic.ac.uk/~pg/publications/FragosoSantos2018JaVerT.pdf)

**Effects:** [Dijkstra Monads for All](https://arxiv.org/abs/1903.01237), [A predicate transformer semantics for effects](https://webspace.science.uu.nl/~swier004/publications/2019-icfp-anne.pdf), [Interaction Trees](https://arxiv.org/abs/1906.00046), [Lean vcgen tutorial](https://lean-lang.org/doc/tutorials/latest/vcgen/), [Lean mvcgen reference](https://lean-lang.org/doc/reference/latest/The--mvcgen--tactic/), [Effect: expected errors](https://effect.website/docs/error-management/expected-errors/)

**State:** [Aeneas](https://arxiv.org/abs/2206.07185), [Reynolds, separation logic](https://www.cs.cmu.edu/~jcr/seplogic.pdf), [Iris](https://iris-project.org/), [iris-lean](https://github.com/leanprover-community/iris-lean), [Viper quantified permissions](https://arxiv.org/pdf/1603.00649), [Gobra](https://arxiv.org/abs/2105.13840)

**I/O and services:** [Sans-I/O](https://sans-io.readthedocs.io/how-to-sans-io.html), [Temporal TypeScript workflows](https://docs.temporal.io/develop/typescript/workflows/basics), [Stripe idempotent requests](https://docs.stripe.com/api/idempotent_requests), [How We Built Cedar](https://arxiv.org/abs/2407.01688), [Rocq core with host layer](https://arxiv.org/html/2605.26017v1)

**Concurrency:** [MDN execution model](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Execution_model), [IronFleet](https://6826.csail.mit.edu/2019/papers/ironfleet.pdf), [Verus state machines](https://verus-lang.github.io/verus/state_machines/high-level-idea.html), [Quint](https://quint.sh/docs/what-does-quint-do), [P](https://github.com/p-org/P), [Goose](https://github.com/goose-lang/goose), [Go channels in Goose](https://dspace.mit.edu/handle/1721.1/159079)

**Extraction:** [Purity analysis for JavaScript](https://qstievenart.gitlab.io/pdfs/jsep2017.pdf), [Fine slicing](https://rd.springer.com/content/pdf/10.1007/978-3-642-28872-2_32.pdf), [LLM backend verification](https://arxiv.org/abs/2506.10998)

**Go and Bend:** [Defer, panic and recover](https://go.dev/blog/defer-panic-and-recover), [io.Reader](https://pkg.go.dev/io#Reader), [Bend guide](https://github.com/bendlang/bend/blob/main/guide/GUIDE.md)
