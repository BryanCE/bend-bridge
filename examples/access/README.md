# Example: permissions and orders

Plain business code a developer might already have, with laws beside it and no Bend written by hand.
bend-ts finds the proof of every law here.

- `src/access.ts` selects its functions one by one, with `@bend-ts` tags.
- `src/orders.ts` is selected whole, under `"prove"` in `bend-ts.json`.
- `src/access.laws.ts` and `src/orders.laws.ts` say what must be true, in TypeScript.

## Run it

From the repository root:

```sh
bun install --os='*' --cpu='*'   # on Windows, run this from PowerShell, not WSL
bun run build
bun run --cwd examples/access build
```

The last command runs `bend-ts build`. It tests each law against the TypeScript, translates the selected
functions to Bend, proves the laws and compares each translation with the original. It fails when a
function breaks a law.

## What each function uses

| Function | File | Forms |
|---|---|---|
| `roleAllows` | access.ts | `switch` on a string-literal union, tag tests as values (`action !== "delete"`, `action === "read"`) |
| `isLive` | access.ts | `switch` on a union's tag, field read, `<` on `Nat` |
| `decide` | access.ts | `if` on a tag, `const`, calls, field read, `&&`, string-literal results |
| `next` | orders.ts | `switch` on a tag with two cases sharing a body, `if` on a tag, object literals, field reads |
| `isFinal` | orders.ts | two tag tests joined by `\|\|`, returned as a value |
| `tier` | orders.ts | `>` on `Nat`, string-literal results |
| `needsReview` | orders.ts | `if` on a tag (`!==`), field read, a call, a tag test on its result (`=== "large"`) |
| `replay` | orders.ts | `let`, `for...of` over an array, assignment in the loop |
| `withFee` | orders.ts | `+` on `Nat` |
| `refundDue` | orders.ts | `>=` guard, then `-` on `Nat` |
| `adjustment` | orders.ts | `-` on `Int` |
| `shipNow` | orders.ts | `Math.min` |
| `hasCancel` | orders.ts | `some` with a tag test |
| `openOrders` | orders.ts | `filter`, `!`, a call in the callback |
| `firstShippedTotal` | orders.ts | `for...of` with `break`, a field read after a tag test |
| `withinTries` | orders.ts | a counted loop with `break` |
| `displayName` | orders.ts | an optional field, `??` |

`final_order_ignores_events` in `src/orders.laws.ts` is a law with a condition, written with `implies`.
