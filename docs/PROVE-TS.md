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

2. **Translate them.** TypeScript 7's API reads each function's body: `getSourceFile`, then
   `forEachChild` with the `typescript/ast/is` guards, `getTypeAtLocation` and `getContextualType` for
   types, and `getResolvedSignature` / `getSymbolAtLocation` + `getAliasedSymbol` to resolve calls.
   A function inside the provable subset becomes generated Bend (never edited by hand). Anything outside
   it is refused with where, why and a fix, every problem at once, per function: other functions still
   translate. See "How the translation works" below.

3. **Laws in TypeScript, about the TS function.** A law is an ordinary exported TS function returning
   `boolean`, written in the same subset and calling the real imported function (hax's model):
   ```ts
   import { replay } from "./payments";
   export const refunded_is_final = (events: PaymentEvent[], n: Nat) =>
     deepEqual(replay(events, { status: "refunded", amountCents: n }), { status: "refunded", amountCents: n });
   ```
   tsc checks it against the real function's types, and bend-bridge translates it into a Bend law:
   `a === b` / `deepEqual(a, b)` becomes `{a == b : T}`, any other boolean `e` becomes `{e == True{} : Bool}`,
   and `implies(pre, post)` becomes `for x: A where pre`. This is the direct relationship: the law names
   your function, not a Bend copy. The generated law statements go in a file bend-bridge regenerates;
   the proofs go in a separate file the developer (or an AI, checked by Bend) owns and bend-bridge never
   touches, with a generated skeleton (one case per branch). Changing a TS law changes its statement, and
   the old proof stops checking.

4. **The running code is the proven code.** The build writes `pricing.proven.ts`. It exports
   `applyDiscount` with the original's exact signature, checked by tsc
   (`satisfies typeof original`), and runs the compiled Bend. The app switches its import to it;
   the original stays as the readable spec.

5. **Trusting the translator.** Bend has no model of JS, so a proved "the translation means the same"
   theorem (ariadne proves one for Lean) is out of reach for now. These checks are the trust story, and
   the README says so:
   - **Differential testing in every build.** For each translated function, random valid inputs from the
     codecs (already fuzzed) go through the original TS and the `.proven.ts`; outputs must be equal, or a
     `BendRuntimeError`. A fixed seed, and a disagreement stops the build like a failed proof.
   - **Laws as property tests.** Each TS law runs against the original TS function too. A law that fails in
     TS but proves in Bend means a translator bug.
   - **A negative fixture for every refusal** (as `unsupported.test.ts` does for types), and a shape test
     for each lowering pass: TS in, expected Bend out, and a Bend check that it compiles.

6. **Change stays safe.** Edit the TS function and rebuild: it's translated again and the proofs
   rerun. If a law no longer holds, the build stops and the last proven code stays in place.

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
  - `if`/`else`, `?:`, `&&`/`||`/`!`.
  - `switch` on a union tag or a literal union, and `x.kind === "a"` narrowing.
  - `return` anywhere.
  - Field reads, object and array literals, and `{...r, f: v}`.
  - `===`/`!==` on primitives and tags.
  - Calls to other translated functions, and to a fixed table of built-ins with Bend equivalents (`length`,
    and `map`/`filter`/`some`/`every`/`find`/`reduce` with expression-bodied arrows).
  - `for...of` over an array, and `for (let i = 0; i < n; i++)`, each with `break`/`continue`.
- Refused, each with a fix:
  - `while`, `do...while`, `for...in`.
  - `throw`/`try`, `async`, classes and `this`.
  - In-place change of a parameter or an aliased value.
  - Closures used as values.
  - Recursion that isn't structural on a matched parameter, and mutual recursion (Bend forbids it).
  - `F32` arithmetic.
- **Later:** `while` with a developer-written decreasing measure (`// @decreases expr`), compiled to recursion
  on fuel, with "the measure shrinks" as a generated law (hax's `while_loop`).

**Loops** (Aeneas): a loop becomes `f.loop0(shrinking, ...carried)`, where `carried` is every local the body
assigns, and the code after the loop is its base case. `break`/`continue`/`return` inside it return a
generated `Step` value (`Continue{state}`, `Break{state}`, `Return{value}`; hax's `ControlFlow`), so nested
loops work.

**Mutation** (hax, ariadne): locals are rebound. `xs.push(a)` and `r.f = v` are accepted only on a fresh local
nothing else refers to, where they become a rebuilt value. Everything else is refused.

**Early return outside loops** (hax): the rest of the block is copied into each branch, up to a size limit;
past it, a continuation def.

**Callbacks**: Base's `List.map`/`filter`/`foldl` only when the callback captures nothing (Bend's templates
must be closed). A callback that captures locals becomes a generated recursive def that takes them as
extra parameters.

**Numbers**: prove Bend's meaning, and refuse every TS form whose JS meaning differs.
- `Nat` `+` and `*` are fine: past 2^48−1 Bend stops, and that surfaces as `BendRuntimeError`.
- `Nat` `a - b` is accepted only where the translator sees `a >= b` (`Nat.sub` stops at 0, JS goes
  negative). The fix it suggests: use `Int`, or guard the subtraction.
- `/` and `%` are accepted only as `Math.floor(a / b)` with `b` known non-zero (Bend gives 0, JS gives
  `Infinity`).
- `U32` math is accepted only when the wrap is written out (`(a + b) >>> 0`).
- Kinds never mix implicitly.
- Expression types come back as plain `number`, so the kind comes from declared and contextual types.

**Strings**: a Bend `String` is read by code point, not by UTF-16 unit (checked in the compiled `.mjs`).
`===`, `+`, `startsWith`, `endsWith` and `includes` mean the same in both and are accepted. `[...s].length` is
Bend's length; plain `.length`, indexing, `slice` and `charCodeAt` count UTF-16 units, so they are refused with
that fix. The runtime refuses text with a lone surrogate, which Bend would misread.

## Order

1. Done: the R3 review fixes (docs/reviews/), since the translator sits on the type reader, the
   codecs and the build.
2. Done: research on how existing translators do this (docs/research/ts-to-bend-translation.md),
   folded in above. Still to check there: Creusot, Verus, Prusti, and translation validation work.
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
