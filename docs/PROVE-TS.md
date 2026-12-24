# Proving existing TypeScript

bend-bridge's purpose: a developer with an existing TypeScript project points it at the functions
that must be right and writes laws that name them. The function is written once, in TypeScript, and the
app keeps running it. If a function breaks its law, the build fails: on the first build and on every one after.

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
- **What the TS reader takes.** The forms it translates, and those it refuses with the fix, are in the tables of
  `packages/ts/README.md`. The reader is one file per concern under `packages/ts/src/generator/read/`, and
  core's `kindOf` is the one owner of a host value's type.
- **Number ranges.** core `ranges.ts` walks every function and law. A subtraction that can go below zero
  and a division by a possible zero need a guard. A result that can pass 2^53 - 1, where JavaScript rounds,
  is a limit of each law that computes it: the law is proven for every input that stays under, and the
  report prints the operation. An input past a limit is left out of the runs, and counted. A local a
  loop only adds a fixed step to is bounded by the loop's rounds, so a counter over a list passes.
- **Functions that throw.** core `withOutcomes` runs once, before anything else is made of the functions. Each
  one that can throw returns an outcome, that it threw or its value, and ends where a call it makes threw. A law
  about one compares outcomes. The error's class and message are not read, and `try` is refused.
- **Proof search.** core `findProofs` tries `{==}`, a split on one parameter, a split on two, and
  induction on a `Nat`, a list or one of the developer's own recursive types. Then it rewrites the goal
  that is left with the proven lemmas in `packages/core/bend/` (`nat.bend`, `int.bend`, `string.bend`,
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
  rules out by refuting the condition. Each found proof says how it was found. The steps are one file each
  under `packages/core/src/search/`, and the order they run in is `ROUNDS` in `passes.ts`.
- **Checking a guess.** The search asks a `ProofChecker`. bend-bridge ships the checker of one Bend version
  in `packages/core/vendor/bend` and loads it once, in a worker thread. It gives goals and refusals as data, and one check
  of a proof with a `?TODO` in each open place gives every goal left. Where it has no answer, because a check
  took over 60 seconds or ran out of stack, the installed Bend is asked. When another version of Bend is installed, the
  search asks only that one, which is slower, and the build says so.
- **What decides.** The installed Bend checks every found proof in one run at the end. A law the search calls
  false is reported as false, with the case, only when the installed Bend refuses the same proof with the same two sides.
  Otherwise the law stays open, and the build asks for a bug report. A check that was stopped proves nothing and refutes nothing.
- **Proof files.** `laws-ts.bend` holds the open statements, with the helper laws the search stated.
  `proofs-ts.bend` holds the found proofs, and `check-ts.bend` is the entry the gate checks. The entry also imports the
  developer's optional `bend/proofs.bend`. All three are written even when a law stays open. The next build checks
  the saved proofs first, all in one check, drops each one that no longer holds with those that use it, and searches only for the rest.
- **Generated inputs.** Each law and each function runs on 200 inputs, or on every input where there are fewer. First come
  the combinations of the parameters' top-level cases, then each case of each part inside them, then random rows. The
  numbers and strings in the code that runs, and the numbers beside them, are among the cases and are drawn often, as a
  comparison changes its answer there. A value is often drawn twice in one row, so two keys or two amounts are equal. A
  number that bounds a loop is at most 64. No row comes twice. The seed is 1 unless `BEND_TS_SEED` names another, so
  the same code gives the same build.
- **Comparison.** The original TS runs against bend-ts's reading of it (the host IR) and against the
  compiled translation, on those inputs. A
  difference says whether the reader or the translator is wrong. An input past what compiled Bend holds
  (2^48 - 1) is compared with the reading only. Each law runs against its reading too, on its own inputs: whether its
  conditions hold, and the value of each side. A law that holds and is read as another one stops the build, since the reading is what gets proven.
- **Skipping work.** `bend-ts.lock.json` has a digest of everything a build could have looked at: every file TypeScript read,
  every path it looked for, found or not, with where each link leads (TypeScript itself says what it asks), the names of all sources
  in the project's folders, the package lock files, the developer's Bend files, the config, the seed, and the versions of Bend, TypeScript and bend-ts. When
  that digest and every output are the same, a build ends at once, and so does `bend-ts check`. Else every step runs but two:
  proving and compiling keep their result when the Bend files they read are the same. `--force` runs those too. When something
  TypeScript asked about changed while the build read, no digest is written and the next build runs. A build also removes what the
  last one wrote and it doesn't, and waits for another build of the same config.
- **Report.** The build prints, and writes to `bend-ts.report.json`, each function's laws, how each was
  proven, the comparison counts, and the deliberate changes to the function that no law catches.

The translator (core `lower-host.ts`) owns the rules every frontend shares. The TS frontend
(`read-functions.ts`) only reads TypeScript into the host IR and refuses what JavaScript means
differently. What comes next is under "To build, in order".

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
5. **The app always runs the original function.** A law is claimed only where every number it computes
   stays exact in JavaScript, because `a < a + 1` is provable in Bend and false in JS at 2^53.
6. **npm code is not proven.** A proven function takes a package's result as a parameter.
7. **bend-ts finds the proofs** by computation, case splits, induction and rewriting, and writes them to
   generated files. When it is stuck it asks for a helper law. A handwritten Bend proof is the last resort.

The evidence is in WebResearch/ (start with its README).

## What gets claimed

A build that passes says: **the Bend translation is proven to obey the laws, and it agrees with the
original TS on every input it was compared on.** It never says "your TS is proven": JS and Bend differ
(binary64 rounding, UTF-16 strings, object identity), and no theorem connects them yet. Every binding,
report and README line uses that wording, and shows the resolved TS statement, the Bend proposition, its
assumptions and what is trusted (the translator, the codecs, Bend), side by side.

## What every form must guarantee

Every new lowering ships with its refusal test, a semantic test (TS in, expected Bend out, Bend compiles) and
a comparison test.

**The law is tied to the code that runs**.
- The original runs, and the comparison ties it to the proven translation. The report says so.
- The codecs the comparison uses are generated from the original's resolved signature. Optional
  arguments and defaults follow JS call semantics, or are refused. Overloads, assertion signatures and
  type predicates are refused.
- Comparisons and property runs execute in an isolated runner with the app's module resolution. A module
  with import-time effects (a database client, live config) is refused with its import trace, or its pure
  dependency closure is extracted.

**Every target has a relevant, proved law**.
- Laws are registered against target IDs, checked by resolved symbol. The report shows each target as
  directly covered, covered only through helpers, or uncovered, and a required target with no law fails
  the build.
- `implies(pre, post)` evaluates `post` lazily. A property run reports how many cases met `pre`; a law
  with no applicable case fails. Enforced function requirements are kept apart from one law's hypotheses,
  and a hypothesis never justifies arithmetic in the exported function.
- Statements, generated proofs and the developer's own proofs are separate files. A proof is
  `def Laws.name(..)`, which Bend checks against the law it imports.

**What runs is what was checked**.
- Every TS-side file is written only after every proof and compile passed.
- The build promotes the whole staged bundle, puts it back if the comparison fails, and writes `bend-ts.lock.json` last. Still to
  build: blocking the dependents of a refused target while unaffected targets keep their diagnostics. The
  last good bundle is kept for rollback, never as evidence about the current source.

**A stop is never agreement**.
- `bind`: only Bend's own stops become `BendRuntimeError`; any other throw goes up unchanged.
- A candidate that stops where the TS returned fails the comparison by default. Stops are reported by
  cause; every target needs successful cases. Proved range conditions, or an explicit partial domain
  with tested errors, keep the conditional theorem apart from a no-stop guarantee.

**A useful result before the first proof**.
- Per-target status: refused, counterexample, sampled only, proof open, proved, compared, deployed.
  Sampled-only code is never exported as proven.
- Checked recipes for reflexivity, finite switches, list induction and common fold and Int lemmas. A TS
  invariant (a strengthened helper law) is written in TS. The failing goal is shown with its source branch
  and hypotheses. Helper names stay stable across unrelated edits. An AI may write proofs, against
  fixed statements, through the normal kernel check.

**Scope comes from the selected signatures**. The type root is the selected exports and their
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

**Outside the subset**, each refused with a fix: a `while` that isn't a counted loop, `do...while`, `for...in`, `async`,
classes and `this`, a change to a parameter or an aliased value, code that observes object identity, and
`F32` arithmetic.

**Loops** (Aeneas): a loop becomes `f.loop0(shrinking, ...carried)`, where `carried` is every local the body
assigns, and the code after the loop is its base case. `break`/`continue`/`return` inside it return a
generated `Step` value (`Continue{state}`, `Break{state}`, `Return{value}`; hax's `ControlFlow`), so nested
loops work.

**Builders**: `out.push(x)` in a loop becomes prepend plus one reverse, never append-per-step on a linked
list (quadratic). Repeated scans are flagged, and work is bounded at the boundary.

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
  calls, joins and loops: a guard stops counting once its operand is reassigned, as in
  `if (a >= b) { b += 1; return a - b; }`.
- `Nat` `a - b` is accepted only where that tracking proves `a >= b` (`Nat.sub` stops at 0, JS goes
  negative). The fix it suggests: use `Int`, or guard the subtraction.
- Every intermediate result counts, not only the last: `Math.floor(cents * 90 / 100)` overflows Bend at
  `cents = 2^42` even though the final price fits.
- `Math.floor(a / b)` is accepted on `Nat` with `b` proved non-zero. `%` is its own
  operation, because JavaScript's is signed.
- A `U32` wrap is accepted only where JS computes it exactly: `(a + b) >>> 0` is, `(a * b) >>> 0` is not
  (the product rounds in binary64 first), so multiplication needs `Math.imul`.
- Kinds never mix implicitly. Plain `number` gets a preflight report: every numeric decision the code
  needs (cents or ratio, which rounding), with per-field kind mappings that don't edit shared types.
  Rounding helpers have a specified rule, with tie and negative tests; arbitrary binary64 math and
  decimal libraries are refused.
- These range rules apply to laws and helpers too, not only to exported functions: a law like
  `p * p + 1 !== p * p` is false in JS at `p = 2^27`.

**Strings**: a Bend `String` is read by code point, not by UTF-16 unit (checked in the compiled `.mjs`).
The runtime refuses text with a lone surrogate both ways, in every field, item and map key, so every
string a translated function sees is well formed, and string literals are checked the same way at
translation. On well-formed text, `===`, `+`, `startsWith`, `endsWith` and `includes` (with no offset
argument) mean the same in both and are accepted. `[...s].length` is Bend's length. Offsets, locale
operations and regexes count or depend on UTF-16 units or locale, so they are refused.

## To build, in order

1. Host-neutral names in core's type IR. `Field.ts` becomes `host`; `tsExpr`, `maybe.style`, `map.style` and
   `readonly` move to the frontend's own tables; unions become plain named cases, and each frontend owns how a
   case is told apart.
2. Join points in core. A large continuation becomes a lifted def behind one size limit, instead of a copy in
   each arm.
3. `quote`, grants and the ledger, each lowering with its three tests.
4. Laws over any sequence of events, for reducers like `step`. The proof has the same form each time, so bend-ts
   generates it.
5. The certificate: a host IR interpreter written in Bend, then per function a proof that the generated function
   does what the host IR says for every input.
6. The laws' TS predicates run on the candidate too.
7. Classes with private state, then `await` on outside services, where the service's answer is an input and the
   law holds for any answer.
8. Any other `while`, with a developer-written decreasing measure, `// @decreases expr`.
9. Go and Python frontends, each reading into the same host IR. Go reads with `go/packages` and `go/types`,
   Python with `ast` and mypy. Each language's tool and tag have their own name: `bend-ts`, `bend-go`.
