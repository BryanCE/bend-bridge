# @bend-bridge/core

The language-neutral core of **bend-bridge**: call formally proven
[Bend 2](https://github.com/bendlang/bend) code from other languages without losing their types.

**Using TypeScript? Install [`@bend-bridge/ts`](https://www.npmjs.com/package/@bend-bridge/ts)
instead.** It depends on this package. You only need `@bend-bridge/core` directly to build a
target for another language, or tooling on top of bend-bridge.

> Not affiliated with the Bend project. Requires Bend 2.0.40+.

## What's in it

| Export | What it does |
|---|---|
| `TypeSet`, `Decl`, `K`, `Field`, `Problem` | The type description. A target reads host types into it; everything else works from it. |
| `emitBend(types, label)` | `TypeSet` → Bend source: data types plus Map builder defs. |
| `readBindings(module, laws, mjsSrc, types, typesBend)` | A compiled Bend module (`module` and `laws` are `{ path, source }`; `typesBend` is the generated Bend types file, the only place its types resolve) → the defs a host can call, typed in the IR, each with the laws proven about it, plus every skipped def with the reason. |
| `proveLaws(file, { verdict })` | Checks a laws file (each law followed by its proof), optionally also with Bend's Lean-proven kernel. Names laws that have no proof. |
| `compileModule(bendFile, mjsFile)` | Bend's own compiler, output unmodified. |
| `shipIntBend(typesFile)`, `INT_BEND_PATH` | bend-bridge's signed `Int` for Bend (`bend/int.bend`, also exported as `@bend-bridge/core/int.bend`), with proven laws. |
| `findBend`, `runBend`, `bendVersion`, `bendBaseNames` | Running the `bend` binary (found via `BEND_BIN`, PATH, then `~/.bend/bin/bend`). |

## The IR

```ts
type MapStyle = "record" | "map"
type K =
  | { k: "bool" } | { k: "string" } | { k: "date" }
  | { k: "num"; bend: "Nat" | "U32" | "F32" | "Int" }
  | { k: "array"; item: K; readonly?: true }
  | { k: "maybe"; inner: K; style: "null" | "undefined" | "nullish" }
  | { k: "map"; value: K; style: MapStyle; helper: string }
  | { k: "ref"; name: string };            // a Decl: record, union, enum or tuple
type Field = { ts: string; bend: string; type: K; optional?: true };
```

A target's job is to read the host's types into a `TypeSet`, reporting a `Problem` with a fix
for anything that can't cross, then turn `Binding`s back into host code plus a runtime that
checks every value at the boundary. See `@bend-bridge/ts` for the reference target.

## License

MIT
