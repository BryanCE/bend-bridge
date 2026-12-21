# Slice 1: an existing TS function, proven end to end

What the developer writes:

```ts
// src/payments.ts
/** @bend-ts */
export function step(state: PaymentState, event: PaymentEvent): PaymentState { ... }

// src/payments.laws.ts
export const first_pay_wins = law((a: Nat, b: Nat) =>
  eq(step(step({ status: "pending" }, { type: "pay", amountCents: a }), { type: "pay", amountCents: b }),
     { status: "paid", amountCents: a }));
```

`bend-ts build` then:
1. Finds every selected function (tagged `@bend-ts`, or exported from a file listed under `prove` in `bend-ts.json`), and every law in the `<file>.laws.ts` beside it, by resolved symbol. A selected function with no law fails, and so does a law on a function that isn't selected.
2. Runs each law as a property test against the original TS. A counterexample stops the build and prints its seed.
3. Translates those functions. A call to a function that isn't selected is refused. Each refusal names where, why and the fix.
4. Finds a proof for each law, and checks it with `--verdict`.
5. Compares the translation with the original on generated inputs.
6. Writes `bend-ts.lock.json`, a fingerprint of every input and output. `bend-ts check` fails when any of them changed.

The app keeps importing and running the original.

## Built

- [x] T1 core `bend-term.ts`: the Bend term IR and its printer. `+` marks a variable one path uses more than once; separate arms are separate paths.
- [x] T1b core `host-ir.ts` and `lower-host.ts`: the language-neutral host IR every frontend reads into, and its lowering to Bend. One owner of the translation rules for TS, and later Go and Python.
- [x] T2 ts `ts-project.ts`: one TS session shared by the type reader and the frontend.
- [x] T3 read-types: `kOf(type)` reads a signature's types over the same tables.
- [x] T4 and T5 ts `read-functions.ts`, the TS frontend:
  - Selected functions and `law(...)` declarations, by resolved symbol.
  - `switch` and `if` on a tag, with JS fallthrough and `break`.
  - `if` on a boolean condition, comparisons on `Nat`, and `!`, `&&`, `||`.
  - `return`, `const` locals, field reads, object literals, calls between selected functions and literals.
  - Each refusal names where, why and the fix, from one table.
- [x] T6 laws: the statements are generated from TS into `laws-ts.bend`. Proofs come from the search or the developer's optional `bend/proofs.bend`. A law with no proof prints its statement and stub.
- [x] T7 runtime `law`/`eq`, and `@bend-bridge/ts/check`:
  - Generation and shrinking both follow the type, seeded.
  - Laws run on the original.
  - The original runs against the candidate, and a Bend stop counts as a disagreement.
- [x] T8 build: the steps above are wired in. The runner is a child process (`RunTs`, built at the composition root). On a disagreement the bundle is put back as it was.
- [x] T10 `bend-ts.lock.json`, and `bend-ts check`.
- [x] T11 example:
  - `step` is in TS, and both TS laws are in `payments.laws.ts`.
  - `replay` in `payment.bend` calls the translated `step`.
- [x] T12 tests:
  - core `translate.test.ts`: IR to Bend, proven and compiled by Bend, and a broken transition.
  - ts `translate.test.ts`: end to end. Covers a broken transition, an identity `step`, a refusal, a missing law, an unprovable law and its hand proof, a wrong hand proof, and a stale lock.
  - `check.test.ts`: the runner.
- [x] T13 docs: this file, PROVE-TS.md and the ts README.

## Move to the direct tie

Fix first:
- [x] D1 Reject a bare constructor name in handwritten Bend (`case Paid:` for `case T.Paid{}:`). It matches everything, so a wrong law passes.
- [x] D2 `proveLaws` always uses `--check-only`. With `verdict: false`, a laws file with a `main` is run and not checked.
- [x] D3 `lower-host.ts`: print `True{}` and `False{}`, sort functions by their calls and refuse cycles, and emit a helper when a branch is out of parameter order.
- [x] D4 One `_` arm for the cases that fall through a branch. N3's join points cover the rest.
- [x] D5 Send every translation test's output through Bend.

Then the design:
- [x] D6 A law on a function that isn't selected fails with "add `@bend-ts` to `step`", with file and line. A helper a selected function calls must be selected too.
- [x] D7 The app runs the original. There is no proven entry and no route check.
- [x] D8 Refuse arithmetic until number ranges are checked.
- [x] D9 `prove` in `bend-ts.json` selects every exported function in the listed files and folders. A tag inside a listed file fails. Laws outside `<file>.laws.ts` fail.
- [x] D10 Statements are in `laws-ts.bend`, and each proof is a `def L.name(..)` in `proofs-ts.bend` or `proofs.bend`. Bend checks them through `check-ts.bend`.
- [x] D11 Proof search in core. It tries computation, then a split on one parameter, then on two, and the build writes what it finds to `proofs-ts.bend`.
- [x] D12 The example: server.ts imports `payments.ts`, and there is no `proofs.bend`.

What comes after these tasks is in [PROVE-TS.md](../PROVE-TS.md), under "Order".
