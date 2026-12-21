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

Steps 2, 3 and 6 are built, and core has a first proof search (computation, then case splits). The certificate exists only as an experiment.

The decisions and the build order are in [docs/PROVE-TS.md](../docs/PROVE-TS.md).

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
