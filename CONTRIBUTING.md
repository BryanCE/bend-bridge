# Contributing

## Setup

You need [Bun](https://bun.sh) 1.5+ and [Bend 2](https://github.com/bendlang/bend) (`bend` on
PATH, at `~/.bend/bin/bend`, or set `BEND_BIN`). Bend runs on Linux and macOS only: on Windows,
install it in WSL, and bend-bridge runs it through `wsl.exe`, so every command works from
PowerShell or WSL.

```sh
bun install --os='*' --cpu='*'   # on Windows, run this from PowerShell, not WSL: one node_modules serves both. If WSL installed last, delete every node_modules folder first
bun run build      # tsc -b (TypeScript 7) -> packages/*/dist
bun run test       # build, then every package's tests (about half an hour)
bun check          # types (Bun's checker: packages, tests, scripts), then lint (.oxlintrc.json, with types)
bun run compile    # bend-ts compiled ahead of time -> packages/ts-<platform>-<arch>/bend-ts (Linux and macOS; on Windows run it in WSL, which builds the Linux binary)
```

## Layout

| Path | What |
|---|---|
| `packages/core` | `@bend-bridge/core`: the language-neutral half. The type description (IR), Bend code generation, reading compiled Bend modules, the prove/compile steps, `int.bend`. No host-language code. |
| `packages/ts` | `@bend-bridge/ts`: the TypeScript target. Runtime (what apps import), generator (TS types -> IR, IR -> TS), the `bend-ts` CLI. |
| `examples/payments` | A real app using `@bend-bridge/ts`. The end-to-end tests build copies of it. |
| `examples/*` | Small apps with laws. `packages/ts/test/examples.test.ts` builds every folder here and expects every proof to check, except the laws it lists as open. |
| `docs/DESIGN.md` | Design notes, type coverage, what was tested and why. |
| `experiments/` | The prototypes this grew from. History only; not part of the workspace. |

## Adding a language target

A target is a package `packages/<lang>` that:
1. reads the host language's types into core's `TypeSet` (with a `Problem` and a fix for
   everything that can't cross),
2. calls core's `emitBend`, `proveLaws`, `compileModule` and `readBindings` with the `Files` and
   `Bend` its composition root built (`nodeFiles`, `nodeBend`),
3. emits host code for the codecs and bindings, plus a small runtime that checks values at
   the boundary.

Use `packages/ts` as the reference. Its tests show what a target must guarantee.

## Changes

Every user-visible change needs a changeset: `bun changeset`.
Keep sources LF (`.gitattributes` enforces it): Bend and the generator's readers expect LF.

## Releases

`.github/workflows/release.yml` builds the compiled `bend-ts` on each platform (bun compile can't
cross-compile) and publishes every package whose version isn't on npm yet. Run it by hand from the
Actions tab after `bun changeset version` is merged; it needs the `NPM_TOKEN` secret.
