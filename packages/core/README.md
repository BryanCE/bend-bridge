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
| `HostFn`, `HostLaw`, `Stmt`, `Value` | The language-neutral host IR. Each language's frontend reads its functions and laws into it, and core owns what it means in Bend. |
| `lowerFunctions(fns, decls, defName)`, `lowerLaws(laws, sigs, decls, defName)` | Host IR → Bend defs and laws. A branch on a tag becomes a `match` in declared order, the code after it is carried into every arm, and every problem names where, why and the fix. |
| `emitTranslatedModule(defs, source, imports)` | The translated module. |
| `emitLawStatements(laws, source, module, imports)`, `emitFoundProofs(proofs, statements, module, imports)`, `emitProofsEntry(found, own)` | The laws about it, in three files: the statements, every law open; the found proofs, a `def L.<law>` for each; and the entry the gate checks, which imports the found proofs and the developer's own proofs file when there is one. |
| `findProofs({ laws, decls, lemmas, accepts, limit })`, `lemmasOf(source, alias)`, `emitAttempt(law, proof, module, imports)`, `checkText(files, bend, at, text)` | The proof search, given one `SearchInput`: candidate proofs in a fixed order (computation, a split on one parameter, then on two, induction, then all of these again rewriting with `lemmas`) until Bend accepts one. `lemmasOf` reads a Bend file's laws as lemmas. `emitAttempt` writes one candidate as a file, and `checkText` has Bend check it. |
| `printDef`, `printLaw`, `printExpr`, `BendDef`, `BendLaw`, `Expr`, `Tail` | Bend terms and their printer. A variable one path uses more than once is marked `+`. |
| `readBindings(module, laws, mjsSrc, types, typesBend, identity)` | A compiled Bend module (`module` and `laws` are `{ path, source }`; `typesBend` is the generated Bend types file, the only place its types resolve; `identity` is `Files.identity`, so an import matches its file however it is spelled) → the defs a host can call, typed in the IR, each with the laws proven about it, plus every skipped def with the reason. |
| `Files`, `Bend` | What a build needs from the outside world: read, write, remove and file identity; running bend. Every step takes them as parameters. |
| `nodeFiles(platform)`, `nodeBend({ bendBin, home, platform })` | The real disk and the real `bend` binary (found via `BEND_BIN`, PATH, then `~/.bend/bin/bend`; on Windows, the one in WSL). Build them once, at your composition root. |
| `startNodeBend({ bendBin, home, platform })` | The same `bend` binary, run without blocking: each run gives a promise. `findProofs`' checks use it. |
| `proveLaws(files, bend, file, { verdict })` | Checks a laws file (each law followed by its proof), optionally also with Bend's Lean-proven kernel. Names laws that have no proof. |
| `compileModule(files, bend, bendFile)` | Bend's own compiler, output unmodified, returned as text: write it once every step has succeeded. |
| `intBendFile(files, typesFile)`, `INT_BEND_PATH` | bend-bridge's signed `Int` for Bend (`bend/int.bend`, also exported as `@bend-bridge/core/int.bend`), with proven laws: where it goes beside the types and its text, or why a file of your own is already there. |
| `natBendFile(files, typesFile)`, `NAT_BEND_PATH` | bend-bridge's proven lemmas about Bend's `Nat` (`bend/nat.bend`), which found proofs import: where it goes beside the types and its text, or why a file of your own is already there. |
| `stringBendFile(files, typesFile)`, `listBendFile(files, typesFile)`, `mapBendFile(files, typesFile)` | bend-bridge's proven lemmas about strings (`bend/string.bend`) and lists (`bend/list.bend`), and its map lookup with lemmas (`bend/map.bend`), placed the same way. |
| `bendVersion(bend, cwd)`, `bendBaseNames(bend, cwd)` | What bend-bridge asks bend. |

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
