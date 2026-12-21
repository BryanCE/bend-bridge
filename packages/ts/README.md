# @bend-bridge/ts

Call **formally proven [Bend 2](https://github.com/bendlang/bend) code** from TypeScript, using
**your own TypeScript types**.

You keep your types in TypeScript. bend-ts generates the matching Bend types; you write the
functions that must be right in Bend and prove laws about them. One command proves the laws,
compiles the Bend code, and gives you typed TypeScript functions that run exactly that proven
code, with every value checked at the boundary.

```ts
import { payment } from "./bend/payment.gen.js";

const state = payment.replay(events, { status: "pending" });
//    ^ PaymentState: your type. replay is proven: once refunded, no event changes it.
```

> Not affiliated with the Bend project. Requires Bend 2.0.40+ and TypeScript 7.1+.

## Install

```sh
npm install @bend-bridge/ts
npm install -D typescript@^7.1
```

On Linux and macOS, `npx bend-ts` runs a native build of the CLI (compiled ahead of time with Bun),
installed for your platform as an optional dependency. Elsewhere it runs the same CLI on Node,
which must be ^20.16 or >=22.3 (TypeScript 7's native client uses `process.getBuiltinModule`).
Either way it reads your types with your project's own TypeScript.

You also need the `bend` binary ([install Bend 2](https://github.com/bendlang/bend)): on PATH,
at `~/.bend/bin/bend`, or set `BEND_BIN`. Bend runs on Linux and macOS; on Windows, install it in WSL and bend-ts runs it through `wsl.exe` (there `BEND_BIN` is its Linux path).
Only the build needs Bend; your app at run time needs nothing but this package.

## Quick start

**1. Your types** (`src/types.ts`). Write them as usual. The one change: say which Bend number
each number is.

```ts
import type { Int, Nat } from "@bend-bridge/ts";

export type PaymentState =
  | { status: "pending" }
  | { status: "paid"; amountCents: Nat }
  | { status: "refunded"; amountCents: Nat };

export type PaymentEvent = { type: "pay"; amountCents: Nat } | { type: "refund" };
```

`Nat`, `Int`, `U32` and `F32` are plain numbers to your code: no casts, arithmetic works. They
only tell the generator, and tsc, which Bend number they are.

**2. Config** (`bend-ts.json`):

```json
{
  "types": "src/types.ts",
  "bendTypes": "bend/types.bend",
  "codecs": "src/bend/types.gen.ts",
  "laws": "bend/LAWS.bend",
  "modules": [{ "bend": "bend/payment.bend", "out": "src/bend/payment" }]
}
```

**3. Generate the Bend types:** `npx bend-ts build`. The first run writes `bend/types.bend`
(your types in Bend: `T.Pending{}`, `T.Paid{amountCents}`…) and stops with:

```
bend-ts: your Bend types are ready in bend/types.bend; now write bend/LAWS.bend and bend/payment.bend
```

**4. The function that must be right** (`bend/payment.bend`):

```python
import Base
import ./types.bend as T

def step(state: T.PaymentState, event: T.PaymentEvent) -> T.PaymentState:
  match state:
    case T.Pending{}:
      match event:
        case T.Pay{amt}: T.Paid{amt}
        case T.Refund{}: T.Pending{}
    case T.Paid{+amt}:
      match event:
        case T.Pay{x}: T.Paid{amt}
        case T.Refund{}: T.Refunded{amt}
    case T.Refunded{amt}: T.Refunded{amt}

def replay(events: List<&2, T.PaymentEvent>, state: T.PaymentState) -> T.PaymentState:
  match events:
    case Nil{}: state
    case e <> rest: replay(rest, step(state, e))
```

**5. Laws, each with its proof right under it** (`bend/LAWS.bend`):

```python
import Base
import ./types.bend as T
import ./payment.bend as P

# Once refunded, no later event changes the payment.
law refunded_is_final:
  for +events: List<&2, T.PaymentEvent>
  for +n: Nat
  {P.replay(events, T.Refunded{n}) == T.Refunded{n} : T.PaymentState}

def refunded_is_final(events, n):
  match events:
    case Nil{}: {==}
    case e <> rest: refunded_is_final(rest, n)
```

**6. Build:** `npx bend-ts build`

```
[1] reading TS types from src/types.ts
[2] proving bend/LAWS.bend with Bend 2.0.40
    ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)
[3] compiling bend/payment.bend with Bend's own compiler
[4] generating typed bindings
    -> src/bend/payment.gen.ts: step, replay (1 law)
```

**7. Use it.** `payment.replay` takes and returns your types. Hovering it shows the Bend
signature and every law proven about it.

A complete app (state machine, order totals with nested objects, dates and optional fields, a
ledger with signed numbers, maps and tuples, 8 proven laws) is in
[`examples/payments`](../../examples/payments).

## What goes in, what comes out

- **In:** your TS types. At run time each argument is treated as untrusted and checked
  completely before Bend sees it, so `JSON.parse(body) as Order` is safe to pass.
- **Out:** a fresh value of your TS type. It never shares memory with what you passed in.
- **Bad input:** throws `BridgeError` with the exact path, for example
  `replay(arg 0)[2].amountCents: required field is missing`.
- **A result too big for Bend's numbers** (past 2^48−1): throws `BendRuntimeError`. Bend stops; for Nat and Int it never returns a wrapped or wrong value. `U32` is Bend's 32-bit unsigned number and wraps on overflow, like C's `uint32_t`: use `Nat` when wrapping would be wrong.
- **Guarantee:** if a call returns, the proven Bend function ran on valid inputs, so every
  law proven about it holds for that Bend function on this call. What is proven is the Bend
  code: a TS function you ported to Bend by hand is as faithful as the port, so test it
  against the original.

## The build stops when

| What happened | What you see |
|---|---|
| A law isn't proven, or a change broke a proof | The failing proof step. No TS file is written. |
| A law has no proof at all | `this law has no proof: <name>` |
| You added a case to a TS type | Bend refuses until your Bend code handles it (`this match doesn't cover …`) |
| You changed TS types but didn't rebuild | `tsc` fails in `types.gen.ts` |
| A type can't cross into Bend | Every such type listed at once, each with a fix. Nothing is written. |

## Types

| TypeScript | Bend | Notes |
|---|---|---|
| `boolean`, `string` | `Bool`, `String` | |
| `Nat` / `U32` / `F32` / `Int` | `Nat` / `U32` / `F32` / `Int` | Plain `number` is an error that asks which. `Int` is a signed whole number from −(2^48−1) to 2^48−1, with arithmetic and proven laws (`import ./int.bend as I`). `U32` wraps on overflow. Nothing can be proven about `F32`. |
| `"a" \| "b"` | one constructor per value | |
| objects, interfaces | a record type | Nested anonymous objects get named types. |
| discriminated unions | one constructor per case | Any tag field: `type`, `kind`, `status`… |
| `T[]` | `List<T>` | |
| `T \| null`, `x?: T`, `x?: T \| null` | `Maybe<T>` | Comes back as `null` or a missing field, as your type says (`x?: T \| null` comes back as `null`). A required `T \| null` field that is missing is an error, and so is `null` in an `x?: T` field. |
| `[A, B]` (fixed length) | a generated record | |
| `Record<string, T>`, `Map<string, T>` | Bend `Map<T>` | Comes back as the same JS shape. A `Record` takes plain objects only (not a `Set`, `Date` or class instance). |
| `Date` | `Nat` (ms since 1970) | Also takes an ISO date string (`2026-12-20`). Dates before 1970 are rejected. |
| `any`, `unknown`, plain `number`, `bigint`, `Set`, number-keyed maps, optional/rest tuple elements, functions, `Promise`, classes, template literal types, symbols, open generics, untagged unions | | Build error, with a fix for each. |

An exported alias of a map, array, nullable or number type (`type Balances = Record<string, Int>`)
is used inline wherever it appears; only objects, unions, string literal unions and tuples become
Bend types. A type may refer to itself (`children: TreeNode[]`).

## API

```ts
import { BridgeError, BendRuntimeError, type Nat, type Int, type U32, type F32 } from "@bend-bridge/ts";
import { build, BuildError, readTypes } from "@bend-bridge/ts/generator"; // run a build from code
```

Generated files import the runtime by package name and each other with `.js` extensions
(standard for `"module": "nodenext"`). Set `"importExtension": ".ts"` in `bend-ts.json` if you
run TypeScript directly with `allowImportingTsExtensions`.

The compiled Bend module (`src/bend/payment.mjs`) is JavaScript, so `tsc` with an `outDir` does
not copy it. Copy each generated `.mjs` next to its compiled binding after `tsc`, for example
`cp src/bend/*.mjs dist/bend/`, or run your app from `src` with Bun or `tsx`.

## Limits

- Bend proves **Bend** code. The function you want proven is written in Bend; the generated
  binding is what runs, so the proven code is the code in production.
- A def is exposed to TS only if every parameter and its return type have a TS type, and no
  parameter is erased (`-x`) or a template (`~x`). The build lists every def it skipped, and why.
- Bend's compiled JS runs well for business logic. Very large strings and lists are slower than
  plain JS.

## License

MIT
