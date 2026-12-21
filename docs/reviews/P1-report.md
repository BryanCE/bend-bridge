## 1 A green build can leave the five production functions untouched

Situation: Take a checkout service with five existing exports: `step(state, event)` switches on tags; `replay(events, state)` loops over `step` and breaks on a final state; `quote(order)` rounds a percentage discount and checks expiry; `canRefund(user, state)` searches optional grants; `post(ledger, adjustment)` updates balances and saves them. The team wants first payment wins, refund is final, discounts never raise the price, no grant means no refund, and posting changes only the named account.

What happens:

**Today**, following `packages/ts/README.md` and `examples/payments`:

1. Install Bend and the TS generator, expose the data types in a types module, change cents/counts to `Nat`, balances to `Int`, and separate I/O from data. Configure types, codecs, Bend modules and laws in `bend-ts.json`.
2. Run `bend-ts build`. The first run writes Bend types and asks for Bend files. It hasn't read any of the five bodies.
3. Port the switch and the loop to `payment.bend` by hand. Decide how to represent rounding, time, missing grants and map updates; leave saving in TS. Write five **Bend** statements and proofs in `LAWS.bend`. There is no check that the port implements the original rules.
4. Rebuild, check the bindings with tsc, switch callers to `payment.*` from `payment.gen`, and ship the `.mjs` alongside it. Only those callers run the checked port. If the team stops at step 3 or keeps the old imports, it has proven nothing about its running TS.

**With `docs/PROVE-TS.md`**, the same team would:

1. List five `path#export` entries or tag the functions. First resolve the number kinds and all called helpers. `step` and a simple `replay` fit; `quote` hits JS math/time, `canRefund` hits `?.`/`??` before the supported `some`, and `post` hits mutation, map operations and I/O.
2. Rewrite the latter three as a bounded price calculation with time passed in, an explicit missing-grants branch, and a pure next-ledger function inside an unproven save wrapper. Where lookup/update isn't supported, even that last extraction needs another split.
3. Import the originals into TS laws, translate, finish proofs in Bend, rebuild and compare originals with generated candidates. This checks statements about the translations, not equivalence to the originals.
4. Change app imports to `.proven.ts`. One worker still imports `replay` through the old barrel. Another calls a same-file `step` by lexical reference; changing the barrel doesn't redirect it. Both typecheck. The law tests intentionally use the originals, so also pass. There is no check on either production path.

Fix: Give each selected export one stable public entry point backed by the checked implementation. Keep originals private to translation, tests and law imports. Provide a migration and a resolved-reference check for direct, re-exported and same-file bypasses, with a production-entry integration test. Report exactly which cores run there; don't label the whole save operation proven.

## 2 A successful call can violate the TypeScript postcondition even when the Bend law is true

Situation: `quote` returns a `Nat` amount `p`. Consider the arithmetic sanity law `p * p + 1 !== p * p`, where `p = quote(order)`. A one-line order can return `2 ** 27` cents.

What happens: The call itself succeeds. In mathematical naturals the inequality holds. In JS both sides round to the same binary64 number at `2 ** 54`. No overflow in the deployed **function** is needed; the error is in the **law**. Comparing function outputs won't find it, and finitely many runs of the original law aren't a proof of its translation. A wrong lowering of a condition shared by code and law can likewise make both agree in Bend.

Fix: Apply semantic checks and range obligations to specifications, intermediates and helpers as well as exported functions. Refuse or explicitly bound expressions outside the shared exact domain. Show the resolved TS statement, generated proposition, assumptions and trusted components together. Say “Bend translation proven; TS agreement tested,” not “original TS proven.” Run the independent TS predicate against both implementations on the same cases.

## 3 Treating every `BendRuntimeError` as agreement hides broken replacements

Situation: A guarded `quote` computes `Math.floor(cents * 90 / 100)` at `cents = 2 ** 42`. The product exceeds Bend's `2 ** 48 - 1`, but is exact in JS and the final price fits. With signed deltas, even `[MAX, 1, -1]` can stop in a left fold and succeed in a right fold.

