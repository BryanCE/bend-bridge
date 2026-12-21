# Proving existing TypeScript

bend-bridge's purpose: a developer with an existing TypeScript project points it at the functions
that must be right and writes laws that name them. The function is written once, in TypeScript, and the
app keeps running it. A change that breaks a law fails the build.

## Where it stands

Slice 1 proves an existing TS function, `step`, end to end (docs/slices/S1-step.md). Built and
committed:

- A function is selected by a `@bend-ts` tag, or by listing its file or folder under `"prove"` in
  `bend-ts.json`. A tag inside a listed file fails the build.
- Laws live only in `<file>.laws.ts`. A law that calls an unselected function fails and names the
  function and its file.
- Arithmetic is refused, and the message says why.
- `findProofs`, core's proof search, tries `{==}`, then a split on one parameter, then on two. Bend
  checks every candidate.
- There are three proof files. `laws-ts.bend` holds the open statements, `proofs-ts.bend` the found
  proofs, and `check-ts.bend` is the entry the gate checks. The entry also imports the developer's
  optional `proofs.bend`.
- The comparison runs every combination of the parameters' top-level cases before random inputs, and
  reports how many ran.

The translator (core `lower-host.ts`) owns the rules every frontend shares. The TS frontend
(`read-functions.ts`) only reads TypeScript into the host IR and refuses what JavaScript means
differently. It reads branches on tags (`switch`, `if`), `return`, field reads, object literals, calls
between translated functions, and literals. What is in progress and what comes next is under "Order".

## The design

One way to do each thing. The build fails on anything else.

1. **One function is selected by the JSDoc tag `@bend-ts`. A whole file or folder is selected in
   `bend-ts.json`:** `{ "prove": ["src/payments.ts", "src/billing/**"] }`. That covers every exported
   function in it, with no tags. A tag inside a listed file fails the build, so each function is selected
   in one place.
2. **Every selected function has at least one law, and a law names only selected functions.** The build
   fails otherwise, with the file and line.
3. **Helpers need no selecting.** What a selected function calls is translated with it.
4. **Laws are TypeScript, in `<file>.laws.ts` beside `<file>.ts`.** They import the real functions.
5. **The app always runs the original function.** Until bend-ts checks number ranges it refuses arithmetic,
   because `a < a + 1` is provable in Bend and false in JS at 2^53.
6. **npm code is not proven.** A proven function takes a package's result as a parameter.
7. **bend-ts finds the proofs** by computation, case splits, induction and rewriting, and commits them as
   generated files. When it is stuck it asks for a helper law. A handwritten Bend proof is the last resort.

The tasks still moving the build to this design are in docs/slices/S1-step.md, under "Move to the
direct tie".
The evidence is in WebResearch/ (start with its README).

## What gets claimed

