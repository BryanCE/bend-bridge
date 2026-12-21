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

## What gets claimed

A build that passes says: **the Bend translation is proven to obey the laws, and it agrees with the
original TS on every input it was compared on.** It never says "your TS is proven": JS and Bend differ
(binary64 rounding, UTF-16 strings, object identity), and no theorem connects them yet. Every binding,
report and README line uses that wording, and shows the resolved TS statement, the Bend proposition, its
assumptions and what is trusted (the translator, the codecs, Bend), side by side. (P1 #2)

## The first slice: one real export, end to end

P1's verdict: pilot one pure function and carry it all the way to production before widening the subset.
Slice 1 takes the example's state machine. Today it exists only as hand-written Bend
(`examples/payments/bend/payment.bend`), so the slice first writes it the way an app would: a
`step(state, event)` exported from `examples/payments/src/payments.ts`. Then:

1. **Select** `src/payments.ts#step` in `bend-ts.json`. A no-write readiness scan follows its resolved
   dependencies in the app's real tsconfig and lists what blocks it, as the shortest path from the export.
2. **Run its laws in TS first.** `first_pay_wins` runs as a property test against the original, with
   values generated from the type IR (plus the project's fixtures), shrunk and printed with a replay seed.
   This works on day one, before any Bend is written.
3. **Translate** `step` to generated Bend; refusals name where, why and the fix.
4. **Prove** through one generated entry point that imports the exact statements and the owned proofs,
   checked by Bend and `--verdict`.
5. **Compare** the staged candidate against the original in an isolated runner, on the same generated
   and fixture inputs, including the law's own TS predicate on both.
6. **Route production to it.** The public `step` is generated from the original's resolved signature; the
   app's imports switch to it, and a resolved-reference check fails the build on any path that still
   reaches the original (an old barrel, a same-file call).
7. **Stay fresh.** A fingerprint of the resolved sources, laws, proofs, config, tools and outputs; the app's
   build fails when any of them changed since the last bend-ts build.
8. **Prove it catches mistakes.** The slice's own tests include a deliberately broken transition (the law
   must fail in TS and in Bend), and a `step` that returns its input unchanged (coverage must reject it).

Then `replay` (a loop with an early exit, and an induction proof with a recipe), then bounded `quote`,
optional grants and ledger updates. Every new lowering ships with its refusal test, a semantic test (TS
in, expected Bend out, Bend compiles) and a comparison test.

## What the slices must guarantee

These are P1's findings, grouped by cause. Each is built once and used by every slice.

**Production runs the checked code** (P1 #1, #16, #17).
- One public entry point per selected export, backed by the checked implementation. The original stays
  private to translation, tests and law imports.
- The wrapper and codecs are generated from the original's resolved signature. Parameters and result are
  checked for equality, not assignability (`satisfies typeof original` is only one-way). Optional
  arguments and defaults follow JS call semantics, or are refused. Overloads, assertion signatures and
  type predicates are refused.
- Comparisons and property runs execute in an isolated runner with the app's module resolution. A module
  with import-time effects (a database client, live config) is refused with its import trace, or its pure
  dependency closure is extracted.

**Every target has a relevant, proved law** (P1 #4, #8, #12).
- Laws are registered against target IDs, checked by resolved symbol. The report shows each target as
  directly covered, covered only through helpers, or uncovered, and a required target with no law fails
  the build.
- `implies(pre, post)` evaluates `post` lazily. A property run reports how many cases met `pre`; a law
  with no applicable case fails. Enforced function requirements are kept apart from one law's hypotheses,
  and a hypothesis never justifies arithmetic in the exported function.
- Statements and proofs are joined by one generated entry point (today's gate reads one file), so
  statements can be regenerated without touching the owned proofs.

**What runs is what was checked** (P1 #5, partly built in R4).
- R4 already stages compiles and writes every TS-side file only after every proof and compile passed.
- Still to build: the fingerprint above; promotion of a whole staged bundle; blocking the dependents of a
  refused target while unaffected targets keep their diagnostics. The last good bundle is kept for
  rollback, never as evidence about the current source.

**A stop is never agreement** (P1 #3, partly built in R4).
- R4 fixed `bind`: only Bend's own stops become `BendRuntimeError`; any other throw goes up unchanged.
- A candidate that stops where the TS returned fails the comparison by default. Stops are reported by
  cause; every target needs successful cases. Proved range conditions, or an explicit partial domain
  with tested errors, keep the conditional theorem apart from a no-stop guarantee.

**A useful result before the first proof** (P1 #13, #14).
- Per-target status: refused, counterexample, sampled only, proof open, proved, compared, deployed.
  Sampled-only code is never exported as proven.
- Checked recipes for reflexivity, finite switches, list induction and common fold and Int lemmas. A TS
  invariant (a strengthened helper law) is written in TS. The failing goal is shown with its source branch
  and hypotheses. Helper names stay stable across unrelated edits. An AI may edit owned proofs, against
  fixed statements, through the normal kernel check.

**Scope comes from the selected signatures** (P1 #15). The type root is the selected exports and their
laws, not one types file. Private helpers stay internal. Generic pure helpers are specialized at their
concrete uses; open boundaries and unbounded specialization are refused.

## How the translation works
From docs/research/ts-to-bend-translation.md, which cites the sources. The closest prior art is ariadne
(TS subset to Lean, with a refusal table and differential tests against Bun); the techniques come from
Aeneas and hax (Rust to Lean/F*).

**Pipeline** (hax and Charon's shape): read TS and resolve every call, identifier and number kind; collect
refusals; lower in small passes, each removing one feature, into ANF with explicit join points (each `if`,
`switch` and loop becomes a named block whose parameters are its live variables); print Bend, one def per
join point, marking variables used more than once with `+`. Bend requires this structure anyway: `match`
takes only parameters, and termination is structural, read left to right.

**The first subset.**
- Accepted:
  - `const`/`let` and assignment to locals.
  - `if`/`else`, `?:`, `!`, and `&&`/`||` as lazy operand selection (they return an operand, not a
    boolean: `limit || fallback` is a number), with JS truthiness modeled, or restricted to booleans.
  - `?.` and `??` on `T | null | undefined`, lowered to lazy `Maybe` matches that read the receiver
    once. A function that tells missing, `undefined` and `null` apart needs those as separate cases (a
    tagged patch), since the codec maps all three to `None`. (P1 #6)
  - `switch` on a union tag or a literal union, and `x.kind === "a"` narrowing.
  - `return` anywhere.
  - Field reads (own data only, as the runtime reads them), object and array literals, and spreads of a
    fixed-shape record, applied in overwrite order. Open or dynamic spreads are refused. (P1 #7)
  - Fixed tuple destructuring; `Map.get`/`has` as explicit `Maybe`; a fresh-local `set` or own-key
    record update as state passing. Order-sensitive iteration and arbitrary prototype lookups are
    refused. (P1 #18)
  - `===`/`!==` on primitives and tags.
  - Calls to other translated functions, and to a fixed table of built-ins with Bend equivalents (`length`,
    and `map`/`filter`/`some`/`every`/`find`/`reduce` with pure callbacks, resolved statically). `some` and
    `every` keep their short-circuit order; `find` returns `Maybe`; `reduce` needs a seed or a non-empty
    list. (P1 #20)
  - Date only as validated milliseconds; `now` is a parameter, never a live clock read. (P1 #21)
  - `for...of` over an array, and a counted loop whose bound and induction variable never change in the
    body, each with `break`/`continue`. Indexed reads are fused into traversals or need bounds evidence.
    (P1 #19)
- Refused, each with a fix:
  - `while`, `do...while`, `for...in`.
  - `throw`/`try`, `async`, classes and `this`.
  - In-place change of a parameter or an aliased value (aliases are tracked through nested fields,
    captures and calls: `{...ledger}` still shares `balances`).
  - Code that observes object identity (`next === prior` on objects) or relies on undeclared extra fields:
    the domain is plain immutable data, and the binding returns fresh structural values. (P1 #7)
  - Closures used as values.
  - Recursion that isn't structural on a matched parameter, and mutual recursion (Bend forbids it).
  - `F32` arithmetic.
- **Later:** `while` with a developer-written decreasing measure (`// @decreases expr`), compiled to recursion
  on fuel, with "the measure shrinks" as a generated law (hax's `while_loop`).

**Loops** (Aeneas): a loop becomes `f.loop0(shrinking, ...carried)`, where `carried` is every local the body
assigns, and the code after the loop is its base case. `break`/`continue`/`return` inside it return a
generated `Step` value (`Continue{state}`, `Break{state}`, `Return{value}`; hax's `ControlFlow`), so nested
loops work.

**Builders**: `out.push(x)` in a loop becomes prepend plus one reverse, never append-per-step on a linked
list (quadratic). Repeated scans are flagged, and work is bounded at the boundary. (P1 #22)

**Mutation** (hax, ariadne): locals are rebound. `xs.push(a)` and `r.f = v` are accepted only on a fresh local
nothing else refers to, where they become a rebuilt value. Everything else is refused.

**Early return outside loops** (hax): the rest of the block is copied into each branch, up to a size limit;
past it, a continuation def.

**Callbacks**: Base's `List.map`/`filter`/`foldl` only when the callback captures nothing (Bend's templates
must be closed). A callback that captures locals becomes a generated recursive def that takes them as
extra parameters.

**Numbers**: prove Bend's meaning, and refuse every TS form whose JS meaning differs.
- `Nat` `+` and `*` are fine: past 2^48−1 Bend stops, and that surfaces as `BendRuntimeError`.
- Bounds and non-zero facts are tracked on the current version of each operand, across assignments,
  calls, joins and loops: a guard stops counting once its operand is reassigned (P1 #10's
  `if (a >= b) { b += 1; return a - b; }`).
- `Nat` `a - b` is accepted only where that tracking proves `a >= b` (`Nat.sub` stops at 0, JS goes
  negative). The fix it suggests: use `Int`, or guard the subtraction.
- Every intermediate result must be exact in both: `Math.floor(cents * 90 / 100)` overflows Bend at
  `cents = 2^42` even though the final price fits.
- `Math.floor(a / b)` is accepted on `Nat` with `b` proved non-zero. `%` is its own operation (JS's is
  signed and can be negative); only `Nat` remainder is accepted. Signed division and remainder are
  refused until int.bend has them.
- A `U32` wrap is accepted only where JS computes it exactly: `(a + b) >>> 0` is, `(a * b) >>> 0` is not
  (the product rounds in binary64 first), so multiplication needs `Math.imul`.
- Kinds never mix implicitly. Plain `number` gets a preflight report: every numeric decision the code
  needs (cents or ratio, which rounding), with per-field kind mappings that don't edit shared types.
  Rounding helpers have a specified rule, with tie and negative tests; arbitrary binary64 math and
  decimal libraries are refused. (P1 #9)
- These range rules apply to laws and helpers too, not only to exported functions: a law like
  `p * p + 1 !== p * p` is false in JS at `p = 2^27`. (P1 #2)

**Strings**: a Bend `String` is read by code point, not by UTF-16 unit (checked in the compiled `.mjs`).
The runtime refuses text with a lone surrogate both ways, in every field, item and map key, so every
string a translated function sees is well formed, and string literals are checked the same way at
translation. On well-formed text, `===`, `+`, `startsWith`, `endsWith` and `includes` (with no offset
argument) mean the same in both and are accepted. `[...s].length` is Bend's length. Plain `.length`,
indexing, `slice`, `charCodeAt`, offset arguments, locale operations and regexes count or depend on UTF-16
units or locale, so they are refused; the fix is to normalize outside the proven core. (P1 #11)

## Order

1. Done: the R3 and R4 review fixes (docs/reviews/), since the translator sits on the type reader, the
   codecs, the Bend reader and the build.
2. Done: research on how existing translators do this (docs/research/ts-to-bend-translation.md),
   folded in above. Still to check there: Creusot, Verus, Prusti, and translation validation work.
3. Done: the product review (docs/reviews/P1-report.md), folded in above.
4. Slice 1, as above: `step`, end to end.
5. `replay`; then `quote`, grants and the ledger, each lowering with its three tests.
6. The same product review again, on the built slices.