What happens: Today's contract is explicitly **if a call returns**. The plan lets a runtime stop count as a differential pass. `bind` in `packages/ts/src/runtime/index.ts` wraps *any* exception from the compiled function, not just arithmetic overflow. Even a candidate that always throws could pass that comparison. A valid checkout can start failing after the import switch.

Fix: A TS return versus a candidate stop must fail comparison by default. Check all intermediates in source evaluation order. Offer proved range conditions or an explicit, enforced partial domain with separately tested errors. Report stops by cause and require successful cases. Keep the conditional theorem distinct from a no-stop guarantee.

## 4 The plan doesn't require a proved, relevant law for each target

Situation: The team selects five exports but writes only `refunded_is_final`. Or its law imports a different, also translatable `replay` from a legacy module. A `replay` that always returns its input state satisfies both final-state laws in the example.

What happens: `getAliasedSymbol` makes the link to the **actual imported declaration** real, not to the developer's intended target. tsc can't tell those apart. Today `examples/payments/src/bend/payment.gen.ts` says `ALL PROOFS CHECK` while `order_total`, `balance_of` and `apply_adjustment` correctly say no laws mention them. `order_total` ignores the coupon and `apply_adjustment` doesn't enforce limits. Even a law mentioning a function need not constrain the behavior of interest. An old proof can still check after weakening a statement.

Fix: Register named laws against expected target IDs, check resolved calls, and show direct, helper-only and uncovered targets. Fail required coverage on a missing, moved, refused or test-only law; diff statements and assumptions on changes. Show properties rather than a binary function badge. Include a positive transition and a deliberate bad implementation in onboarding: the suite should reject “always return state.”

## 5 Keeping the last good output makes a stale proof look current

Situation: Change only a helper used by `step`, remove an `@bend` tag, or introduce `throw` into a previously accepted target. Skip the rebuild or let it fail. Another of the five still translates.

What happens: A body-only change doesn't affect tsc or `satisfies`. The old import remains usable. The plan both allows per-function progress and keeps the last output, without specifying what happens to rejected targets or callers. Today's `packages/ts/src/generator/build.ts` writes codecs then compiles modules in turn; a late failure can also leave a mixed set. A comparison that imports the last successful file wouldn't even test the new candidate.

Fix: Stage a complete candidate, prove, typecheck and compare **that** bundle before promotion. Record a fingerprint of resolved source dependencies, laws, proofs, config, tools and outputs. Require a freshness check in the app build, including `.mjs` and removed targets. Preserve the last good bundle for rollback, not as evidence about current source. Continue diagnostics for unaffected targets but block dependents of refusals.

## 6 Optional and nullable fields can lose a distinction the function is allowed to test

Situation: A common permission patch has `grant?: string | null`; missing means inherit, `null` means revoke. `patch.grant === null` is a primitive comparison. More routinely, `canRefund` uses `user.grants?.some(g => g.code === code) ?? false`.

What happens: `nullish()` in `packages/ts/src/runtime/index.ts` maps missing and null to the same `None` and returns null. No translation after that encoding can recover the distinction. The first function must not be accepted as-is. The second is a common safe case, yet `?.` and `??` aren't in the first subset. Substituting `||` loses legitimate zero, false and empty-string values. Even the listed `&&` and `||` return operands in JS, not necessarily booleans: `limit || defaultLimit` returns a number.

Fix: Lower nullish-only chains to lazy `Maybe` matches, evaluating the receiver once. Encode separate absent/null/value cases when distinguished, or refuse with a tagged-patch fix. Handle own-key presence separately from explicit undefined. Lower logical operators as lazy operand selection with modeled truthiness or require booleans. Test missing, undefined, null and present values.

## 7 TypeScript's structural types do not imply the bridge's value semantics

Situation: `step` returns the same object on an ignored event. A caller uses `next === prior` to suppress a write. Another passes a state variable with an extra `auditId`; a common immutable update is `{...state, status: "refunded"}`.

