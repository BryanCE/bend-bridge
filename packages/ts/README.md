# @bend-bridge/ts

Call **formally proven [Bend 2](https://github.com/bendlang/bend) code** from TypeScript, using
**your own TypeScript types**.

You keep your types and your functions in TypeScript. Mark a function `/** @bend-ts */` and write
laws about it in TypeScript: bend-ts translates it to Bend, proves the laws about the translation,
and compares the translation with your function. The build fails until the laws hold, and your app
keeps calling your function (see [Prove an existing TS function](#prove-an-existing-ts-function)). You can also write
functions in Bend by hand over the generated Bend types. Every value is checked at the boundary.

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
Either way it reads your types with your project's own TypeScript: the nearest one installed in the
config's folder or a folder above it.

You also need the `bend` binary ([install Bend 2](https://github.com/bendlang/bend)): on PATH,
at `~/.bend/bin/bend`, or set `BEND_BIN`. Bend runs on Linux and macOS; on Windows, install it in WSL and bend-ts runs it through `wsl.exe` (there `BEND_BIN` is its Linux path).
The build runs your functions with `bun` when it is on PATH, else with Node, which must be 22.18 or
newer and needs `"importExtension": ".ts"` in `bend-ts.json`.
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

**2. Config** (`bend-ts.json`), because this example writes its functions and laws in Bend. Each
field is described in [Configure it](#configure-it).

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
[1] reading TS from src/types.ts: your types, @bend-ts functions and laws
[4] proving bend/LAWS.bend with Bend 2.0.40
    ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)
[5] compiling bend/payment.bend with Bend's own compiler
    -> src/bend/payment.gen.ts: step, replay (1 law)
```

**7. Use it.** `payment.replay` takes and returns your types. Hovering it shows the Bend
signature and every law proven about it.

A complete app (state machine, order totals with nested objects, dates and optional fields, a
ledger with signed numbers, maps and tuples, 8 proven laws) is in
[`examples/payments`](../../examples/payments).

## Prove an existing TS function

Your function stays in TypeScript, and your app keeps calling it. You do three things.

**1. Tag the function.**

```ts
// src/payments.ts
/** @bend-ts */
export function step(state: PaymentState, event: PaymentEvent): PaymentState {
  switch (state.status) { /* your code, as it is */ }
}
```

**2. Write a law** in `src/payments.laws.ts`, beside it.

```ts
import { eq, law, type Nat } from "@bend-bridge/ts";
import { step } from "./payments.ts";

/** A second pay never overwrites the first amount. */
export const first_pay_wins = law((a: Nat, b: Nat) =>
  eq(step(step({ status: "pending" }, { type: "pay", amountCents: a }), { type: "pay", amountCents: b }),
     { status: "paid", amountCents: a }));
```

**3. Build** with `npx bend-ts build`. The build fails until `step` obeys the law. bend-ts finds the
proof, so you write no Bend, and it needs no config file.

The build does this:

1. Runs each law as a property test against your TS. A counterexample stops the build, shrunk, with `BEND_TS_SEED` to replay it.
2. Translates `step` to Bend in `bend-ts/proven-ts.bend`, and states each law about the translation in `bend-ts/laws-ts.bend`.
3. Finds a proof of each law. It tries computation, case splits, induction, the lemmas in `bend-ts/nat.bend`, and your other proved laws. The proofs it finds go in `bend-ts/proofs-ts.bend`.
4. Has Bend check every proof through `bend-ts/check-ts.bend`, also with `--verdict`.
5. Compares your TS with bend-ts's reading of it and with the compiled translation, on generated inputs. A disagreement, or a Bend stop where your TS returned a value, puts the TS side back and stops.

In [`examples/payments`](../../examples/payments), bend-ts proves both laws about `step` by
computation, and `step` agrees with its translation on 200 of 200 inputs, 12 of 12 case pairs.

What is claimed: the Bend translation is proven to obey the laws, and it agreed with your TS on
every input it was compared on. It is not a proof about JavaScript itself.

`bend-ts check` exits 1 once a source, law, proof or output changes after the build
(`bend-ts.lock.json`), so put it in your app's build or CI. Sources include every app file that
declares or re-exports a type your functions and laws depend on, such as the one holding
`type Cents = Nat`.

### Configure it

You don't need a `bend-ts.json`. Without one, `npx bend-ts build` uses the `tsconfig.json` in the
folder you run it from, and:

- proves every function tagged `@bend-ts` in that project
- reads the types those functions and their laws mention, from whichever files declare them (export those types, so the generated code can name them)
- writes everything it generates to `bend-ts/`, except `bend-ts.lock.json` and `bend-ts.report.json`, which go beside your `tsconfig.json`

Add a `bend-ts.json` to change one of these. Every field is optional, and paths are relative to the
file's folder.

| Field | Default | Set it when |
|---|---|---|
| `prove` | `[]` | You want every exported function of a file or folder proven, with no tags. |
| `types` | none | Your own Bend modules use types that no proven function or law mentions. It names one TS file, and bend-ts reads every type that file exports. |
| `modules` | `[]` | You write functions in Bend by hand. Each `{ "bend": path, "out": path }` is a Bend module to compile and bind, and `out` has no extension. |
| `laws` | none | You write laws in Bend by hand, each followed by its proof. |
| `proofs` | `bend/proofs.bend` | You keep your own proofs of TS laws in another file. The file may be missing. |
| `bendTypes` | `bend-ts/types.bend` | You want the generated Bend files in another folder. The other generated Bend files go beside this one. |
| `codecs` | `bend-ts/types.gen.ts` | You want the generated TS files in another folder. The compiled translation goes beside this one. |
| `importExtension` | `".js"` | You run TypeScript directly and need `".ts"` in the generated imports. |
| `verdict` | `true` | You want to skip the second check of the proofs, by Bend's Lean-proven kernel. |

The first build that creates `bend-ts/` puts a `.gitignore` in it, so git ignores the generated
files. To commit them, delete that `.gitignore`; bend-ts won't write it again.

### Choose what to prove

Tag one exported function with `@bend-ts`, or list a file or a folder in `bend-ts.json` to select
every function it exports:

```json
"prove": ["src/payments.ts", "src/billing/**"]
```

- Each selected function needs a law that calls it.
- Laws live only in `<file>.laws.ts` beside `<file>.ts`.
- A law that calls a function you didn't select fails the build.
- A tag inside a listed file fails the build.

### When bend-ts can't find a proof

The search stops at two parameters. A law that needs a split on three, such as
`eq(step(step(step(s, e1), e2), e2), step(step(s, e1), e2))`, stops the build. It prints the law as
a Bend statement, Bend's last output and a stub:

```
bend-ts couldn't find a proof for: repeat_changes_nothing
  ...
  prove it by hand: add it to bend/proofs.bend
    def L.repeat_changes_nothing(s, e1, e2):
      {==}
```

Put the stub in `bend/proofs.bend` and replace `{==}` with your proof, usually a `match` on each
value that matters. When the file doesn't exist yet, the build also prints the import lines to start
it with. bend-ts never writes this file.

### What it reads and what it refuses

Inside a selected function, bend-ts reads:

- `switch` and `if` on a tag, which is a union's tag field or a string-literal union
- `if` on a boolean condition
- `return`, and `const` and `let` locals
- `for (const x of xs)` over an array; other loops are refused
- field reads, and object, array and other literals
- calls between selected functions
- `<`, `<=`, `>`, `>=`, `===` and `!==` on `Nat`
- `!`, `&&` and `||` on booleans

A tag test works only as an `if` condition. For `return state.status === "paid"`, write an `if` that
returns `true` or `false`.

Arithmetic on `Nat` works too: `+`, `-`, `*`, `%`, `Math.floor(a / b)`, and `+=` and `++` on a `let`
local. JavaScript and Bend agree on it only for whole numbers from 0 to 2^53 - 1, so bend-ts checks
the range of every result:

- a subtraction that can go below zero needs a guard, and so does a division or `%` by a value that can be zero
- a result that can pass 2^53 - 1 needs a bound on an operand first, such as `if (x <= 1000000)`

For example, `return balance - amount;` is refused:

```
  - src/payments.ts:12
      balance - amount can go below zero, where JavaScript gives a negative number and Bend stops at 0
      fix: guard it: if (balance >= amount) { ... }
```

This form passes:

```ts
if (balance >= amount) {
  return balance - amount;
}
return 0;
```

Every other form it can't translate is refused the same way, with where, why and the fix.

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
| A TS law fails on your own function | The shrunk counterexample and its seed. Nothing is written. |
| A selected function has no law, a selection rule is broken, or a construct can't be translated | Each one, with where and the fix. Nothing is written. |
| A TS law is false in a case the generated inputs missed, and Bend shows it | `this law is false: <name> (<file>:<line>)`, the case, and what each side is there. No TS file is written. |
| bend-ts can't find a proof of a TS law | The law, Bend's last output, and the stub to prove by hand. No TS file is written. |
| bend-ts's reading or its translation disagrees with your TS | The input, both results, and which of the two is wrong. The TS side is put back as it was. |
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
import { eq, law, type Claim, type Law } from "@bend-bridge/ts"; // laws in TypeScript
import { build, BuildError, buildProject, checkProject } from "@bend-bridge/ts/generator"; // run a build or a check from code
```

Generated files import the runtime by package name and each other with `.js` extensions
(standard for `"module": "nodenext"`). Set `"importExtension": ".ts"` in `bend-ts.json` if you
run TypeScript directly with `allowImportingTsExtensions`.

The compiled Bend module (`src/bend/payment.mjs`) is JavaScript, so `tsc` with an `outDir` does
not copy it. Copy each generated `.mjs` next to its compiled binding after `tsc`, for example
`cp src/bend/*.mjs dist/bend/`, or run your app from `src` with Bun or `tsx`.

## Limits

- Bend proves **Bend** code. A selected function is translated to Bend, which is what is proven.
  Your app runs your TS; the comparison ties the two on generated inputs, not on all of them.
  A function written in Bend by hand runs as written.
- A def is exposed to TS only if every parameter and its return type have a TS type, and no
  parameter is erased (`-x`) or a template (`~x`). The build lists every def it skipped, and why.
- Bend's compiled JS runs well for business logic. Very large strings and lists are slower than
  plain JS.

## License

MIT
