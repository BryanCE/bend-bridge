# Example: permissions and orders

Plain business code a developer might already have, with laws beside it and no Bend written by hand.
It is a test bed for bend-ts: it shows which everyday forms bend-ts translates and which it refuses.

- `src/access.ts` selects its functions one by one, with `@bend-ts` tags.
- `src/orders.ts` is selected whole, under `"prove"` in `bend-ts.json`.
- `src/access.laws.ts` and `src/orders.laws.ts` say what must be true, in TypeScript.

## Run it

From the repository root:

```sh
bun install
bun run build
bun run --cwd examples/access build
```

The last command runs `bend-ts build`. It tests each law against the TypeScript, translates the selected
functions to Bend and proves the laws. It fails when a function breaks a law.

## What each function uses

| Function | File | Forms |
|---|---|---|
| `roleAllows` | access.ts | `switch` on a string-literal union, a tag test as a value (`action !== "delete"`) |
| `isLive` | access.ts | `switch` on a union's tag, field read, `<` on `Nat` |
| `decide` | access.ts | `if` on a tag, `const`, calls, field read, `&&` |
| `next` | orders.ts | `switch` and `if` on a tag, object literals, field reads |
| `isFinal` | orders.ts | two tag tests joined by `\|\|`, returned as a value |
| `tier` | orders.ts | `>` on `Nat`, string-literal results |
| `needsReview` | orders.ts | `if` on a tag (`!==`), field read, a tag test on a call's result |
| `replay` | orders.ts | `let`, `for...of` over an array, assignment in the loop |
| `withFee` | orders.ts | `+` on `Nat` |
| `refundDue` | orders.ts | `>=` guard, then `-` on `Nat` |
