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
| `emitLawStatements(laws, source, module, imports)`, `emitFoundProofs(proofs, statements, module, imports)`, `emitProofsEntry(found, own)` | The laws about it, in three files: the statements, helper laws included; the found proofs, a `def L.<law>` for each; and the entry the gate checks, which imports the found proofs and the developer's own proofs file when there is one. `readFoundProofs(file)` reads the second back, by law. |
| `searchProofs(search: ProofSearch)` | The proof step a build runs, on the files it wrote. It reads the last build's proofs from `found`, leaves out the laws the developer proves in `proofs`, and searches for the rest. A law `checker` calls false is false only when `installed` confirms it. `helperLaws(found)` gives the laws the search stated itself. |
| `findProofs(input: SearchInput)` | The search alone, which reads and writes no file. It checks the `earlier` proofs, then tries candidate proofs in a fixed order until `checker` accepts one, `limit` tries for a law in one turn. It gives the proofs found, how many of them are `earlier` ones, the laws that are false with the case, and the laws still open with Bend's last output. |
| `ProofChecker` | What the search asks of Bend: `check` a proof, the `goals` left at each `?TODO` in one, the `typeOf` a name, and `close`. Its answers are hints. `proveLaws` decides. |
| `openLoadedChecker(input)`, `openBendChecker(input)` | The two checkers, on one `CheckerInput`: `{ files, bend, folder, module, imports, limit }`. The first is Bend's own checker, which this package ships as version `VENDORED_BEND_VERSION`, loaded once in a worker thread. Where it has no answer it asks the installed Bend. The second starts the installed Bend for each question. Use the first only when that version is the one installed. |
| `lemmasOf(source, alias)`, `emitAttempt(law, proof, module, imports, proven)` | A Bend file's lemmas, as facts the search may rewrite with, and one candidate proof as a Bend file. |
| `printDef`, `printLaw`, `printExpr`, `BendDef`, `BendLaw`, `Expr`, `Tail` | Bend terms and their printer. A variable one path uses more than once is marked `+`. |
| `readBindings(module, laws, mjsSrc, types, typesBend, identity)` | A compiled Bend module (`module` and `laws` are `{ path, source }`; `typesBend` is the generated Bend types file, the only place its types resolve; `identity` is `Files.identity`, so an import matches its file however it is spelled) → the defs a host can call, typed in the IR, each with the laws proven about it, plus every skipped def with the reason. |
| `proveLaws(files, bend, file, { verdict })` | Checks a laws file with one run of the installed Bend, with `verdict` also by its Lean-proven kernel. Its answer is that every law is proven, or why not: laws with no proof by name, a proof the checker or the kernel refuses, or a run that took too long. |
| `compileModule(files, bend, bendFile)` | Bend's own compiler, output unmodified, returned as text: write it once every step has succeeded. |
| `BEND_LIBRARIES` | The Bend libraries this package ships, one row each: `nat.bend`, `string.bend`, `list.bend`, `int.bend` (signed `Int`) and `map.bend`, every law in them proven. Each is also exported, as `@bend-bridge/core/int.bend`. |
| `neededLibraries(types, uses)`, `libraryFile(files, library, typesFile)` | The libraries a build needs and why; and where one goes beside the types with its text, or that a file of the developer's own is already there. |

### `@bend-bridge/core/host`

The machine a build runs on, and what tells whether it has anything to do. It is an entry of its own so that a command can load it
at once, and the rest of the package only when there is something to build.

| Export | What it does |
|---|---|
| `Files`, `StartBend` | What a build needs from the outside world: read, write, remove and file identity; and one run of bend, `(args, cwd, limit?)`, which gives a promise of what it printed. A run past its limit is stopped and says so. Every step takes them as parameters. |
| `nodeFiles(platform)`, `nodeDisk()` | The real disk: as the `Files` the build steps take, and as a `Disk` that is asked about many files side by side. |
| `nodeBend({ bendBin, home, platform })` | The real `bend` binary, as `{ run, version, baseNames }`. It is looked for on the first call, through `BEND_BIN`, PATH, then `~/.bend/bin/bend`; on Windows it is the one in WSL. `run` is a `StartBend`, `version()` its version and `baseNames()` the names its Base library uses, each asked for once. Build it once, at your composition root. |
| `bendStepKey(files, entry, root, tools)` | A hash of a Bend file, every file it imports and `tools`. A prove or compile step with the same key gives the same result. |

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

MIT. `vendor/bend` holds a changed copy of [Bend](https://github.com/bendlang/bend)'s checker, under the Apache License 2.0 in `vendor/bend/LICENSE`. `vendor/bend/README.md` says which version it is and what changed.
