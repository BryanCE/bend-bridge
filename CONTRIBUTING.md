# Contributing

## Setup

You need [Bun](https://bun.sh) 1.5+ and [Bend 2](https://github.com/bendlang/bend) (`bend` on
PATH, at `~/.bend/bin/bend`, or set `BEND_BIN`). On Windows, run everything inside WSL: Bend
doesn't run natively on Windows.

```sh
bun install
bun run build      # tsc -b (TypeScript 7) -> packages/*/dist
bun run test       # build, then every package's tests (about 25 s)
bun run typecheck  # bun check -b: Bun's type checker (tsc's errors, less memory, no emit)
bun run lint       # bun lint, Bun's built-in linter
```

## Layout

| Path | What |
|---|---|
| `packages/core` | `@bend-bridge/core`: the language-neutral half. The type description (IR), Bend code generation, reading compiled Bend modules, the prove/compile steps, `int.bend`. No host-language code. |
| `packages/ts` | `@bend-bridge/ts`: the TypeScript target. Runtime (what apps import), generator (TS types -> IR, IR -> TS), the `bend-ts` CLI. |
| `examples/payments` | A real app using `@bend-bridge/ts`. The end-to-end tests build copies of it. |
| `docs/DESIGN.md` | Design notes, type coverage, what was tested and why. |
| `experiments/` | The prototypes this grew from. History only; not part of the workspace. |

## Adding a language target

A target is a package `packages/<lang>` that:
1. reads the host language's types into core's `TypeSet` (with a `Problem` and a fix for
   everything that can't cross),
2. calls core's `emitBend`, `proveLaws`, `compileModule` and `readBindings`,
3. emits host code for the codecs and bindings, plus a small runtime that checks values at
   the boundary.

Use `packages/ts` as the reference. Its tests show what a target must guarantee.

## Changes

Every user-visible change needs a changeset: `bun changeset`.
Keep sources LF (`.gitattributes` enforces it): Bend and the generator's readers expect LF.
