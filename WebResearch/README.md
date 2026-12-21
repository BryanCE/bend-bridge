# Tying laws directly to TypeScript code

This folder is research for `bend-ts`, checked in December 2026 on Bend 2.0.41. The plan is [docs/PROVE-TS.md](../docs/PROVE-TS.md). This folder is the evidence behind it, not direction.

**The requirement:** a developer writes a function once, in TypeScript. They write a law that names that function. If a change breaks the law, the build fails. Nobody writes a Bend copy of the function, its types or its signature.

## The answer

It can be done for a useful subset of TypeScript, with one honest gap. Bend cannot read TypeScript, so `bend-ts` has to translate, and Bend checks the translation. The developer never has to see it.

```ts
// src/payments.ts: ordinary code, nothing generated to import
/** @bend-ts */
export function step(state: PaymentState, event: PaymentEvent): PaymentState { ... }

// src/payments.laws.ts: names the real function
export const first_pay_wins = law((a: Nat, b: Nat) =>
  eq(step(step({ status: "pending" }, { type: "pay", amountCents: a }), { type: "pay", amountCents: b }),
     { status: "paid", amountCents: a }));
```

## How a check would run

1. **Read** the selected functions, plus everything they call, with TypeScript's own compiler API. Refuse what cannot be translated, and say where, why and how to fix it.
2. **Test** each law on the original function with generated inputs. This step alone can say a law is false.
3. **Translate** to the shared host IR (the small format in `host-ir.ts`), then to Bend.
4. **Prove.** Search for the proof automatically. If the search gets stuck, ask for another law in TypeScript before asking for Bend.
5. **Check the translation** with a certificate: Bend proves that the generated function does what the host IR says, for every input.
6. **Compare** the original and the translation on generated inputs. A certificate cannot catch a mistake in step 1, and this can.
7. **Report** false, not proved yet, or proved, with every assumption printed beside the law.

Steps 2, 3 and 6 exist in some form in the working tree. The proof search and the certificate exist only as experiments.

## Decided

The plan's rules are in PROVE-TS.md under "The design". This table says what each one changes in the slice 1 build.

| Question | Decision | What it changes |
|---|---|---|
| Which code runs in the app? | Always the original TypeScript | Slice 1 drops `payments.proven.ts`, the import switch and the route check |
| What selects a function? | The `@bend-ts` tag for one function. `prove` in `bend-ts.json` for every export of a file or folder | A law on a function that isn't selected fails |
| What language are laws in? | TypeScript, in `<file>.laws.ts` | Laws anywhere else fail |
| Who writes proofs? | `bend-ts` searches for them and commits the result. A handwritten proof is the last resort | `proofs.bend` stops being a normal step |

**Why run the original.** The law then names the function that runs, and the app needs no new imports, wrappers or runtime package. If the app runs compiled Bend, generated code replaces the function, and a translator bug changes what the app does. Compiled Bend has one real advantage: it stops at 2^48 where JavaScript would round. That suits money math ([07](07-trusting-the-translation.md)).

**The condition on that choice.** `a < a + 1` is provable in Bend and false in JavaScript at 2^53. Until `bend-ts` can check number ranges, it refuses arithmetic. `step` does no arithmetic.

## Fix first

The first two let a build say "proven" when it should not.

| Problem | Where | Fix |
|---|---|---|
| `case Paid:` instead of `case T.Paid{}:` matches everything, so a wrong law can pass, even with `--verdict` | Any handwritten Bend that imports types | Reject bare constructor names before calling Bend |
| With `verdict: false`, a laws file with a `main` is run and not checked. A fake proof of `1 == 2` passed | `proveLaws` in `packages/core/src/steps.ts` | Use `--check-only` |
| Code after a branch is copied into every arm. 12 early returns on a three-case union gave 16,381 lines | `block` in `packages/core/src/lower-host.ts` | One `_` arm for the cases that fall through, and a helper function when several arms do work and continue |
| Switching on `event` before `state` gives Bend it refuses, with no message from us | `lower-host.ts` | Track what can still be matched, and emit a helper |
| A function printed before one it calls is refused by Bend | `lowerFunctions` | Sort by calls, refuse cycles |
| Booleans print as `True`, and Bend needs `True{}` | `literal` in `lower-host.ts` | Print the braces |
| Helper proofs are written after the laws that use them | `emitLawsEntry` in `emit-translation.ts` | Put proofs in their own file as `def Laws.name(..)` |

