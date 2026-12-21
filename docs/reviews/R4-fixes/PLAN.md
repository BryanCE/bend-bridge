# R4 and P1: fix the causes, not the cases

Four release reviews (R1 to R4, 94 findings) kept finding the same few causes in new places,
because each fix covered the case a finding named. This plan names each cause, gives it one owner,
and lists every finding it closes. A finding is done when its cause's owner is in, every old place
calls the owner, and a test or guard fails if the cause returns.

Reports: [R4](../R4-report.md), [P1](../P1-report.md) (and R1 to R3 beside them).

## The causes

### C1. The runtime reads untrusted JS values with ad hoc property access
Each codec reads `v[key]`, `in`, `Object.entries`, `instanceof`, a Map's own `entries()`, and
recurses on the JS stack, so prototypes, getters, overridden methods, non-enumerable keys, cycles
and deep input each break a different codec.

**Owner:** the "Reading app values" section of `packages/ts/src/runtime/index.ts`, the one reader of app
values. Codecs read a JS value only through it: `slot`/`ownValue` (own data properties only; a getter is refused,
an inherited key counts as absent), `ownEntries` (every own string key, hidden ones too; a symbol key is refused),
`ownItems` (own indexes; a hole is undefined), `entriesOfMap` (the built-in Map iterator, called on the Map).
Every codec is built by `codec(encode, decode)`; each `toBend`/`fromBend` call starts its own walk (`At`: path,
depth, the objects open on the path), so separate calls never share a cycle set, nesting stops at `MAX_DEPTH`,
and decoding has the same cycle and depth checks. Text has one owner each way (`textIn`, `textOut`), used for
strings and map keys. `bind` turns only Bend's own thrown strings into `BendRuntimeError` and rethrows everything else.
`enumOf` checks its spec both ways (#9).

Closes: R4 #5, #7, #8, #9, #10, #11, #26, #29, #30; P1 #3 (any exception counted as a Bend stop), P1 #7 (getters run).

### C2. Bend source is read with line regexes
Imports, `def` headers, `type`s and `law` blocks are each found by their own regex over text with
comments blanked, so every new layout (a blank line inside a law, a comment, an odd path) breaks one.

**Owner:** `packages/core/src/bend-source.ts`, one scanner over a Bend file. It produces the top-level
items, `import { path, alias }`, `type { name }`, `def { name, params, ret } | unreadable`, and
`law { name, text, body }`, with comments and strings handled once and indented blocks that span
blank lines. `read-module.ts` and `steps.ts` use only it.

Closes: R4 #21.

### C3. File effects are scattered, and "the same file" is decided by spelling
`build.ts`, `steps.ts` and `read-module.ts` each read, write, copy or compare paths themselves.
Identity is a string compare (case, hard links and dangling links escape it), and outputs are written
as the build goes, so a late failure leaves a mixed set.

**Owner:** a `Files` contract in core (read, write, identity, "is this file ours"), with a Node adapter
(identity = device and inode of the file, or of the nearest existing folder plus the rest; links read
with `lstat`) and an in-memory adapter for tests. The build computes its whole output plan before
writing anything, checks every output against every input and every other output by identity,
refuses to overwrite a file it didn't generate (generated files carry a marker; `int.bend` is replaced
only when it is ours), writes the Bend side as Bend needs it, and writes the TS side only at the end,
after every proof and compile succeeds. The reader matches imports by the same identity.

Closes: R4 #1, #2, #3, #20; P1 #5 (a mixed set after a late failure).

### C4. The outside world is reached globally
`bend.ts` reads `process.env`, `process.platform` and the home folder and caches the result in a
module variable; `steps.ts` and `build.ts` spawn and touch the disk directly; the config is parsed
inside `build`.

