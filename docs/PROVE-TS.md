# Proving existing TypeScript

bend-bridge's purpose: a developer with an existing TypeScript project points it at the functions
that must be right and writes laws that name them. The function is written once, in TypeScript, and the
app keeps running it. A change that breaks a law fails the build.

## Where it stands

A tagged function with a law builds end to end: bend-ts reads it, translates it, finds the proof and
compares the translation with the original. `examples/access` is the test bed, and its whole config is
`{ "prove": ["src/orders.ts"] }`.

- **Selecting.** A `@bend-ts` tag selects one function. `"prove"` in `bend-ts.json` selects every exported
  function of a file or folder. A tag inside a listed file fails the build. Helpers a selected function
  calls are translated with it.
- **Config.** Every field has a default and the file itself is optional. Types come from the selected
  functions' signatures, wherever they are declared. Generated files go under `bend-ts/`.
- **Laws.** Laws live only in `<file>.laws.ts`. `implies(condition, () => eq(...))` states a law with a
  condition, and Bend gets the condition as a hypothesis. A law that calls an unselected function fails
  and names the function and its file.
- **What the TS reader takes.** `switch` and `if` on a tag, `if` on a condition, `const` and `let`,
  assignment, `for...of` over an array, its `entries()` or its `keys()`, `forEach`, counted loops
  (`for (let i = a; i < b; i++)` with a bound the body leaves alone, and a `while (i < b)` whose last
  statement is `i++` and that has no `break` or `continue` of its own), `break` and `continue` in a `for`
  or `for...of`, `x++`, field reads and property chains
  (`order.customer.name`, `f(x).total`), `cond ? a : b`, a tag test as a value (`action !== "delete"`), a
  tag test that narrows inside `? :`, `&&` and `||`, unions tagged by a string or a boolean field, a
  union of plain values (`string | Nat`) narrowed by `typeof`, two tags compared with `===`, string
  enums, object and array literals, object spread, `[first, ...rest]`, tuples, object and array patterns
  to any depth, a field set or a `push` on a fresh local copy, top-level constants (a literal, a list, a
  lookup table), calls between translated functions, a function that calls itself over a list of its
  own children, generic functions and generic type aliases (one translation per concrete use), default
  and optional parameters, a default in a pattern, types written inline in a signature, a local `Set` of
  strings or numbers, array methods (`some`, `every`, `filter`, `map`, `find`, `findIndex`,
  `indexOf`, `reduce`, `includes`, `length`, `slice`, `concat`, `join`, `flat`, `flatMap`,
  `toReversed`, `toSorted` and `[...xs].sort` by number keys), an item by
  position (`xs[i]`, `xs[xs.length - 1]`, when TypeScript types it with `undefined`), record lookups
  and record literals (`stock[sku]`, `{ ...stock, [sku]: n }`), optional values (`T | undefined`,
  `null`, `??`, `?.`, a test for absence, also on the left of `&&` and `||`), template literals, string
  concat, a number in text, `startsWith`, `endsWith`, `includes`, `trim`, `split` and `length` on
  strings, a prefix or suffix cut off after the test for it (`s.startsWith("#") ? s.slice(1) : s`),
  two booleans compared, a pattern as a callback's parameter,
  comparisons on `Nat`, `U32`, `Int` and strings, `&&`, `||`, `!`, `Nat` arithmetic (`+`, `-`, `*`, `%`,
  `Math.floor(a / b)`, `Math.ceil(a / b)`, `Math.min`, `Math.max`, `+=`) and `Int` arithmetic (`+`, `-`, `*`, unary `-`,
  `Math.abs`). It refuses what JavaScript means differently, with the fix. The reader is one file per
  concern under `packages/ts/src/generator/read/`, and core's `kindOf` is the one owner of a host
  value's type.
- **Number ranges.** core `ranges.ts` walks every function and law. A subtraction that can go below zero
  and a division by a possible zero need a guard. A result that can pass 2^53 - 1 is refused. A local a
  loop only adds a fixed step to is bounded by the loop's rounds, so a counter over a list passes.
