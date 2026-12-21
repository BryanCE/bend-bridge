# Proving existing TypeScript

bend-bridge's purpose: a developer with an existing TypeScript project points it at the functions
that must be right, writes laws about those functions in TypeScript, and gets back code that is
proven to obey them, with the same types they started with.

## Where it stands

What works today is the bottom half:

- **Types cross automatically.** TS types are read with TypeScript 7's own API and become Bend
  types (`bend-ts build`).
- **The boundary is checked.** Every call into Bend checks its input against the TS type and
  reads the result back as that type (`BridgeError`, `BendRuntimeError`).
- **The build stops on a failed proof**, and TS code is regenerated only once the laws hold.
- **Bindings are typed.** The generated `.gen.ts` runs the compiled Bend, typed with the app's
  own types, with each proven law in its doc comment.

What's missing is the top half, the part a TypeScript developer would actually use. Today the
functions to prove have to be rewritten in Bend by hand, and the laws are written in Bend about that
copy. Nothing ties a law to the TypeScript function the developer cared about.

**The gap:** proving a TS function needs a translator from TS function bodies to Bend in
`packages/ts`. It doesn't exist yet.

## The plan

1. **Pick the functions.** Either list them in `bend-ts.json`
   (`"prove": ["src/pricing.ts#applyDiscount"]`), or tag each one with `/** @bend */` in the source.

2. **Translate them.** TypeScript 7's API reads each function's syntax and types, the same way the
   type reader reads types today. A function inside the provable subset becomes a generated Bend
   def. Generated Bend is never edited by hand. The first subset:
   - pure code: no I/O, no mutation visible outside the function, no `this`, no classes
   - `if`, `switch` and `?:` on unions, enums, booleans and numbers
   - recursion, plus `for...of`, `map`, `filter` and `reduce` over arrays
   - records, tuples, maps, `Maybe`, and the number types (`Nat`, `Int`, `U32`)
   - calls to other functions in the subset

   Anything outside the subset is refused with where it is, why, and a fix, exactly like the
   type errors today. The developer always knows why a function can't be proven yet.

3. **Laws in TypeScript, about the TS function.** A `laws.ts` imports the real function:
   ```ts
   import { replay } from "./payments";
   law("refunded is final", (events: PaymentEvent[], n: Nat) =>
     replay(events, { status: "refunded", amountCents: n }).status === "refunded");
   ```
   tsc checks every law against the real function's types, and bend-bridge translates each one
   into a Bend law. This is the direct relationship: the law names your function, not a Bend copy
   of it. Proofs are still written in Bend, but bend-bridge generates each proof's skeleton (one
   case per branch of the function), so the developer fills in the steps.

4. **The running code is the proven code.** The build writes `pricing.proven.ts`. It exports
   `applyDiscount` with the original's exact signature, checked by tsc
   (`satisfies typeof original`), and runs the compiled Bend. The app switches its import to it;
   the original stays as the readable spec.

5. **A safety net on the translator.** A generated fuzz test runs the original TS and the proven
   Bend on the same random inputs, and fails on any difference. A translator bug then shows up as
   a failing test, never as a "proven" result that's quietly about the wrong code.

6. **Change stays safe.** Edit the TS function and rebuild: it's translated again and the proofs
   rerun. If a law no longer holds, the build stops and the last proven code stays in place.

## Order

1. Finish the R3 review fixes (docs/reviews/): the translator sits on the type reader, the
   codecs and the build.
2. Research how existing translators do this (docs/research/ts-to-bend-translation.md):
   Aeneas (Rust to Lean), hax, Creusot, Verus, the JS semantics work. Fold the techniques into
   this plan.
3. An independent review of this design, against one question: "a developer with an existing TS
   project needs these 5 functions proven; how far does this get them, and where does it fall
   short?"
4. Build it in slices, each usable on its own:
   1. Subset rules and translation, with a refusal for everything else.
   2. Laws in TS, translated to Bend laws.
   3. The `.proven.ts` binding with the original's signature.
   4. Proof skeletons.
   5. The translator fuzz test.
5. The same independent review again, on the built feature.
