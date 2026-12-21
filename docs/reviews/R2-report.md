## 1 Unrelated Bend types get the app's codecs by name alone
Where: packages/core/src/read-module.ts:113-123; packages/ts/src/generator/emit.ts:149; packages/ts/src/runtime/index.ts:108-110
Failure: Export TS `Wallet = { n: Nat }`, then bind a module defining its own `Wallet{n: String}` instead of importing the generated type. A `get(w: Wallet) -> String` that returns the field gets a binding accepting the TS Wallet. `get({ n: 42 })` returns 42 despite its `string` return type. The reader drops qualifiers and never checks which file declared `Wallet`.
Fix: Resolve type references against the module's imports and the generated types file; skip unrelated or ambiguous types.

## 2 The R1 law matcher still credits calls found only in comments
Where: packages/core/src/read-module.ts:90-94,143-144,183; packages/ts/README.md:127-128
Failure: In the quick start, add `# P.step(state, event)` on an indented line inside `law refunded_is_final:`. Rebuild. The matcher scans the raw body, so `step` now advertises a proven law even though the only call in the statement is to `P.replay`.
Fix: Exclude Bend comments and string literals before matching qualified calls.

## 3 The Linux launcher silently exits on musl instead of running the JS CLI
Where: .github/workflows/release.yml:24-25,35; packages/ts-linux-x64/package.json:15-17; packages/ts-linux-arm64/package.json:15-17; packages/ts/src/bin.ts:16-17,23-25
Failure: On stock x64 Alpine with Node, `npm i @bend-bridge/ts` selects the Ubuntu-built binary. The x64 ELF requests `/lib64/ld-linux-x86-64.so.2`, absent on musl. `npx bend-ts --help` finds the file, discards the spawn error and exits 1 without printing help.
Fix: Restrict the Linux packages to glibc and fall back to JS when the executable cannot start, not when a running CLI reports a build failure.

## 4 Direct Map bindings always use Record, even for a Map-only project
Where: packages/ts/README.md:168,172-174; packages/ts/src/generator/read-types.ts:178-182; packages/core/src/read-module.ts:133-137; packages/ts/src/generator/emit.ts:41; packages/ts/src/runtime/index.ts:428-429
Failure: Export `type Balances = Map<string, Nat>` and bind `same(xs: Map<&2, Nat>) -> Map<&2, Nat>` returning `xs`. The builder exists, but `same(new Map([["a", 1]]))` fails tsc and throws `BridgeError` at runtime. The binding hardcodes `style: "record"` for both argument and result.
Fix: Preserve the host map style alongside the builder and use it for unambiguous direct signatures; report ambiguous shapes explicitly.

## 5 A module output can silently replace the Map builders
Where: packages/ts/src/generator/build.ts:129-135,140-143; packages/ts/src/generator/emit.ts:75-78; packages/ts/src/runtime/index.ts:412
Failure: With a map field, set `bendTypes` to `bend/ledger.bend`, `codecs` to `src/bend/types.gen.ts` and the output of `bend/ops.bend` to `src/bend/ledger`. Build writes the builders to `src/bend/ledger.mjs`, then overwrites it with the operations. The first map argument throws `TypeError: build is not a function` because the imported helper is undefined.
Fix: Reserve a distinct builder output and reject output path collisions before writing files.

## 6 Missing required nullable fields pass validation
Where: packages/ts/README.md:136-144; docs/DESIGN.md:119-121; packages/ts/src/runtime/index.ts:177-185,288-289
Failure: For `Order = { discount: Nat | null }`, pass `JSON.parse('{}')` to a binding expecting Order. The missing field reads as undefined and `nullable` turns it into `None` instead of raising `BridgeError`. The reverse also happens: `discount?: Nat` accepts explicit JSON null.
Fix: Distinguish required nullable values from optional ones when validating presence and encoding absence.

## 7 An optional nullable field breaks the freshly generated codecs under strict tsc
Where: packages/ts/src/generator/read-types.ts:137-141,207-210; packages/ts/src/generator/emit.ts:40; packages/ts/src/runtime/index.ts:51,177,200-206
Failure: Build `export type Order = { note?: string | null }` and run strict `tsc`. The reader collapses both absence cases to the null style and skips the optional wrapper. The generated `Codec<string | null, ...>` cannot satisfy the invariant field codec for `string | null | undefined`. Without typechecking, a missing note comes back as `note: null`.
Fix: Represent the two absence states separately or reject this combination during type reading with an actionable error.

## 8 Int used only through an exported alias does not ship int.bend
Where: packages/ts/README.md:161,172-174; packages/ts/src/generator/read-types.ts:112,167,279-280; packages/core/src/ir.ts:118-119; packages/ts/src/generator/build.ts:94
Failure: On a clean project export `type Deltas = Int[]` as the only app type. Run `npx bend-ts build`, then write a function over `List<&2, I.Int>` using the documented `import ./int.bend as I`. The next build cannot resolve the import. The array conversion is discarded, so neither declarations nor map builders record the Int usage.
Fix: Track Int usage while converting exported aliases, including bare numeric aliases, and use that flag when shipping the library.

## 9 Windows ignores the advertised BEND_BIN override
Where: packages/ts/README.md:31-32; packages/core/src/bend.ts:31-34,39,46,50
Failure: With Bend installed only at `/opt/bend/bin/bend` in WSL and outside the non-login shell's PATH, set `$env:BEND_BIN='/opt/bend/bin/bend'` in PowerShell and run `npx bend-ts build`. The Windows branch never reads the override and reports Bend missing, recommending the same ineffective setting.
Fix: Try the configured Linux path through `wsl.exe -e` before the WSL PATH and home-directory probes.

## 10 A Set passed as a Record silently becomes an empty Bend map
Where: packages/ts/README.md:136-144,168; packages/ts/src/runtime/index.ts:426-430
Failure: Pass an untrusted `new Set(["a"])` as a `Record<string, Nat>` field to a generated identity binding. The guard excludes arrays and Maps but accepts the Set; `Object.entries` returns no entries and the call returns `{}` instead of rejecting the bad field. Dates behave the same way.
Fix: Require a plain or null-prototype record before enumerating string keys.