- **Proof search.** core `findProofs` tries `{==}`, a split on one parameter, a split on two, and
  induction on a `Nat`, a list or one of the developer's own recursive types. Then it rewrites the goal
  Bend prints with the proven lemmas in `packages/core/bend/` (`nat.bend`, `int.bend`, `string.bend`,
  `list.bend`, `map.bend`), with the project's
  own laws it has already proved, and with a law's own conditions. For a `for...of` loop or a counted
  loop it states and proves the helper law itself. When a goal is stuck on a condition it can't compute,
  wherever the condition sits in the goal, it states the helper law that makes the condition a variable
  and keeps the condition as a fact. A comparison of two `Nat`s is closed from the facts in hand by an
  order lemma that takes them, as `a <= b` gives `a <= 1 + b`, also where the comparison is one part of
  the goal. A condition that is the whole test of a `filter` is split once, before its parts. When a
  goal is stuck on a variable, a field, a nested record, an optional value, a list or a call's result,
  it splits on that. When it is stuck on a helper applied to a call, it states the helper's law for
  every value in that place. In an induction step it uses the law at the values the loop carries on.
  Lemmas that leave less to compute bring a goal to one form first, and `min` and `max` reorder as sums
  do. A goal that is only
  boolean algebra over stuck terms is closed by its truth table, and one that differs only in how a sum
  or product is grouped and ordered by a written chain of rewrites. It closes a case a law's condition
  rules out by refuting the condition. A law Bend shows false in one case is reported as false, with the
  case. Bend checks every candidate, and each found proof says how it was found. A rebuild checks each
  law's proof from the last build first and searches only for the rest. The steps are one file each
  under `packages/core/src/search/`.
- **Proof files.** `laws-ts.bend` holds the open statements, `proofs-ts.bend` the found proofs, and
  `check-ts.bend` is the entry the gate checks. The entry also imports the developer's optional
  `bend/proofs.bend`.
- **Comparison.** The original TS runs against bend-ts's reading of it (the host IR) and against the
  compiled translation, on every combination of the parameters' top-level cases, then on random inputs. A
  difference says whether the reader or the translator is wrong. An input past what compiled Bend holds
  (2^48 - 1) is compared with the reading only.
- **Report.** The build prints, and writes to `bend-ts.report.json`, each function's laws, how each was
  proven, the comparison counts, and the deliberate changes to the function that no law catches.

The translator (core `lower-host.ts`) owns the rules every frontend shares. The TS frontend
(`read-functions.ts`) only reads TypeScript into the host IR and refuses what JavaScript means
differently. What is in progress and what comes next is under "Order".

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
5. **The app always runs the original function.** Arithmetic is translated only where the range check
   shows JavaScript and Bend agree, because `a < a + 1` is provable in Bend and false in JS at 2^53.
