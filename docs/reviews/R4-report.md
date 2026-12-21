## 1 Adding an Int field can overwrite an existing handwritten Bend library
Where: packages/ts/src/generator/build.ts:124-136; packages/core/src/steps.ts:18-20
Failure: Start with a handwritten `bend/int.bend` imported by `payment.bend` but not itself a configured module. Add an `Int` field and run `npx bend-ts build`. The implicit library output is not checked against existing user content. `copyFileSync` replaces the library before even checking for missing files or proving the laws. R3 #2 protects the no-Int case only.
Fix: Refuse to replace an existing int.bend unless it is a recognized bridge-managed copy.

## 2 Hard links still let the generator truncate an input
Where: packages/ts/src/generator/build.ts:66,71-88,126-129,177
Failure: On Linux, run `mkdir -p src/bend; ln src/types.ts src/bend/types.gen.ts` before the completed quick-start build. R3 #1 compares real path strings, which differ for hard links to the same inode. Writing the codecs replaces the contents of `src/types.ts` too.
Fix: Compare device and inode for existing files in addition to canonical paths for prospective outputs.

## 3 A dangling output symlink defeats the first-run collision check
Where: packages/ts/src/generator/build.ts:71-79,121-133,139
Failure: Before the first build on Linux, run `mkdir -p bend; ln -s payment.bend bend/types.bend`. R3 #1 uses `existsSync`, so it treats the dangling link as an ordinary missing file. Writing types follows the link and creates the configured handwritten module `bend/payment.bend` with generated types. The first-run message no longer asks for that module.
Fix: Inspect links with lstat and resolve or reject dangling output links before computing collisions.

## 4 Supported Node versions cannot start the TypeScript reader
Where: packages/ts/package.json:47; packages/ts/src/generator/read-types.ts:26; node_modules/typescript/dist/api/async/client.js:61; node_modules/typescript/dist/api/nodeProcess.js:9-10
Failure: Install the documented dependencies on Windows with Node 20.15 and Bend in WSL, then run `npx bend-ts build`. The JS CLI uses TypeScript 7.1.2's native client, which throws because `process.getBuiltinModule` is absent. The advertised `>=20` also includes Node 21 and early Node 22 releases without this API. Programmatic builds hit the same failure on Linux and macOS.
Fix: Require a Node release with getBuiltinModule (`^20.16.0 || >=22.3.0`) for the JS generator and document the requirement.

## 5 A Map can substitute different entries after its keys are checked
Where: packages/ts/src/runtime/index.ts:513-520,555-557
Failure: Pass `Object.assign(new Map([['usd', 50]]), { entries: () => new Map().entries() })` to an identity binding on a Map. The `keys()` check sees `usd` but the builder sees nothing, so the balance disappears. An override returning numeric keys instead sends non-strings to Bend. `Object.create(Map.prototype)` also passes instanceof and throws a raw TypeError in keys().
Fix: Take a single snapshot using the intrinsic Map iterator with a receiver check, then validate and encode those exact entries.

## 6 Nested Bend Maybe values lose a distinct state at the TS boundary
Where: packages/core/src/read-module.ts:155-158; packages/ts/src/generator/emit.ts:49,65; packages/ts/src/runtime/index.ts:250-253
Failure: Bind a def returning `Maybe<&2, Maybe<&2, Nat>>` and another consuming it. Both `None{}` and `Some{None{}}` decode to JS null. Passing the second result back encodes outer `None{}` instead of `Some{None{}}`, so a Bend match on the outer constructor takes the wrong branch.
Fix: Skip signatures with nested Maybe layers that cannot be represented distinctly, or give each layer a distinct host representation.

## 7 Missing keys and tags can be taken from the JS prototype
Where: packages/ts/src/runtime/index.ts:322-323,358-363; packages/ts/README.md:136-140,165
Failure: For `type Note = { toString?: string }`, passing `JSON.parse('{}')` reads Object.prototype.toString and rejects a missing optional field as a function. Conversely `Object.create({ type: 'refund' })` passes as the quick-start refund event with no own tag. R3 #3 uses `in` and ordinary property reads, not own-key presence.
Fix: Check own properties for fields and discriminants; pass undefined for an absent optional key without reading the prototype.