What happens: Today's bindings return fresh data and drop undeclared fields. JS preserves identity on the first path and copies the extra enumerable field on the second. Both calls can be well typed. Structural tests over generated exact-shape inputs won't see either difference. Even “field reads” can run getters: encoding eagerly reads fields the original branch never touched. The sample law's `deepEqual` also needs a definition: comparing all JS keys and comparing only modeled fields can give opposite verdicts on that `auditId`.

Fix: Make the domain a visible opt-in to plain immutable data and structural results, not an unrestricted drop-in. Validate or canonicalize at the app edge, reject unsupported accessors/observable identity, and flag caller assumptions during migration. Lower fixed-shape data spreads in overwrite order; refuse open/dynamic spreads or preserve extras in an explicit TS wrapper. Ship a typed `deepEqual` with explicit semantics for fields, absence, dates and maps; recognize bridge helpers by resolved symbol, not spelling. Test real payloads, not only codec-shaped records.

## 8 `implies` needs a non-vacuity check and a runtime contract

Situation: `implies(percent <= 100, quote(o) <= subtotal(o))` is the team's discount law. `percentOff: Nat` still admits 101. Independently generated 48-bit naturals rarely hit a business range, and two random account IDs rarely match.

What happens: A conditional theorem says nothing for 101. A property run can pass with zero applicable examples; a contradictory guard can even prove vacuously. Ordinary TS `implies(pre, post)` also evaluates `post` when `pre` is false, unlike a guarded obligation. The plan doesn't say whether a guard is a caller requirement or merely a hypothesis for one law.

Fix: Distinguish enforced function requirements from law-local hypotheses. Render both on the binding, evaluate guarded tests lazily, and require witnesses and counts of applicable cases per law. Generate correlated data, boundary cases and invalid cases. Never use a law-local hypothesis to justify unsafe arithmetic in the exported function.

## 9 A normal pricing function fails before its first proof

Situation: `quote` starts with `number` fields, `let total = 0`, `total += item.price * item.qty`, then `Math.round(total * (1 - pct / 100))`. Ordinary `number` and inferred locals are pervasive in TS; fractions and rounding are routine in pricing.

What happens: Today's reader rejects plain `number`. Soft brands don't make tsc enforce integer ranges. TS also widens arithmetic back to `number`. The proposed `Math.floor(a / b)` rule neither accepts this code nor supplies the same rounding policy. Changing dollars to cents, `round` to `floor`, or the order of discount and tax is a business change, not translation.

Fix: Give a preflight report of every required numeric decision, allowing per-field/parameter kind mappings without editing shared DTOs. Infer local kinds from operands and control flow; ask on ambiguity. Support checked integer cents, ratios and explicitly specified rounding helpers with tie/negative tests. Refuse arbitrary binary64, F32-dependent behavior and decimal libraries without a faithful model. Make migration run the team's existing golden prices.

## 10 The proposed arithmetic guards aren't sufficient even for integers

Situation: `if (a >= b) { b += 1; return a - b; }` invalidates the guard. A U32 helper spells wrapping explicitly as `(a * b) >>> 0` with both inputs `0xffffffff`.

What happens: At `a === b` the first result is −1 in JS, zero under saturating subtraction. The U32 example yields 0 after JS double rounding but 1 under exact modular multiplication. A wrap marker alone isn't enough. `%` isn't an instance of `Math.floor(a / b)` either; JS signed remainder can be negative, and `int.bend` doesn't supply signed division/remainder.

Fix: Track bounds and nonzero facts on the current versions of operands across assignments, calls, joins and loops. Accept only individually justified operations: bounded Nat floor division/remainder, exact intermediates for explicit wraps, or a modeled `Math.imul` idiom. Refuse the rest, including unsupported signed cases. Include these counterexamples in pass tests.

## 11 Even the accepted string operations can change authorization decisions

Situation: `canRefund` compares a grant code with an account code. JS distinguishes `"\uD800"` from `"\uFFFD"`; both are strings. Prefix and substring checks are common for scopes; case folding, trimming, splitting and regexes are common at input boundaries.

