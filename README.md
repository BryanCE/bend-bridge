# bend-bridge

Call **formally proven [Bend 2](https://github.com/bendlang/bend) code** from the languages you
already use, **without losing your types**.

Write the functions that must be right (payments, ledgers, permissions, state machines) in Bend
and prove laws about them. bend-bridge reads your app's own types, generates the matching Bend
types, proves the laws, compiles the Bend code, and hands you typed functions that run exactly
that proven code, with every value checked at the boundary.

| Package | What | |
|---|---|---|
| [`@bend-bridge/ts`](packages/ts) | TypeScript: runtime, generator and the `bend-ts` CLI | **start here** |
| [`@bend-bridge/core`](packages/core) | Language-neutral core: the type description, Bend generation, prove/compile steps, `int.bend` | for target authors |

More targets (Go, Rust…) build on `core`. See [CONTRIBUTING.md](CONTRIBUTING.md#adding-a-language-target).

```ts
import { payment } from "./bend/payment.gen.js";

payment.replay(events, { status: "pending" });
// (events: PaymentEvent[], state: PaymentState) => PaymentState
// Proven: once refunded, no later event changes the payment.
```

See the [`@bend-bridge/ts` README](packages/ts/README.md) for a quick start, and
[`examples/payments`](examples/payments) for a complete app. Design notes and the full type
coverage table are in [docs/DESIGN.md](docs/DESIGN.md).

> Not affiliated with the Bend project.

## Develop

```sh
bun install && bun run test    # needs Bun 1.4+ and the bend binary (Linux/macOS/WSL)
```

[CONTRIBUTING.md](CONTRIBUTING.md) · [RELEASING.md](RELEASING.md) · MIT License
