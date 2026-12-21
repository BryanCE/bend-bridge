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
3. Translates those functions and everything they call. Each refusal names where, why and the fix.
4. Finds a proof for each law, and checks it with `--verdict`.
5. Compares the translation with the original on generated inputs.
6. Writes `bend-ts.lock.json`, a fingerprint of every input and output. `bend-ts check` fails when any of them changed.

The app keeps importing and running the original.

## Built

- [x] T1 core `bend-term.ts`: the Bend term IR and its printer. `+` marks a variable one path uses more than once; separate arms are separate paths.
- [x] T1b core `host-ir.ts` and `lower-host.ts`: the language-neutral host IR every frontend reads into, and its lowering to Bend. One owner of the translation rules for TS, and later Go and Python.
- [x] T2 ts `ts-project.ts`: one TS session shared by the type reader, the frontend and the route check.
- [x] T3 read-types: `kOf(type)` reads a signature's types over the same tables.
- [x] T4 and T5 ts `read-functions.ts`, the TS frontend:
  - `@bend-ts` exports and `law(...)` declarations, by resolved symbol.
  - `switch` and `if` on a tag, with JS fallthrough and `break`.
  - return, field reads, object literals, calls and literals.
  - Each refusal names where, why and the fix, from one table.
- [x] T6 laws: the statements are generated from TS, and the owned proofs from `bend/proofs.bend` are joined under each one. A missing proof prints the statement and the stub.
- [x] T7 runtime `law`/`eq`, and `@bend-bridge/ts/check`:
  - Generation and shrinking both follow the type, seeded.
  - Laws run on the original.
  - The original runs against the candidate, and a Bend stop counts as a disagreement.
- [x] T8 build: steps 1–8 wired in. The runner is a child process (`RunTs`, built at the composition root). On a disagreement the bundle is put back as it was.
- [x] T9 route check: a reference to an original outside its laws and its proven entry fails the build, with file and line.
- [x] T10 `bend-ts.lock.json`, and `bend-ts check`.
- [x] T11 example:
  - `step` is in TS, and both TS laws are in `payments.laws.ts`.
  - `replay` in `payment.bend` calls the translated `step`.
  - server.ts uses `payments.proven.ts`.
- [x] T12 tests:
  - core `translate.test.ts`: IR to Bend, proven and compiled by Bend, and a broken transition.
  - ts `translate.test.ts`: end to end. Covers a broken transition, an identity `step`, a bypass, a refusal, a missing law, a missing proof, a rejected proof, and a stale lock.
  - `check.test.ts`: the runner.
- [x] T13 docs: this file, PROVE-TS.md and the ts README.

## Move to the direct tie

The build still needs a handwritten proof and the `payments.proven.ts` import. In order:

Fix first (details in WebResearch/README.md):
- [x] D1 Reject a bare constructor name in handwritten Bend (`case Paid:` for `case T.Paid{}:`). It matches everything, so a wrong law passes.
- [x] D2 `proveLaws` always uses `--check-only`. With `verdict: false`, a laws file with a `main` is run and not checked.
- [x] D3 `lower-host.ts`: print `True{}` and `False{}`, sort functions by their calls and refuse cycles, and emit a helper when a branch is out of parameter order.
- [x] D4 One `_` arm for the cases that fall through a branch. N3's join points cover the rest.
- [x] D5 Send every translation test's output through Bend.

Then the design:
- [ ] D6 A law on a function that isn't selected fails with "add `@bend-ts` to `step`", with file and line. Helpers a selected function calls are translated with it.
- [ ] D7 The app runs the original. Delete the proven entry and the route check.
- [ ] D8 Refuse arithmetic until number ranges are checked.
- [ ] D9 `prove` in `bend-ts.json` selects every exported function in the listed files and folders. A tag inside a listed file fails. Laws outside `<file>.laws.ts` fail.
- [ ] D10 Proofs move to their own files as `def Laws.name(..)`. This also fixes helper lemmas being written after the laws that use them.
- [ ] D11 Proof search in core, starting from WebResearch/experiments/proof-search. Found proofs are committed.
- [ ] D12 The example: server.ts imports `payments.ts` again, and `proofs.bend` goes.

## Next, from docs/research/language-neutral-bridge.md

- [ ] N1 Host-neutral names in core's type IR: `Field.ts` becomes `host`, and `tsExpr`, `maybe.style`, `map.style` and `readonly` move to the frontend's own tables. Unions become plain named cases, and how a case is told apart belongs to the frontend.
- [ ] N2 Host IR `let`, and an `op` node whose name carries its meaning (`nat.add`, `u32.add.wrap`, `int.div.trunc`). A frontend picks the op or refuses. Guarded ops (division, indexing, map lookup) take their guard from an enclosing branch.
- [ ] N3 Join points in core: large continuations become lifted defs behind one size limit, instead of being copied into each arm.
- [ ] N4 Loops (`each` and `repeat` with carried locals), and lists. This is slice 2 (`replay`), and needs an induction proof recipe.
- [ ] N5 A host-IR interpreter in core, for a three-way comparison (host, IR, Bend) that shows whether the frontend or the core is wrong.
- [ ] N6 Run the laws' TS predicates on the candidate too. Today the Bend proof covers the candidate, and agreement on generated inputs ties it to the original.
- [ ] N7 Go and Python frontends (`go/packages` with `go/types`; Python `ast` with mypy), each reading into the same host IR.
- [ ] N8 Decide the marker name: `@bend-ts` today, `@bend` proposed (`//bend:prove` in Go, `@bend.prove` in Python).
