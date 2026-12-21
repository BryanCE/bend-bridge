## 1 A binding can claim a proof about a different module
Where: packages/ts/README.md:123-124; packages/ts/src/generator/build.ts:135; packages/core/src/read-module.ts:155-156; packages/ts/src/generator/emit.ts:139
Failure: Configure two modules defining `replay`, but prove a law only about `P.replay` from the first. `npx bend-ts build` counts and documents that law on both bindings. The matcher accepts any module qualifier, so the second function appears proven even if it behaves differently.
Fix: Resolve law references against the laws file's imports and the specific module being bound; omit ambiguous matches.

## 2 Generated codecs can crash on import before the first call
Where: packages/ts/README.md:159-161; packages/ts/src/generator/emit.ts:41-44,88; packages/ts/src/runtime/index.ts:118-120,154
Failure: Build with `export type TreeNode = { children: TreeNode[] }` and import the generated bindings. Constructing `rt.array(rt.lazy(() => TreeNode))` reads `item.kind` immediately, invoking the getter before `TreeNode` is initialized. ESM throws `ReferenceError`; the same happens for an array of a later-declared codec.
Fix: Defer container `kind` computation so constructing a codec never resolves a lazy reference.

## 3 A normal TypeScript outDir build leaves the compiled Bend module behind
Where: packages/ts/README.md:56-58,175-176; packages/ts/src/generator/build.ts:125-131; packages/ts/src/generator/emit.ts:129
Failure: In a NodeNext ESM app with `rootDir: "src"`, `outDir: "dist"` and default `allowJs: false`, run the quick start, `npx tsc`, then `node dist/main.js`. The `.d.mts` lets tsc resolve the import, but it does not copy `src/bend/payment.mjs`. Node looks for `dist/bend/payment.mjs` and throws `ERR_MODULE_NOT_FOUND`.
Fix: Document a build step copying generated `.mjs` files into the corresponding output directories alongside the emitted bindings.

## 4 CLI help and version require an optional peer
Where: packages/ts/package.json:52-57; packages/ts/src/cli.ts:13,30-31; packages/ts/src/generator/build.ts:26; packages/ts/src/generator/read-types.ts:9
Failure: In an empty npm project, run `npm i @bend-bridge/ts` then `npx bend-ts --help` or `--version`. npm does not install optional TypeScript; the static import chain loads `typescript/async` before argument handling and Node throws `ERR_MODULE_NOT_FOUND`.
Fix: Import the build pipeline only for `build` and report the TypeScript installation command if the peer is missing.

## 5 Exported Record aliases lose their map entries
Where: packages/ts/README.md:164; packages/ts/src/generator/read-types.ts:109-110,143-144,176-183,235-237,274; packages/ts/src/generator/emit.ts:88; packages/ts/src/runtime/index.ts:195-196,280-281
Failure: Run `npx bend-ts build` with `export type Balances = Record<string, Nat>`. Exported aliases go straight to `define`, bypassing index-signature handling. It emits a zero-field constructor rather than a Map. The generated record codec lacks the required `fields` in tsc and, if run without typechecking, drops every balance.
Fix: Classify exported container aliases before registering named records and reuse the same map conversion as for inline fields.

## 6 Signed addition can return an Int outside the promised range
Where: packages/ts/README.md:137-138,157; packages/core/bend/int.bend:42; packages/ts/src/runtime/index.ts:325,367-370
Failure: Call a generated wrapper around `I.Int.add` with `-(2**48 - 1)` and `-1`. The negative branch produces `IntNeg{2^48-1}`, a valid Nat payload. `fromBend` returns `-(2**48)` instead of throwing `BendRuntimeError`; passing that result back as an Int fails validation.
Fix: Reject the out-of-range negative representation when decoding Int results and surface it as `BendRuntimeError` with the function name.

## 7 Date inputs bypass the Nat upper bound
Where: packages/ts/README.md:132-136,165; packages/ts/src/runtime/index.ts:70,76-79,109-112
Failure: Pass `new Date(2**48)` in a Date field of a generated binding. This is a valid JS Date, but its milliseconds exceed Bend's Nat maximum. The Date codec checks only NaN and negative values, then passes an invalid Nat to Bend instead of throwing a path-specific `BridgeError`.
Fix: Validate the milliseconds against the same integer and range checks as `nat()` before returning them.

## 8 A stale enum codec can pass tsc and return deleted values
Where: packages/ts/README.md:134,149; packages/ts/src/generator/emit.ts:83-84; packages/ts/src/runtime/index.ts:129-133,141-144
Failure: Build with `export type Mode = "cash" | "card"`, remove `"card"` from the alias, then run `tsc` without rebuilding. The generic enum spec requires the remaining keys but permits extra ones, and the stale Bend shape still includes both constructors. The codec typechecks and can still decode `"card"` as the narrowed `Mode`.
Fix: Require the generated enum spec's key set to equal the current TS union, including rejecting extra keys.

## 9 Multiline defs disappear without the promised explanation
Where: packages/ts/README.md:183-184; packages/core/src/read-module.ts:125-127,152; packages/ts/src/generator/build.ts:139
Failure: Split a compiled `def replay(...)` parameter list over several lines and run `npx bend-ts build`. The single-line regex never visits the def, so there is neither a binding nor a `not exported to TS` message explaining its absence.
Fix: Track exported source defs independently of successful header matches and report unsupported headers in `skipped`.