**Owner:** the CLI is the composition root. It parses the environment and the config once, builds
a `Bend` runner (`run(args, cwd)`), the `Files` adapter and the TypeScript path, and passes them to
`build`, which passes them on. Nothing in core or the generator reads `process.env`, spawns, or keeps
a module-level cache. Unit tests build `build` with a fake `Bend` and in-memory `Files`.

**Guard:** `.oxlintrc.json` `no-restricted-imports` for `node:fs`, `node:child_process` and `node:os`
everywhere except the adapter files.

### C5. The type reader identifies types by name and type id
Exports are read as one file's own aliases and interfaces, built-ins are recognized by their name, a
brand by a marker property alone, and names are keyed by type id, so re-exports, aliases, a local
`Date`, classes and default exports each slip through.

**Owner:** one declarations step in `read-types.ts`. Every export is followed through
`getAliasedSymbol` to its declaration. Each declaration gets one name: its first export name, with
other exported aliases recorded as aliases. Built-ins (Date, Map, Set, Promise, ReadonlyArray) are
recognized by their declaration living in a TypeScript lib file, and a number brand needs a `number`
constituent. Exported classes and default exports are refused here. The container-cycle guard resets
at each named declaration, and the tag key is checked with `=== undefined`. The `enumOf` stale check
goes both ways.

Closes: R4 #9, #12, #13, #14, #15, #16, #17, #18, #25.

### C6. Generated TS text is built from string templates
Identifiers, comments, import specifiers and imports are each spelled where they are used, so each
escape is added one case at a time.

**Owner:** `packages/ts/src/generator/ts-text.ts`:
- `identifier(name)`: a legal binding, never a reserved word or `arguments`/`eval`.
- `lineComment(text)`: escapes every JS line terminator.
- `specifier(from, to)`: refuses `#`, `?` and `%` in a module path.
- an import set that emits only the imports the file uses (`export {}` when it has none).

Both emitters write through it.

Closes: R4 #19, #22, #23, #24.

### Smaller, each in its one place
- R4 #6: a signature with a `Maybe` inside a `Maybe` is skipped with the reason (the reader).
- R4 #26: expanded ISO years (`+010000-01-01T...`) are accepted with the same checks (the runtime date parse).
- R4 #4: `engines.node` becomes `^20.16.0 || >=22.3.0` (TS 7's client needs `process.getBuiltinModule`); README.
- R4 #27: the README's missing-field example shows the real message.
- R4 #28: CONTRIBUTING says `bun run compile` runs inside WSL on Windows and builds the Linux binary.
- P1 #2: the README guarantee says what is proven ("the Bend code obeys the laws") and what is tested.

## Tasks

Status: `[ ]` open, `[x]` done (with its commit).

- [x] C1 the runtime's one reader of app values, codecs on `codec()` with a per-call walk, text owners, `bind` error split, `enumOf` both ways, expanded ISO years
- [x] C2 Bend source scanner (`bend-source.ts`), `read-module.ts` and `steps.ts` on it
- [x] C3 `Files` contract (`workspace.ts`) and `nodeFiles`, identity by device and inode, staged compiles, int.bend ownership, TS side and modules written last
- [x] C4 composition root (`generator/project.ts`, used by the CLI): `nodeBend`, config parsed at the boundary, env read once; the lint guard (`no-restricted-imports`, `no-restricted-globals` in `packages/*/src`)
- [x] C5 declarations step in the type reader
- [x] C6 `ts-text.ts`; both emitters on it
- [x] Smaller: R4 #6, #26, #4, #27, #28, P1 #2
- [x] Tests for every finding above (C1 to C6, with fakes for Files and Bend)
- [x] The fuzz test extended over the reader (getters, inherited keys, Map overrides, hidden keys, depth, looping Bend values); a mutation back to plain reads turns it red
- [ ] `docs/PROVE-TS.md` rewritten around P1: slice 1 is one real export (`step`) proven, compared and routed end to end, with P1 #1, #4, #5, #12, #14, #16, #17 and #23 built into that slice
- [ ] Next review (R5), only when Bryan says so