A build that passes says: **the Bend translation is proven to obey the laws, and it agrees with the
original TS on every input it was compared on.** It never says "your TS is proven": JS and Bend differ
(binary64 rounding, UTF-16 strings, object identity), and no theorem connects them yet. Every binding,
report and README line uses that wording, and shows the resolved TS statement, the Bend proposition, its
assumptions and what is trusted (the translator, the codecs, Bend), side by side. (P1 #2)

## The first slice: one real export, end to end

P1's verdict: pilot one pure function and carry it all the way to production before widening the subset.
Slice 1 takes the example's state machine, `step(state, event)`, exported from
`examples/payments/src/payments.ts`:

1. **Select** `step`, by its tag or its file in `bend-ts.json`. A no-write readiness scan follows its resolved
   dependencies in the app's real tsconfig and lists what blocks it, as the shortest path from the export.
2. **Run its laws in TS first.** `first_pay_wins` runs as a property test against the original, with
   values generated from the type IR (plus the project's fixtures), shrunk and printed with a replay seed.
   This works on day one, before any Bend is written.
3. **Translate** `step` to generated Bend; refusals name where, why and the fix.
4. **Prove** the exact statements, with proofs bend-ts finds or the developer's own, checked by Bend and
   `--verdict`.
5. **Compare** the staged candidate against the original in an isolated runner, on the same generated
   and fixture inputs, including the law's own TS predicate on both.
6. **Leave the app alone.** It keeps importing and running the original `step`.
7. **Stay fresh.** A fingerprint of the resolved sources, laws, proofs, config, tools and outputs; the app's
   build fails when any of them changed since the last bend-ts build.
8. **Prove it catches mistakes.** The slice's own tests include a deliberately broken transition (the law
   must fail in TS and in Bend), and a `step` that returns its input unchanged (coverage must reject it).

Then `replay` (a loop with an early exit, and an induction proof with a recipe), then bounded `quote`,
optional grants and ledger updates. Every new lowering ships with its refusal test, a semantic test (TS
in, expected Bend out, Bend compiles) and a comparison test.

## What the slices must guarantee

These are P1's findings, grouped by cause. Each is built once and used by every slice.

**The law is tied to the code that runs** (P1 #1, #16, #17).
- The original runs, and the comparison ties it to the proven translation. The report says so.
- The codecs the comparison uses are generated from the original's resolved signature. Optional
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
- Statements, generated proofs and the developer's own proofs are separate files. A proof is
  `def Laws.name(..)`, which Bend checks against the law it imports.

**What runs is what was checked** (P1 #5, partly built in R4).
- R4 already stages compiles and writes every TS-side file only after every proof and compile passed.
- The build writes the fingerprint (`bend-ts.lock.json`) and promotes the whole staged bundle. Still to
  build: blocking the dependents of a refused target while unaffected targets keep their diagnostics. The
  last good bundle is kept for rollback, never as evidence about the current source.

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
  and hypotheses. Helper names stay stable across unrelated edits. An AI may write proofs, against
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

**Numbers**: prove Bend's meaning, and refuse every TS form whose JS meaning differs. All arithmetic is
refused until bend-ts checks number ranges; these rules apply from then.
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
2. Done: research on how existing translators do this (docs/research/ts-to-bend-translation.md), folded
   in above. WebResearch/02 covers Creusot, Verus and Prusti, and WebResearch/07 translation validation.
3. Done: the product review (docs/reviews/P1-report.md), folded in above.
4. Done: slice 1, `step`, end to end (docs/slices/S1-step.md).
5. Done: D1 to D6, D8 and D9, the proof search in core, the three proof files and the case-pair
   comparison.
6. In progress: D7, D10, D11 and D12. The app runs the original, and the build uses the search.
7. In progress: N2, which brings `const`, `if` on a condition and `Nat` comparisons. The host IR gets
   `let` and an `op` node whose name carries its meaning, such as `nat.add`, `u32.add.wrap` or
   `int.div.trunc`. A frontend picks the op or refuses. Division, indexing and map lookup take their guard
   from an enclosing branch.
8. In progress: N5, a TypeScript runner for the host IR. It allows a three-way comparison of host, IR and
   Bend that shows whether the frontend or the core is wrong.
9. In progress: a `Nat` lemma library for the proof search.
10. In progress: mutants of each function, for a "changes no law catches" report.
11. Next: number ranges, so proven functions can do arithmetic, with a larger lemma library.
12. N1: host-neutral names in core's type IR. `Field.ts` becomes `host`; `tsExpr`, `maybe.style`,
    `map.style` and `readonly` move to the frontend's own tables; unions become plain named cases, and
    each frontend owns how a case is told apart.
13. N3: join points in core. A large continuation becomes a lifted def behind one size limit, instead of
    a copy in each arm.
14. N4: lists and loops, as `each` and `repeat` with carried locals. Slice 2 is `replay`, and needs an
    induction proof recipe. Each running-total loop ships with a generated helper law.
15. `quote`, grants and the ledger, each lowering with its three tests.
16. Laws over any sequence of events, for reducers like `step`. The proof has the same form each time, so
    bend-ts generates it.
17. `implies` for laws with conditions. The build fails when no tested input meets the condition.
18. The certificate: a host IR interpreter written in Bend, then per function a proof that the generated
    function does what the host IR says for every input.
19. N6: run the laws' TS predicates on the candidate too. The Bend proof covers the candidate, and
    agreement on generated inputs ties it to the original.
20. The product review again, on the built slices.
21. Beyond the first subset: typed errors, then classes with private state, then `await` on outside
    services, where the service's answer is an input and the law holds for any answer.
22. N7: Go and Python frontends, each reading into the same host IR. Go reads with `go/packages` and
    `go/types`, Python with `ast` and mypy.
23. N8, open: the marker name. It is `@bend-ts` today. The proposal is `@bend`, with `//bend:prove` in Go
    and `@bend.prove` in Python.
