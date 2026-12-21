# P1 Product review: can a TypeScript developer prove their existing code with this?

Repo: /mnt/c/dev/personal/bend-bridge. Read docs/PROVE-TS.md (the plan), docs/DESIGN.md, packages/ts/README.md,
the example in examples/payments, and docs/research/ts-to-bend-translation.md (prior art: Aeneas, hax, Creusot,
Verus, the JS semantics work), if it exists yet.

The purpose: a developer with an existing TypeScript project has a handful of functions that must be right
(pricing, a payment state machine, permissions, a ledger). They point bend-bridge at those functions, write
laws about them in TypeScript, and get back code that is proven to obey the laws, with the same types they
started with.

Today the developer has to rewrite each function in Bend by hand. docs/PROVE-TS.md is the plan to close that
gap with a TS-to-Bend translator.

Question: take a real developer with an existing TS codebase who needs 5 functions proven. Walk through what
they would do, step by step, first with what exists today, then with the plan as written. Where do they get
stuck, give up, or end up with a "proof" that doesn't mean what they think?

Answer these in particular:
1. Which kinds of real TS functions fall outside the planned subset, and how common are they in real code
   (mutation of locals, early return, loops with break, closures, string handling, `number` math, Date,
   optional chaining, spread, generics, async)? For each, can the translator lower it (as Aeneas lowers
   loops and mutation), or must it refuse? Say which.
2. Is the link between a TS law and the TS function real, or can it drift? (Translator bugs, the original
   changing, the developer importing the wrong one.)
3. Proofs are still written in Bend. How big is that wall for a TS developer, and what in the plan
   (skeletons, AI drafting checked by Bend, property tests for unproven laws) actually lowers it?
4. What is missing from the plan that a developer would need on day one?
5. Is the order of the slices right: which slice first gives a developer something they would use?

Counts as a finding: a concrete step where the developer gets stuck or misled, with the function or
situation that causes it, and what would fix it. Not: style, wording, release mechanics.

Report every real finding, worst first. No cap. Then a short verdict: with the plan as written, would
you use this on a real project, and what one change would most raise that?

Write the report to docs/reviews/P1-report.md: `## <n> <one-line claim>`, then `Situation:`, `What happens:`,
`Fix:`; then `## Verdict`.

Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".