## 8 A Record silently drops non-enumerable balances
Where: packages/ts/src/runtime/index.ts:538-543; packages/ts/README.md:167
Failure: Pass `Object.defineProperty({}, 'usd', { value: 50 })` to a Record identity binding. This is a plain object with an own string key and `balances.usd === 50`. Object.entries skips the key, so the result is `{}`. A bad value in that slot also bypasses validation.
Fix: Enumerate own string property names or reject non-enumerable entries with a BridgeError rather than silently losing them.

## 9 Widening a string enum to string still passes stale-codec checks
Where: packages/ts/src/runtime/index.ts:185-197; packages/ts/src/generator/emit.ts:110; packages/ts/README.md:152
Failure: Build `export type Mode = 'cash' | 'card'`, change it to `export type Mode = string` and run strict tsc without rebuilding. The old object satisfies `Record<string, ...>` and R1 #8's exclusion finds no extra keys. `same('wire')` now typechecks but the old enum codec rejects it.
Fix: Check the reverse exclusion `Exclude<T, keyof S>` too, or reject a broad string host type in enumOf.

## 10 A cyclic Bend result can hang the decoder or exhaust memory
Where: packages/ts/src/runtime/index.ts:208-216,233-238,523-532
Failure: In JS, import `array` and `nat` from the installed package, set `const l = { $: 'Con', head: 1 }; l.tail = l`, and call `array(nat()).fromBend(l)`. It appends forever instead of rejecting the malformed result. A self-referential MNode also loops in mapLeaves. R3 #9 guards encoding only.
Fix: Detect cycles on active decode paths, including the iterative list and map walkers, while allowing shared acyclic subtrees.

## 11 Deep JSON still produces a raw stack overflow during validation
Where: packages/ts/src/runtime/index.ts:179-181,210-216,228-230,322-323,389-392; packages/ts/README.md:136-140,173
Failure: For `TreeNode = { children: TreeNode[] }`, call a binding with `JSON.parse('{"children":['.repeat(20000) + 'null' + ']}'.repeat(20000))`. The input is finite and contains no repeated identity. R3 #9's recursive visits exhaust the JS stack before reporting the invalid leaf, throwing RangeError rather than BridgeError.
Fix: Traverse recursive inputs iteratively or enforce a documented safe depth with a path-specific BridgeError before recursing.

## 12 Valid recursive records can be rejected as container-only cycles
Where: packages/ts/src/generator/read-types.ts:132-136,150-154,185-188,264,301
Failure: Declare `export type Forest = TreeNode[]` before `export interface TreeNode { children: Forest }` and build. Forest stays in inlineActive while TreeNode's fields are read. Revisiting Forest raises R3 #8's container-only cycle error even though there is a named record to refer to. Visiting TreeNode first avoids the error.
Fix: Track inline recursion only since the last named declaration boundary so a container can expand back to a registered record.

## 13 Re-exporting the app types from the configured module loses them all
Where: packages/ts/src/generator/read-types.ts:117-128,301; packages/ts/README.md:66-67
Failure: Move the quick-start declarations into `src/domain.ts` and put `export type { PaymentState, PaymentEvent } from './domain.js'` in `src/types.ts`. The checker returns alias symbols, and the loop skips both. The first build claims types are ready but emits neither declaration; the documented Bend imports then have no T.PaymentState or T.PaymentEvent.
Fix: Follow exported aliases to their declarations and retain the public export names when emitting references.

## 14 A second export of one TS type can remove the first Bend name
Where: packages/ts/src/generator/read-types.ts:126-136,150-151,301
Failure: Build `export interface Wallet { id: string }` then add `export type Payer = Wallet` and rebuild. Both exports have the same checker type ID. The second name replaces the first in exportNames, and the named cache emits only one declaration. Existing Bend code using T.Wallet can stop compiling solely because an alias was added.
Fix: Preserve an existing canonical declaration name and handle additional exported aliases explicitly rather than overwriting by type ID.

