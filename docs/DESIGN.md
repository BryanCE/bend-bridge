# bend-bridge: design notes

Status: **packaged, not published.** The monorepo holds `@bend-bridge/core` 0.1.0 and
`@bend-bridge/ts` 0.1.0 (npm org `bend-bridge` created, nothing published). `bun run pack` builds
both tarballs and checks them. A fresh app outside the repo (`experiments/06-consumer`),
installed from the tarballs with files copied verbatim from the README, builds, proves,
typechecks and runs. 49 tests (`bun run test`, about 21 s). Bend 2.0.40, TypeScript 7.1.2 (its
native compiler API, `typescript/async`), Bun 1.4.4, in WSL.

## Repository layout

| Path | What |
|---|---|
| `packages/core` | `@bend-bridge/core`: language-neutral. The type description (IR), Bend generation, reading compiled modules and laws, prove/compile steps, `int.bend`, running `bend`. |
| `packages/ts` | `@bend-bridge/ts`: the TypeScript target. `.` = runtime (no dependencies; what apps and generated code import), `./generator` = TS types → IR → TS, bin `bend-ts`. `typescript` is an optional peer, needed only to build. |
| `examples/payments` | The example app, a private workspace package. The end-to-end tests build fresh copies of it. |
| `experiments/` | How we got here (01–06). Not part of the workspace, nothing ships from it. |

Versioning: changesets, independent semver per package (RELEASING.md). Published with
`bun publish`, which rewrites `workspace:^` to the real version, as `bun pm pack` does. A future
Go or Rust target is `packages/<lang>` on top of core. Its host runtime ships through that
language's registry (Go modules, crates.io), and its generator CLI through npm.

## Goal

A TypeScript project keeps its normal types. Logic that must be right is written and proven in Bend
over those same types. A package handles the translation in both directions. Anything it can't
translate shows up as a TypeScript error that says what to do. Go and Rust come later.

## What the experiments showed

| Folder | What it tested | Result |
|---|---|---|
| `experiments/01-mjs` | Bend's own `-o x.mjs` output, called from TS | Works, but there are no types. Wrong input gives **silent wrong answers**: a typo'd tag runs the wrong branch, and `-5`, `2.5` or `"5"` flow into U32 math. Only Nat inputs are checked. |
| `experiments/02-bend-emit` | bend-emit's `.mjs` + `.d.mts` | tsc catches 9 of 12 bad calls written in code. At run time nothing changes: bad values from a JSON request body still give silent wrong answers. Types stay Bend-shaped (`$`, `BendList`, `BendMaybe`). |
| `experiments/03-laws-project` | A real LAWS.bend / PROOF.bend project (payment state machine, 4 laws) | `ALL PROOFS CHECK`, including `--verdict` (the kernel proven in Lean). bend-emit turns it into a typed module. |
| `experiments/04-ts-bridge` | Prototype bridge: the app's own types ↔ Bend | tsc catches **13 of 14** kinds of mismatch between the app's types and Bend's. At run time **every** bad input from 10 hostile JSON cases gets a clear 400 with an exact path, good inputs follow the proven laws, and the round trip is lossless. |
| `experiments/05-generator` | **The TS-first generator** (prototype of `packages/`) (`bend-ts build`): TS types → Bend types → prove → compile → typed bindings | Works end to end. 6 TS types become Bend types; 6 laws are proven, including `--verdict`. The app imports `payment.replay(events: PaymentEvent[], state: PaymentState): PaymentState` and typechecks with TS 7. All 12 bad inputs are rejected with exact paths. Changing the types, breaking a law, or using unsupported types each stops safely (below). |

Things Bend taught us along the way:
- In 2.0.40 constructor tags are plain names (`"Paid"`), even for types imported from another file.
- An unknown tag passed into compiled Bend **silently runs the last branch**, which is why the bridge checks every value first.
- Base already uses names like `Event`, `Fail` and `App`, and they collide with yours. Constructor names share one global namespace.
- Values are affine: a variable can be used at most once unless marked `+`.
- A rewrite's `_` marks the *right* side of the equation.