6. **npm code is not proven.** A proven function takes a package's result as a parameter.
7. **bend-ts finds the proofs** by computation, case splits, induction and rewriting, and commits them as
   generated files. When it is stuck it asks for a helper law. A handwritten Bend proof is the last resort.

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
  - A `while` that isn't a counted loop, `do...while`, `for...in`.
  - `throw`/`try`, `async`, classes and `this`.
  - In-place change of a parameter or an aliased value (aliases are tracked through nested fields,
    captures and calls: `{...ledger}` still shares `balances`).
  - Code that observes object identity (`next === prior` on objects) or relies on undeclared extra fields:
    the domain is plain immutable data, and the binding returns fresh structural values. (P1 #7)
  - Closures used as values.
  - Recursion that isn't structural on a matched parameter, and mutual recursion (Bend forbids it).
  - `F32` arithmetic.
- **Later:** any other `while`, with a developer-written decreasing measure (`// @decreases expr`), compiled to recursion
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
4. Done: slice 1, `step`, end to end (docs/slices/S1-step.md), and the direct tie: the app runs the
   original and the build finds the proofs.
5. Done: `const`, `let`, `if` on a condition, comparisons, loops over arrays, a TypeScript runner for the
   host IR, mutants for the "changes no law catches" report, the `Nat` lemma library, number ranges with
   `Nat` arithmetic, zero config, and laws with conditions.
6. Done: property chains, `cond ? a : b`, tag tests as values, object spread, destructuring and module
   constants in the reader; laws take every value a function takes; the reading comparison; `Int` ops with
   an `Int` lemma library; array methods, `Math.min`, `Math.max` and string concat in core.
7. Done: the reader for array methods, `Math.min`, `Math.max`, template literals, `Int`, optional
   values, `[first, ...rest]`, `break`, `continue` and counted loops; the reader split by concern
   (`read/`); the condition split, the field split and proof reuse in the search.
8. Done: array methods lower to plain recursion, so a law about one method applied to another
   (`allDone(completeAll(tasks))`) proves by induction; the search is one file per step under
   `packages/core/src/search/`, with helper laws for counted loops, induction on the developer's own
   recursive types, goals that are only boolean algebra, sums with their terms reordered, and splits on
   optional values.
9. Done in the reader: optional chaining, inline types in a signature, string and boolean tags, string
   enums, default and optional parameters, nested patterns, `xs[i]`, array patterns, `slice`, `find`,
   `reduce`, string methods, record lookups, constant tables, tuples, `concat`, `join`, `push` and field
   sets on a fresh local copy, `forEach`, `Math.abs`, `reverse`, `findIndex`, and narrowing inside
   `? :`, `&&` and `||`, numbers in text, `flat`, `flatMap`, the index in loops and callbacks, a `while`
   that counts, generic functions and type aliases (one translation per concrete use), recursion through
   a list of children, `Math.ceil`, `sort`, `trim`, `split`, a string's length, a local `Set`, and a
   default in a pattern. Inputs that bound a counted loop are drawn small. Twelve untuned trial modules
   build end to end with every law found by bend-ts.
10. Done: a union of plain values told apart by `typeof`, a variable narrowed twice, narrowing after an
    early return on `a || b`, a spread literal held in a local, a pattern as a callback parameter, an
    optional compared with a value, two booleans compared; in the search, a split on a condition, a
    list or a call's result that a goal is stuck on, list lemmas for lengths, order lemmas that need a
    fact, used on a comparison anywhere in a goal, a helper law stated by generalising a stuck call,
    lemmas that simplify applied before a sum is sorted, a two-part filter condition split whole, and
    the hypothesis used at the values a loop carries on. Nineteen untuned trial modules build from
    scratch with every law found, 172 laws in all.
    Since then: string lemmas, a hypothesis brought to normal form, induction on a list that is a field
    and loops that carry two counters in the search, and a known prefix or suffix cut from a string in
    the reader. The trial modules have not been built again since.
11. Open: whether a result that can pass 2^53 - 1 prints its condition beside the law or refuses the
    build. It refuses today, which refuses `price * qty` and every running total in a loop.
12. Open: what a `throw` means for a law. It is refused today.
13. N1: host-neutral names in core's type IR. `Field.ts` becomes `host`; `tsExpr`, `maybe.style`,
    `map.style` and `readonly` move to the frontend's own tables; unions become plain named cases, and
    each frontend owns how a case is told apart.
14. N3: join points in core. A large continuation becomes a lifted def behind one size limit, instead of
    a copy in each arm.
15. `quote`, grants and the ledger, each lowering with its three tests.
16. Laws over any sequence of events, for reducers like `step`. The proof has the same form each time, so
    bend-ts generates it.
17. The certificate: a host IR interpreter written in Bend, then per function a proof that the generated
    function does what the host IR says for every input.
18. N6: run the laws' TS predicates on the candidate too. The Bend proof covers the candidate, and
    agreement on generated inputs ties it to the original.
19. The product review again, on the built slices.
20. Beyond the first subset: typed errors, then classes with private state, then `await` on outside
    services, where the service's answer is an input and the law holds for any answer.
21. N7: Go and Python frontends, each reading into the same host IR. Go reads with `go/packages` and
    `go/types`, Python with `ast` and mypy.
22. N8, open: the marker name. It is `@bend-ts` today. The proposal is `@bend`, with `//bend:prove` in Go
    and `@bend.prove` in Python.