## 15 An app-defined Date interface is mistaken for the built-in Date
Where: packages/ts/src/generator/read-types.ts:193-199; packages/ts/src/generator/emit.ts:47,104,114
Failure: Build `export interface Date { iso: string }` and `export interface Entry { when: Date }` in a module. The symbol spelling alone selects the millisecond codec. There is no generated record for Date, Entry.when becomes Nat, and the fresh codec fails tsc and rejects `{ when: { iso: '2026-01-01' } }`.
Fix: Resolve standard library types by declaration identity, not by unqualified symbol name.

## 16 A non-numeric intersection can be read as a Bend number
Where: packages/ts/src/generator/read-types.ts:107-114,123-124,169-170
Failure: Add `type Label = { __bend: 'Nat' } & { text: string }; export type Row = { label: Label }` and build. The marker check never requires a numeric constituent. It emits a Nat field for an object; the generated codec fails tsc and the binding rejects the declared object as a non-number.
Fix: Require a genuine numeric intersection and an unambiguous supported brand before selecting a number codec.

## 17 Exported classes bypass the promised build error
Where: packages/ts/src/generator/read-types.ts:120-124,215; packages/ts/README.md:153,169
Failure: Add `export class Invoice { id = 'x' }` as a standalone export to the quick-start types file. The export loop ignores class symbols entirely, so the class diagnostic is never reached and the build writes files. Referencing the same class from a field does report the promised error.
Fix: Route exported class instance types through the same unsupported-type checks as fields.

## 18 A default interface export yields an illegal codec declaration
Where: packages/ts/src/generator/read-types.ts:120-128,133-136; packages/ts/src/generator/emit.ts:114
Failure: Add `export default interface Receipt { id: string }` to the types module. The export symbol is named `default`, which the reader accepts unchanged. The codec emitter writes `export const default: ...`, which is not a legal TS declaration.
Fix: Separate the app export key from the generated identifier and allocate a legal local name, or reject unsupported default exports during the read.

## 19 R3's module-name sanitizer still emits forbidden strict-mode bindings
Where: packages/ts/src/generator/build.ts:193-194; packages/ts/src/generator/emit.ts:11-15,159
Failure: Set the quick-start output to `src/bend/arguments` or `src/bend/eval`. Neither name is in RESERVED. The generated module contains `export const arguments = ...` or `export const eval = ...`; strict-mode modules cannot bind either identifier and fail to load.
Fix: Include strict-mode binding restrictions in the generated identifier check.

## 20 Import matching still compares path spellings instead of files
Where: packages/core/src/read-module.ts:53-55,131-132,150-151,174,213; packages/ts/src/generator/build.ts:71-79
Failure: On default case-insensitive macOS, change the quick-start import to `import ./Types.bend as T` while the file is `types.bend`. Bend can open it, but the reader's case-sensitive string comparison drops both typed bindings. A different case for `payment.bend` in LAWS similarly drops the law. A symlink alias on Linux produces the same mismatch. R3's path identity fix is confined to output collisions.
Fix: Use shared filesystem-aware identity for imports of the types, Int library and proven module, with a lexical fallback for virtual files.

## 21 A blank line inside a law drops its proven calls
Where: packages/core/src/read-module.ts:94-105,171-174,213; packages/ts/README.md:127-128
Failure: Put an empty line between the quick-start law's `for +n: Nat` and the equality. `lawsOf` stops at the first line without leading whitespace, even when it is empty. The statement returned by the reader contains just the quantifiers; replay is documented as having no laws. R3's comment blanking does not fix the block boundary.
Fix: Skip blank and comment-only lines within a law and stop at the next actual unindented declaration.

## 22 A hash in an output filename breaks the generated ESM import
Where: packages/ts/src/generator/emit.ts:75-83,154-155
Failure: Set `out` to `src/bend/payment#2`, build and run the emitted binding in Node ESM with its .mjs copied beside it. The import is `./payment#2.mjs`; Node interprets `#2.mjs` as a URL fragment and looks for `payment` instead of `payment#2.mjs`.
Fix: Reject module paths with URL metacharacters up front or emit specifiers that resolve to the intended file in both TypeScript and Node.