Every translator test should also run its output through Bend. That would have caught the last four.

## Build order

1. The fixes above.
2. `step` end to end with the recommended design, trying `{==}` before asking for a proof.
3. Laws over any sequence of events, for reducers like `step`. The proof has the same form each time, so it can be generated. This is the best return for payments, permissions and workflows ([08](08-effects-state-and-hard-features.md)).
4. `implies` for laws with conditions. The build fails when no tested input meets the condition.
5. The host IR interpreter in Bend, then a certificate per function.
6. Locals, boolean `if` and loops. Each running-total loop ships with a generated helper law, because its proof is hard without one ([09](09-proof-automation.md)).
7. Number ranges, and a larger lemma library.
8. Typed errors, then classes with private state, then `await` on outside services. The service's answer becomes an input, so the law holds for any answer.

File and module support comes from steps 2, 3 and 8. A module is a set of functions with laws about sequences of their calls.

## What stays hard

- **Some laws need help.** The search failed on `net` of two joined lists, and on `a - b <= a`. Arithmetic, rounding, maps and sorting need lemmas we have to write.
- **The proof search is promising, not proven.** It did all 8 payment laws with no proof text, but those laws were known in advance.
- **Weak laws pass.** 16 of 36 one-branch changes to `step` still satisfied all 8 laws. Report the changes that no law catches.
- **A plain `tsc` or `bun app.ts` checks nothing.** Laws run in `bend-ts`, CI or a bundler plugin.
- **Never print "your TypeScript is proven".** File 07 has honest wording for each level of assurance.

## Where the files disagree

| Topic | Files | Use |
|---|---|---|
| Which code runs | 02 assumes compiled Bend, 07 argues for the original | 07 |
| Swapping code with a bundler plugin | 06 makes it part of the main design | Not used, because the original runs |
| Passing an outside function into a law | 04 says it can be called once, 02 shows a `~` parameter can be called many times | 02 |
| Size of the early-return blow-up | 04 says 12,327 lines, 05 says 16,386 | Same bug, slightly different test functions |

## Checked twice

I reran these after the reports came in: all 8 payment laws proved by the search, the search refusing a false law, the certificate for `step`, a planted translation bug being rejected, the mistyped `case` passing, and the early-return growth. Other local test results come from a single run by the report's author. Claims from the web carry their links in each file.

Two experiments are saved in [experiments/](experiments/). Run them from a copy, because the search writes files where it runs.

```sh
# proof search
python3 prover.py payment.bend
# certificate, then the planted bug that must fail
bend cert.bend --verdict
bend cert-planted-bug.bend --verdict
```

## Reading order

| File | Read it for |
|---|---|
| [06](06-attaching-laws-to-code.md) | The main design, and the alternatives ranked by how much is written twice |
| [07](07-trusting-the-translation.md) | What a proof says about real code, and how to say it honestly |
| [05](05-parsing-and-lowering.md) | How imperative code becomes pure functions. It is the textbook, with a reading list |
| [09](09-proof-automation.md) | Getting proofs without writing them |
| [08](08-effects-state-and-hard-features.md) | Errors, state, classes, async and outside services |
| [01](01-bend2-as-target.md) | What Bend can and cannot do |
| [04](04-shared-verification-irs.md) | The shared IR, and a proposed next version of `host-ir.ts` |
| [02](02-rust-verifier-architectures.md) | How the Rust tools solved the same problems |
| [03](03-host-language-frontends.md) | Go, Python and others, for later |