What happens: `string()` accepts both. `str_in` in `examples/payments/src/bend/payment.mjs` replaces lone surrogates with U+FFFD on converted string arguments. Equality alone can therefore change. Also `"😀".includes("\uDE00")` is true in JS, not a complete-character search. Deferring just `.length` and indexing isn't enough. TS string methods can also take UTF-16 offsets.

Fix: Validate well-formed strings consistently, including nested fields, literals and keys, or model code units explicitly. Lower equality, concatenation and offset-free prefix/suffix/contains on the shared domain. Refuse unsupported offsets, indexing, slice, locale operations and regexes; suggest normalizing outside the proven core. Test compiled calls, not just codec round trips.

## 12 The planned separate proof file doesn't fit today's proof gate

Situation: The developer generates statements and writes `def L.refunded_is_final(...)` in their own file, exactly as proposed.

What happens: `packages/core/src/steps.ts` calls `unprovenLaws` on the configured file before invoking Bend. `packages/core/src/read-module.ts` looks there for same-name defs. Pointing it at statements rejects the split; pointing it at proofs alone loses the local statements used for coverage and binding comments. `docs/DESIGN.md` also records the editor flagging standalone statements as unproved.

Fix: Generate one checked entry point importing the exact statement set and including the owned proofs. Track expected law IDs separately, verify completeness with Bend and `--verdict`, and read binding metadata from the statements. Test missing imports, deleted proofs, renamed laws and a working split in an editor-ready example.

## 13 Branch skeletons leave the first nontrivial proof to a Bend expert

Situation: Compare `first_pay_wins` (`{==}`) with `refunded_is_final` (list induction), `nothing_left_after_refund` (`Equal.cong`) and `charge_and_reversal_cancel` (a directed rewrite plus lemmas) in `examples/payments/bend/LAWS.bend`.

What happens: A case skeleton saves syntax, not the choice of induction variable, invariant or rewrite. A TS left fold over an accumulator generally needs a stronger statement about **any** starting accumulator; the hand-written `subtotal` is head plus recursive tail instead. Generated `Step` and join helpers make the proof goal less recognizable. Even stating the example's line-plus-rest property naturally uses `[line, ...rest]`, not in the explicit spread subset. AI can draft terms but can't establish the intended law by passing the kernel a different statement.

Fix: Ship checked recipes for reflexivity, finite switches, list induction and common fold/Int lemmas. Support a typed TS invariant or strengthened helper law and list-cons syntax. Show the failing goal, source branch and available hypotheses, and keep helper identities stable across unrelated edits. Let optional AI edit only owned proofs against fixed statements; require normal kernel checks. Measure success on a loop and a rewrite, not just the empty cart.

## 14 Property tests arrive too late for the developer who can't finish a proof

Situation: On day one the team has five laws, one false, one easy proof, one stuck induction and two refused bodies. It wants a useful result before learning Bend.

What happens: The plan mentions property tests as a translator check, not a runnable pre-proof workflow. Today's proof gate stops on one missing proof. A failed proof isn't evidence of a false law, and no `.proven.ts` exists yet for differential testing. Today's `packages/ts/test/fuzz.test.ts` has hand-built codec cases and a mock map builder, not an arbitrary application-data generator.

Fix: Add a TS-only law runner before translation/proof, plus per-target status: refused, counterexample, sampled only, proof open, proved, compared, deployed. Generate bounded recursive data from the type IR, accept project fixtures/generators, shrink and print replayable failures. Combine fixed regressions with varied seeds and targeted branches. Allow independent progress without ever exporting sampled-only code as proven.

## 15 Pointing at five exports still risks dragging in the whole project

Situation: `PaymentState` is re-exported from a barrel, `Order` lives elsewhere, and the shared file also exports an unrelated `Page<T>` and SDK client. `canRefund` calls a generic `hasGrant<T>` at one concrete type. Generic helpers and shared DTOs are common; open polymorphic business entry points less so.