## 23 A newline in a path still escapes the generated TypeScript header
Where: packages/ts/src/generator/emit.ts:89,151; packages/ts/src/generator/build.ts:193-194
Failure: On Linux set the JSON output path to `"src/bend/pay\nments"` and build. The raw basename is interpolated into a `//` comment, leaving `ments.bend. Do not edit: ...` as TS source on the next line. R3's escaping covers JSDoc but not these headers. A newline in the types path also breaks the codecs header.
Fix: Escape all JS line terminators in line-comment text or reject those paths before writing.

## 24 Fresh numeric-only bindings fail projects with noUnusedLocals
Where: packages/ts/src/generator/emit.ts:89-98,153-159; packages/ts/src/generator/read-types.ts:123-124
Failure: With `noUnusedLocals: true`, export only `type Amount = Nat`, bind a `Nat -> Nat` function and run tsc. There are no named codecs or builders, but types.gen.ts imports `$rt` and `$App`, and the binding imports `$T` without referencing it. The newly generated files fail unused-import checks.
Fix: Emit imports only for referenced helpers and keep an empty codecs file a module with `export {}` when necessary.

## 25 An empty-string discriminator is incorrectly reported as absent
Where: packages/ts/src/generator/read-types.ts:269-285; packages/ts/README.md:163
Failure: Build `export type Action = { '': 'pay' } | { '': 'refund' }`. The selector finds the common literal key and two unique values, then `!tagKey` rejects the empty string as if no tag had been found.
Fix: Check `tagKey === undefined` rather than truthiness.

## 26 In-range ISO timestamps produced by Date.toISOString can fail validation
Where: packages/ts/src/runtime/index.ts:147-155,167-173; packages/ts/README.md:168
Failure: Pass `new Date('+010000-01-01T00:00:00.000Z')` in a Date field. Its timestamp is below 2^48 and passes. JSON-serialize and parse the same input and the four-digit year regex rejects the Date's own ISO string, despite the documented ISO input path.
Fix: Accept ISO expanded years with the same calendar and Nat checks, or document the narrower supported range.

## 27 The README's missing-field error no longer matches the runtime
Where: packages/ts/README.md:139-140; packages/ts/src/runtime/index.ts:322-323
Failure: Call replay with a third pay event missing amountCents. R3 #3 now throws `replay(arg 0)[2].amountCents: required field is missing` before the Nat codec runs, not the documented `expected a Nat (number), got nothing (field missing)`.
Fix: Update the example to show the actual missing-key diagnostic.

## 28 The documented compile command cannot run from Windows PowerShell
Where: CONTRIBUTING.md:6-7,15; scripts/compile.ts:9-13
Failure: Follow the Windows setup in PowerShell and run `bun run compile`. The script constructs `packages/ts-win32-x64` or `packages/ts-win32-arm64`, neither of which exists, and exits 1. The WSL Bend launcher does not change Bun's platform.
Fix: State that compilation must run inside WSL on Windows and produces a Linux binary, not a Windows one.

## 29 Map decoding accepts keys that the same codec refuses to encode
Where: packages/ts/src/runtime/index.ts:125-136,517,528-530,559
Failure: In JS call `js_map(nat(), builder).fromBend({ $: 'MLeaf', key: '\uDC00', val: 1 })`. It returns a Map containing the lone surrogate. Passing that same Map back through toBend fails at `.keys`. The String decoder rejects this non-text Bend result, but mapLeaves only checks typeof; Record decoding shares the gap.
Fix: Use the String result validator on every leaf key before constructing either host map shape.

## 30 Independent binding calls can be mistaken for an input cycle
Where: packages/ts/src/runtime/index.ts:208-216,323,389-392
Failure: Bind identities `outer` on `{ a: string; b: string }` and `inner` on `{ a: string }`. Call `outer(v)` with `const v = { a: 'ok', get b(): string { return inner(v).a } }`. The inner call only reads a and would terminate, but R3 #9's process-wide encoding set already contains v and throws a cycle BridgeError on the independent call.
Fix: Scope the active-object set to one encoding traversal and share it only among that traversal's child codecs.
