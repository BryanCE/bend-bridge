# bend-bridge

Tag a TypeScript function you already have with `@bend-ts`, write a law it must obey, and run
`bend-ts build`. The build fails until the function obeys the law, and bend-ts finds the proof for you.

```ts
/** Keeping the whole payment leaves nothing to refund. */
export const keeping_everything_refunds_nothing = law((paid: Nat) => eq(refundDue(paid, paid), 0));
```

- Start with the [`@bend-bridge/ts` README](packages/ts/README.md). It has a quick start, the TypeScript
  it reads, and what a passing build claims.
- [`examples/access`](examples/access) is ordinary business code with sixteen laws, all proven by bend-ts.
- [`examples/payments`](examples/payments) also calls functions written by hand in
  [Bend 2](https://github.com/bendlang/bend), the language bend-ts translates to.

| Package | What | |
|---|---|---|
| [`@bend-bridge/ts`](packages/ts) | TypeScript: the `bend-ts` CLI, its generator and the runtime | **start here** |
| [`@bend-bridge/core`](packages/core) | Language-neutral core: the IR a language is read into, its translation to Bend, the proof search, the prove and compile steps | for target authors |

More targets such as Go and Python build on `core`. See [CONTRIBUTING.md](CONTRIBUTING.md#adding-a-language-target).

[docs/DESIGN.md](docs/DESIGN.md) says how it is built and what you trust. The rules for a translation and the
plan are in [docs/PROVE-TS.md](docs/PROVE-TS.md).

> Not affiliated with the Bend project.

## Develop

```sh
bun install --os='*' --cpu='*'   # on Windows, run this from PowerShell, not WSL
bun run test                     # needs Bun 1.5+ and the bend binary (Linux/macOS, or WSL from Windows)
```

[CONTRIBUTING.md](CONTRIBUTING.md) · MIT License