What happens: `packages/ts/src/generator/read-types.ts` starts from one file's exported aliases/interfaces, skips alias re-exports and collects unrelated type problems. `build.ts` stops on any such problem. The new selection syntax doesn't say how that root changes, which helpers are included automatically, or how generic calls become concrete. A developer can end up maintaining parallel “proof types.”

Fix: Start from the selected signatures and laws in the actual tsconfig, follow resolved dependencies and report the shortest blocking path per target. Keep private helpers internal. Specialize pure generic helpers and records at finite concrete uses; reject open boundaries, unresolved types and unbounded specialization. Provide a no-write readiness scan listing all five outcomes before requiring Bend files.

## 16 `satisfies typeof original` isn't an exact-signature or call-compatibility check

Situation: `replay(events, state = pending)` permits one argument. A function taking fewer parameters can satisfy a type taking more. TS also allows `items.map(priceOf)` when `priceOf` declares one parameter; JS passes three.

What happens: `satisfies` checks one-way assignability, not exactness. Today's `bind` rejects any argument count different from its codec count. `readBindings` also reconstructs bare `Maybe` as null, `List` as mutable and `Nat` as numeric, losing distinctions like undefined, readonly and top-level Date. Overloads and type predicates add promises not established by checking a single body.

Fix: Generate the public wrapper and codecs from the original resolved signature, not just Bend headers. Check parameter and result equality as in `examples/payments/src/server.ts`, compile real callers and test omitted/extra arguments. Lower pure defaults and optional arguments with JS call semantics, or refuse them explicitly; reject unsupported overloads, assertions and predicates.

## 17 The differential test can execute the wrong module or start the application

Situation: `quote` is a pure export of a file that initializes a database client and reads live config on import. The law imports it via a TS paths alias. The app bundler and build-time TS runner may resolve that alias differently.

What happens: Reading ASTs doesn't execute modules; the proposed property and comparison runs do. A build can require credentials, start listeners, or compare a stale compiled barrel or the generated function with itself. Resolving a type declaration with the checker doesn't establish the runtime implementation. Mutable module constants and environment reads are not fixed inputs to a theorem.

Fix: Specify an isolated runner and supported module resolution. Verify runtime identities against the selected source graph, use type-only original references in production bindings, and stage the candidate separately. Require side-effect-free modules or extract a pure dependency closure. Inline only validated immutable constants; pass policy/config as data or refuse with an import trace.

## 18 A ledger codec isn't a translation of a ledger operation

Situation: `post` destructures `[account, delta]`, reads `balances[account] ?? 0`, checks `limits.get(account)`, and returns a copy with `[account]: next`. Dynamic keys, tuple destructuring and lookups are routine in ledger code.

What happens: The research proposes some Map methods; the plan's first builtin table doesn't include them, dynamic record access or computed updates. Today's Bend example explicitly threads `Map.get` into `Map.set`. Naively treating `record[k]` as a map lookup also changes missing keys such as `"constructor"` on a normal JS object. JS Map insertion order isn't the bridge's leaf traversal order.

Fix: Lower fixed tuple destructuring, `Map.get/has` to explicit option handling, and fresh-local `set` or immutable own-key updates to state passing. Require safe own-key semantics for records. Refuse order-sensitive iteration, observable mutation and arbitrary prototype lookup. Offer a smaller pure `nextBalance(old, delta, limit)` path, making clear it doesn't prove other accounts unchanged.

## 19 A counted loop is only structural if its actual trip count is bounded

Situation: `replay` uses a local state, guard returns and `for ... of` with `break`—all common. A batch variant uses `for (let i = 0; i < n; i++)`, reads `events[i]`, and shortens `n` after a cutoff. Queue loops and labeled exits are less common but real.

What happens: The first shape is lowerable as planned. Recursing on the original count in the second can process extra events. Updating the index, growing the iterated array, skipping an increment on `continue`, or confusing inner `break` with function `return` also changes the trace. Indexed access isn't explicitly covered; TS often types an out-of-bounds read as a value.