## Upstream state (checked 2026-12-20)

- Type declarations for `.mjs` output are accepted but parked as `later` (bendlang/bend#1144). A PR implementing them was closed (bendlang/bend#1527). The Bend team points people to bend-emit or hand-written declarations instead.
- Constructor tags used to depend on which file was the build's entry point (bendlang/bend#1105, #1488). In 2.0.40 we saw plain names for imported types. The bridge still checks tags at run time, in case this changes back.
- There is no native library target for C, Go or Rust (bendlang/bend#813, closed for team capacity). The JS module is the only supported way to call Bend from another language.
- The value encoding has already changed once: Nat was a `bigint` in 2.0.32 and is a `number` in 2.0.40. There is no ABI promise.
- bend-emit rewrites Bend's output for speed, and that rewritten output is not proven. Our package should offer Bend's unmodified output as an option.

## Architecture (built: `packages/`)

```
src/types.ts  ──(TS 7 native API)──►  bend/types.bend (+ int.bend)  ◄── you write functions + LAWS.bend over these
   (your types)                            │
                     bend LAWS.bend  (+ --verdict)    ── build STOPS if any law fails
                                           │
                     bend payment.bend -o payment.mjs  (Bend's own compiler, unmodified)
                                           │
              src/bend/types.gen.ts   codecs, checked by tsc against your types
              src/bend/payment.gen.ts the proven functions, typed with YOUR types, laws in the doc comment
                                           │
   app:  import { payment } from "./bend/payment.gen.ts"
         payment.replay(events: PaymentEvent[], state: PaymentState): PaymentState
```

### The workflow for a developer

1. Keep your types in `src/types.ts`. The one change: number fields say which Bend number they
   are, `amountCents: Nat` instead of `number`. `Nat`, `U32` and `F32` are *soft brands*: plain
   numbers and arithmetic results are accepted without casts, but tsc rejects a `Nat` where a
   `U32` is expected, and the generator reads the brand.
2. Write the functions that must be right in `bend/payment.bend`, over the generated types
   (`T.PaymentState`, `T.Paid{amt}`…), and state laws about them in `LAWS.bend`, each law with
   its proof right under it. (A separate PROOF.bend that imports the laws also checks, but the
   editor then flags every law as "has no proof", because it checks LAWS.bend on its own.)
3. Run `bend-ts build`. It reads your types, writes `bend/types.bend`, proves the laws, compiles,
   and writes `payment.gen.ts`.
4. Import `payment` and call it with your own types. Hovering a function shows its Bend
   signature and every proven law that mentions it.

### What stops the build (tested)

| What happened | What you see |
|---|---|
| You change your TS types and don't rebuild | `tsc` fails in `types.gen.ts`: *Property 'disputed' is missing…* |
| You rebuild after adding a state | Bend refuses: *this match doesn't cover types.Disputed* (the Bend code must handle the new state before anything ships) |
| A change to the Bend code breaks a law | The build stops at the proof step and shows the exact failing proof step. No new TS files are written. |
| Your types use something that can't cross | Every problem is listed at once, each with a fix, and nothing is written (20 kinds, exact messages asserted in `packages/ts/test/unsupported.test.ts`) |
| Misusing a tuple, Map or Record in TS | tsc errors (`examples/payments/src/neg-ledger.ts`, 6 cases checked with `@ts-expect-error`) |

### Two ways to use it, one runtime

1. **TS-first (built, the main path).** As above. No hand-written mapping: names, tags and
   fields line up by construction.
2. **Bend-first (escape hatch, built in `04-ts-bridge`).** The Bend types already exist (for
   example a published Bend package). You write a short mapping from your TS types onto them,
   and tsc checks it on both sides.

### Limits of "proving your TS function"

Bend proves Bend code. Laws can't be stated about a TypeScript function body directly. The
function that must be right is written in Bend, and the generated binding is what runs, so the
proven code is the code in production. Translating a pure subset of TS into Bend automatically is
possible later, but it's a much larger project.

## API contract (what goes in, what comes out)

```ts
const replay: (events: PaymentEvent[], state: PaymentState) => PaymentState
```

- **In:** your TS types. At run time the bridge accepts `unknown` and checks it, so a value
  that is cast but never validated (`JSON.parse(x) as Body`) is safe to pass.
- **Every value is checked before it reaches proven code:** the tag is known, required fields
  are present, numbers are whole and in range for the exact Bend type, arrays really are arrays,
  at every depth. Unknown extra properties are dropped.
- **Out:** always a fresh value of your TS type (arrays, `null`, your tag and field names). It
  never shares memory with what you passed in.
- **Bad input:** throws `BridgeError { path, problem, value }`, for example
  `replay(arg 0)[2].amountCents: expected a Nat (number), got nothing (field missing)`.
  Planned: a `.safe()` form that returns `{ ok: true, value } | { ok: false, error }`, for
  handlers that would rather not catch.
- **Bend runtime stop** (for example a Nat result past 2^48−1): throws `BendRuntimeError`
  (built), e.g. `net: Bend stopped: a Nat past the largest immediate 2^48-1`. Bend's runtime
  throws bare strings; the bridge wraps them. This is separate from bad input: the inputs were
  valid, the result was too big for Bend's numbers. It never wraps around silently.
- **Guarantee:** if a call returns, the Bend function ran on valid inputs, so every law proven
  about that function holds for this call. The bridge's own code is tested, not proven.

## Type coverage

This table describes the target package. The generator in `05-generator` already handles:
- `boolean`, `string`, and Nat/U32/F32/Int numbers (via soft brands);
- string-literal unions as enums;
- arrays → List, `null` and optional fields → Maybe, and `Date` → Nat;
- fixed-length tuples → a generated record `{v0, v1, …}`;
- `Record<string, V>` / `{ [k: string]: V }` and `Map<string, V>` → Bend `Map<V>`, each coming back as the same JS shape it went in as;
- discriminated unions (any tag field) and plain objects, with nested anonymous objects and enums named automatically.

For `any`, `unknown`, plain `number`, `bigint`, `Set`, `ReadonlyMap`, number-keyed maps and index
signatures, objects mixing fields with an index signature, tuples with optional or rest elements,
functions, `Promise`, classes, template literals, symbols, generic declarations, untagged and mixed
unions, and named nullable types, it reports a build error with a fix. Some of these are marked "translated" in the
table below but still produce that build error today, because they aren't built yet.

Each row is a TS type that appears in a value crossing the boundary. Status:
- **auto**: maps as-is.
- **translated**: the bridge converts both ways and checks at run time.
- **caveat**: works, with a limit you must accept.
- **no**: impossible. It becomes a TS compile error with the fix in the message.

| TypeScript | Bend | Status | What the bridge does / the error you get |
|---|---|---|---|
| `boolean` | `Bool` | auto | |
| `string` | `String` | auto | Bend stores strings as linked lists, so very large text is slow. Lone UTF-16 surrogates become U+FFFD. |
| `"a" \| "b"` string literal union, TS `enum` | data type, one constructor per value | translated | Value ↔ constructor name. Matched automatically when the generator makes the Bend type. |
| `number`, whole and ≥ 0 | `Nat` (≤ 2^48−1) or `U32` (≤ 2^32−1, wraps on overflow) | translated | Range and whole-number checks. The generator picks the kind from the Bend type, so you never choose it by hand. |
| `number`, may be negative (`Int` brand) | `Int` from bend-ts's `int.bend`: `IntPos{n}` = n, `IntNeg{n}` = −(n+1) | translated (built) | Range −(2^48−1)…2^48−1, symmetric so no step of `Int.add` needs a Nat past Bend's limit. `int.bend` is copied next to `types.bend`; import it `as I` and use `I.Int.add/sub/mul/neg/is_lt`. Its laws (`neg_neg`, `add_zero`, `sub_self`, `mul_zero`, `nat_sub_self`) are proven with `--verdict`. Arithmetic uses Base's `Nat.sub`/`Nat.is_lt`, which Bend compiles to single JS operations. |
| `number`, fractional | `F32` | caveat | Rounded to 32-bit on entry. **Nothing about F32 can be proven** (Bend treats it as axiomatic). For money and similar values, use whole units such as cents. |
| `NaN`, `Infinity`, `-0` | `F32` only | caveat | Rejected for Nat, U32 and Int fields. |
| `bigint` | `Nat` if ≤ 2^48−1 | caveat | Larger values: **no** for now. Possible later as a List of U32 digits. |
| `T \| null`, `T \| undefined`, `x?: T` | `Maybe<T>` | translated | Comes back out the way your type spells it (`null` or a missing field). |
| `T[]`, `readonly T[]` | `List<T>` | translated | Default. |
| `T[]` marked `bend.array` | `Array<T>` | caveat | Length must be a power of two, and Bend changes it in place, so the bridge copies it first. |
| `[A, B, …]` fixed length | generated record `Name{v0, v1, …}` | translated (built) | Named after the type alias, or Owner+Field when inline. Wrong length, a non-array or a bad item is rejected with its index. Optional/rest elements: **no**, use an array. |
| object type / interface | data type with one constructor | translated | Field names line up, or are renamed in the mapping. |
| discriminated union (`{ kind: "a", … } \| { kind: "b", … }`) | data type, one constructor per case | translated | Any tag field name, any tag values. |
| union with no tag, of objects | — | **no** | *"Union PaymentEvent has no tag field. Add a literal field such as `type: "pay"` to each member."* |
| `string \| number` and other primitive unions | generated two-way choice type | translated | Picked at run time with `typeof`. |
| recursive types (trees, ASTs) | recursive data type | translated | |
| generic `Foo<T>` | type with parameters | translated | One mapping per concrete use. A generic that is still open at the boundary is **no**: *"Foo<T> reaches Bend with T unresolved; export a concrete Foo<number> or similar."* |
| `Record<string, T>`, `{ [k: string]: T }`, `Map<string, T>` | Base `Map<T>` (string keys) | translated (built) | Built by Bend's own `Map.from_list` through a generated builder def in `types.bend` (one per value type), so Bend's Map invariants hold; read back by walking the leaves. A Record comes back as a plain object (`__proto__` is an ordinary key), a Map as a `Map`. Duplicate keys: last wins. Number keys, `ReadonlyMap`, `Set`, and fields mixed with an index signature are **no** for now, each with a fix. |
| `Date` | `Nat` (milliseconds since 1970) | translated | Dates before 1970 are **no** unless mapped to `Int`. |
| `Uint8Array` / `Buffer` | `List<U32>` of bytes | caveat | Correct but slow. |
| intersection `A & B` of objects | one flattened data type | translated | |
| branded types (`number & { __brand }`) | the underlying type | auto | Recommended for Nat vs U32 at the TS level. |
| template literal types (`` `ord_${string}` ``) | `String` | caveat | The pattern is checked at run time. Bend only knows it if a law states it. |
| conditional, mapped and indexed types | whatever TS resolves them to | translated if resolved | Unresolved at the boundary is **no**, with the same message as open generics. |
| class instances | data type of their fields | caveat | Only data crosses. Methods, private `#fields` and identity are lost. Coming back out needs a `from` factory, otherwise **no**: *"class Order can't be rebuilt from Bend data; add `from: (fields) => new Order(...)`."* |
| functions / callbacks | closures | caveat | Bend closures can be called at most once, and they run host code outside every proof. Discouraged; allowed only when marked `bend.unproven`. |
| `Promise<T>`, async | — | **no** | *"Bend is pure. Await in TS and pass the resolved T."* |
| `any` | — | **no** | *"`any` can't cross into Bend. Give the field a concrete type."* |
| `unknown` as a field type | — | **no** | *"Describe the shape or use a tagged union. The bridge checks untrusted input for you."* |
| `symbol`, `WeakMap`, DOM / Node objects | — | **no** | Named in the message. |
| inputs Bend requires a *proof* for (refinement types, `x where P(x)`) | proof value | **no** from TS directly | TS can't produce a proof. The fix is a Bend function `decide_x(x) -> Maybe<proof-carrying x>`, which the bridge calls first. |
| Bend indexed types (`Vec<n>`) | | caveat | The index disappears in TS. The bridge checks it at run time (for example the length). |

### How compile errors look

The prototype already produces errors shaped like this, from a conditional type that resolves to
an object whose key is the message:

```
Argument of type '{ pending: …; paid: …; refunded: … }' is not assignable to parameter of type
  '… & { "ERROR: these Bend constructors have no TS case": "Failed" }'
```

The target format, for every **no** row: `{ "❌ cannot cross into Bend": <what>; "how to fix": <fix> }`.
TS prints both strings verbatim in the error, so the developer sees the fix without opening docs.

## Gaps

Fixed by the generator:
- **Nat vs U32 invisible to tsc.** Soft brands make tsc catch it, and the generator picks the
  runtime check from the brand.
- **Hand-written mappings.** Generated now, and checked by tsc against your types.
- **TypeScript 7.** The generator uses TS 7's own native API (`typescript/async`). The sync API
  doesn't run under Bun (it reads a Node-internal file handle); the async one does, and reads the
  example's types in about 0.4 s.

Still open:
1. **An exported generic declaration** (`Box<T>`) blocks the build, even though a concrete
   `Box<Nat>` field already works. Skip generic declarations nobody uses.
2. **A named `Nat | null` type** is rejected. It could be inlined at each use instead.
3. **Version churn.** Pin the Bend version and refuse to load a module built by another one.
4. **Bindings come from reading `def` header lines.** A `def` whose header spans several lines,
   or that takes erased or template parameters, is skipped with a note. Bend has no
   machine-readable signature output yet.
5. **Bend files are written before the proofs run** (Bend needs them to check). Only the TS
   side waits for the proofs.
6. **Error text for big unions is long** in the Bend-first mapping path.
7. **A Map parameter on a function needs a builder for its value type.** The builder exists only
   if your TS types use a map of that value type somewhere; otherwise the def is skipped with a note.
8. **Write Bend helpers that run on big numbers with Base's Nat ops** (`Nat.add/sub/mul/is_lt`),
   which compile to one JS operation. Hand-written recursion on a Nat runs once per unit: the
   first `Int.nat_sub` took 2^48 steps for `MAX − MAX` and hung. Its proofs then go through small
   lemmas (`Nat.is_lt(a, a) == False`, `Nat.sub(a, a) == 0`) instead of plain induction.

## Next steps

1. Fill in the "translated" rows still missing: `string | number` unions, generics, `Set`, number-keyed maps.
2. `.safe()` results (`{ ok, value } | { ok, error }`).
3. Pin and check the Bend version. The build already records it in the generated header;
   refuse to load a module built by a different one.
4. CI (GitHub Actions on Linux: install Bend and Bun, `bun run test`, `bun run pack`), and
   publishing with `--provenance`.
5. Test the CLI and runtime under Node itself (so far only Bun runs them; WSL has no Node).
6. Later: Go and Rust targets on top of core.

Done since the prototype: Map/Record, tuples, Int with proven laws, `BendRuntimeError`, a test
suite (49 tests: codecs, every unsupported-type message, end to end, every build-stop case, the
CLI), naming laws without proofs, a first-run message, and the monorepo with packed tarballs
checked by installing them into a fresh app.
