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
bun test --timeout=600000 <files>   # the tests of what you changed, after bun run build
bun run bench      # builds every example cold and unchanged: times, bend starts, proofs -> bench-figures.json
bun run bench:compare before.json after.json   # exits 1 when a law lost its proof or a build got slower
bun bench/fuzz.ts --functions 1000 --seed 7     # random functions: TypeScript against its translation
bun check          # types (Bun's checker: packages, tests, scripts), then lint (.oxlintrc.json, with types)
bun run compile    # bend-ts compiled ahead of time -> packages/ts-<platform>-<arch>/bend-ts (Linux and macOS; on Windows run it in WSL, which builds the Linux binary)
```

## Layout

| Path | What |
|---|---|
| `packages/core` | `@bend-bridge/core`: the language-neutral half. The IR a language is read into, its translation to Bend, the proof search, the prove and compile steps, and bend-bridge's own Bend libraries. No host-language code. |
| `packages/ts` | `@bend-bridge/ts`: the TypeScript target. Runtime (what apps import), generator (TS types -> IR, IR -> TS), the `bend-ts` CLI. |
| `examples/payments` | A real app using `@bend-bridge/ts`. The end-to-end tests build copies of it. |
| `examples/*` | Small apps with laws. `packages/ts/test/examples.test.ts` builds every folder here and expects every proof to check, except the laws it lists as open. |
| `bench/` | Measures and compares builds of every example (`run.ts`, `compare.ts`), and long fuzz runs (`fuzz.ts`). |
| `docs/DESIGN.md` | Layers, seams, the steps of a build, what is trusted. |
| `docs/PROVE-TS.md` | The rules a translation keeps, and what comes next. |
| `experiments/` | The prototypes this grew from. History only; not part of the workspace. |

## Adding a language target

A target is a package `packages/<lang>` that:
1. reads the host language's types into core's `TypeSet` (with a `Problem` and a fix for
   everything that can't cross),
2. calls core's `emitBend`, `searchProofs`, `proveLaws`, `compileModule` and `readBindings` with the `Files`
   and the bend its composition root built (`nodeFiles`, `nodeBend`),
3. emits host code for the codecs and bindings, plus a small runtime that checks values at
   the boundary.

Use `packages/ts` as the reference. Its tests show what a target must guarantee.

## Tests

- `speed.test.ts` limits how often a build starts Bend and how long it takes. Raise a limit only with a reason in the change.
- A test that only reads a build shares it. One that changes a built project takes `copyOf` it. `projectOf` makes a
  project of one source file and its laws. `buildBeside` lets the builds of a file run side by side.
- A test of the reader or the translator uses `read.ts` and starts no build.

## A new version of Bend

core ships a copy of Bend's checker, for the proof search. When Bend releases a version, make the copy again
from a checkout of its source: `bun scripts/vendor-bend.ts <checkout>`. Commit what it changes in
`packages/core/vendor/bend` and `packages/core/src/checker/version.ts`. `packages/core/test/checker/parity.test.ts`
compares the copy's answers with those of the installed Bend.

## Changes

Every user-visible change needs a changeset: `bun changeset`.
Keep sources LF (`.gitattributes` enforces it): Bend and the generator's readers expect LF.

## Releases

`.github/workflows/release.yml` builds the compiled `bend-ts` on each platform (bun compile can't
cross-compile) and publishes every package whose version isn't on npm yet. Run it by hand from the
Actions tab after `bun changeset version` is merged; it needs the `NPM_TOKEN` secret.