Fix: Rebind scalar locals, carry live state, use continuations for guard returns and target-aware `Step` exits for loops. Accept stable dense lists and canonical fixed bounds/induction variables; fuse safe indexed traversals or require bounds evidence. Refuse unstable iterators, unresolved labels, `for...in`, and general `while`/`do` until a measure is both positive on every live iteration and strictly decreases. Test nested exits and empty inputs.

## 20 Common callbacks need more than capture lifting

Situation: `canRefund` uses `grants.some(g => g.code === code)`; pricing uses `items.reduce((sum, i) => sum + i.price, 0)`. Widely used variants have a block body, a local named predicate, `find` with a missing result, or a fresh `out.push(x)` builder.

What happens: Pure expression callbacks with immutable captures fit the plan. A generic eager fold for `some` can evaluate a later overflowing operation after a match. `reduce` without a seed throws on `[]`. A “fresh” `{...ledger}` still shares `balances`, so `copy.balances[k] = v` mutates the caller. JS has no Rust borrow checker to establish ownership.

Fix: Lower pure blocks and statically resolved nonescaping callbacks with explicit captured inputs, preserve short-circuit order and callback arguments, and use `Maybe` for `find`. Require a seed or nonempty proof. Lower fresh unaliased builders and local assignments, tracking aliases through nested fields, captures and calls. Refuse escaping closures, writes to captures/shared storage and unknown callbacks; suggest an explicit loop or returned state.

## 21 A Date codec doesn't prove time, and an async wrapper doesn't prove persistence

Situation: Expiry checks often use `order.createdAt.getTime()` and `Date.now()`. `post` awaits a repository, throws on insufficient funds and saves. Async and exceptions are pervasive at service boundaries, less necessary inside a pure decision.

What happens: Date crosses today as bounded epoch milliseconds, but method calls aren't in the first table. The codec also accepts ISO strings that have no TS `getTime` method. A proven pure decision says nothing about clock choice, data freshness, a failed write or concurrent double posting.

Fix: Lower validated Date-to-millisecond reads/comparisons or pass timestamps directly; inject `now`. Refuse live clock reads, locale/time-zone parsing, Date mutation, arbitrary `this`, exceptions and async effects. Keep validation, I/O and transactions in TS and return a tagged decision from the pure core. Show the exact boundary in a working handler including bridge and runtime errors.

## 22 A translated loop can be unusable at production sizes

Situation: A batch builds a fresh output array with `push` per event or repeatedly indexes a large list. A counted loop accepts a `Nat` supplied by a request.

What happens: The research's append-one rewrite on a linked list can copy the whole prefix per event, turning linear work quadratic. Structural termination doesn't make a count near `2 ** 48` practical. Small generated tests and branch proofs don't establish latency or memory bounds.

Fix: Recognize builders as prepend plus one reverse, lower traversals to list tails, warn on repeated scans and constrain work at the boundary. Compare realistic batch sizes and stop/timeout behavior against TS before switching imports.

## 23 The proposed first slices postpone the first usable proof

Situation: The first slice translates a broad subset, the second adds TS laws, the third ships the binding, the fourth helps write proofs and the fifth tests the translator.

What happens: Slice 1 mostly helps someone already fluent in Bend. Slice 2 could help TS developers **if** laws run independently as tests. Slice 3 is the first possible production swap, before the planned proof assistance and differential gate. That asks the pilot team to take the greatest translation risk when support is weakest.

Fix: First ship one narrow end-to-end path: select the real `step`, scan dependencies, run a TS `first_pay_wins` law, generate a checked trivial proof, compare staged code, switch one public import and detect a stale edit. Demonstrate failure with a deliberately broken transition. Next add `replay` with induction guidance and exit tests, then bounded `quote`, grants and ledger operations. Every new lowering ships with refusal, semantic and comparison tests.

## Verdict

I'd pilot the pure state machine, not switch a real checkout on this plan. The single highest-value change is to make that first `step` slice prove, compare and route **one actual production export** end to end, with a build that fails if the law, source or deployed import falls out of sync.
