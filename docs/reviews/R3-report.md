## 1 The collision check still lets a build overwrite handwritten source
Where: packages/ts/src/generator/build.ts:71-76,105-117,158
Failure: On default Windows or macOS filesystems, set `types` to `src/Types.ts` and `codecs` to `src/types.ts`. Run `npx bend-ts build` with the laws and module in place. R2's guard compares case-sensitive strings, so it passes and replaces the input with generated code. On Linux a symlink from the output to the input has the same effect.
Fix: Compare filesystem identities for existing paths and canonicalize parent paths and case according to the target filesystem before writing anything.

## 2 A different Int library still gets bend-bridge's signed-number codec
Where: packages/ts/src/generator/build.ts:108,120; packages/core/src/read-module.ts:119,128; packages/ts/src/runtime/index.ts:387-389
Failure: With no TS Int usage, put a custom `type Int is Data:` with `Amount{value: Nat}` in `bend/int.bend`. Import it as I and bind `def amount() -> I.Int:` returning `I.Amount{5n}`. R2 checks the filename even though this build never shipped its Int library. The generated wrapper returns `NaN` as an Int because the decoder treats every non-IntPos tag as IntNeg and reads the nonexistent `n`.
Fix: Require the actual bridge library to have been shipped or verified before resolving Int, and reject unexpected constructor tags and payloads on decode.

## 3 A required property that allows undefined is silently removed
Where: packages/ts/src/generator/read-types.ts:138-144,210-215; packages/ts/src/runtime/index.ts:193-195,279-289,304-311; packages/ts/test/fixtures/shapes/src/types.ts:5
Failure: Bind an identity function on `type Memo = { text: string | undefined }`. Passing `{ text: undefined }` returns `{}`; `Object.hasOwn(result, 'text')` is false. Passing `JSON.parse('{}')` also succeeds. R2 still gives this required property the same representation as `text?: string`, so neither validation nor decoding can distinguish them.
Fix: Carry field optionality separately from the value codec, check required keys on input, and omit decoded undefined only for optional fields.

## 4 Direct Map bindings still pick the first of conflicting host shapes
Where: packages/ts/src/generator/read-types.ts:42-48; packages/core/src/emit-bend.ts:17-21; packages/core/src/read-module.ts:143-148; docs/DESIGN.md:226-228
Failure: Export `type DataSet = { dates: Record<string, Date>; counts: Map<string, Nat> }` and bind `same(m: Map<&2, Nat>) -> Map<&2, Nat>`. R2 groups helpers by serialized host IR but selects the first by Bend type, where Date and Nat are both Nat. It emits a Record binding that rejects `new Map([['x', 1]])`; reversing the fields changes the API instead of reporting ambiguity.
Fix: Aggregate styles across all helpers matching the normalized Bend value type and skip direct bindings with conflicting styles.

## 5 The no-wrap guarantee is false for U32 payments or counters
Where: packages/ts/README.md:141-144,161; packages/ts/src/runtime/index.ts:21,104,108; docs/DESIGN.md:162
Failure: Call a generated U32 multiplication wrapper with `2 ** 31` and `2 ** 20`. Both arguments pass validation. The mathematical result exceeds even the README's 48-bit threshold, but U32 arithmetic wraps to zero and the codec returns it without `BendRuntimeError`.
Fix: Scope the overflow guarantee to the checked number types and explicitly document U32 modular arithmetic in the public README.

## 6 An invalid calendar date silently becomes a different date
Where: packages/ts/README.md:136-139,169; packages/ts/src/runtime/index.ts:126-135
Failure: Pass JSON containing `"2025-02-29"` to a Date field on Node. The shape regex accepts it and `Date.parse` normalizes it to March 1, so the binding runs on the wrong date instead of raising `BridgeError`.
Fix: Check that the year, month and day form a real calendar date before parsing the timestamp.

## 7 The Date range fix still accepts non-integer Nat payloads
Where: packages/ts/src/runtime/index.ts:98-103,131-135,339
Failure: Pass `Object.assign(new Date(0), { getTime: () => 1.5 })` to a Date field. The R1 fix checks NaN and bounds but calls the input's overridable method and never checks integrality. It sends `1.5` to a Bend Nat instead of validating the Date's actual timestamp.
Fix: Read the internal timestamp with `Date.prototype.getTime.call` and validate it with the Nat checks before encoding.

## 8 Recursive container aliases never finish type reading
Where: packages/ts/README.md:172-174; packages/ts/src/generator/read-types.ts:120-125,160-170,181-185,283
Failure: Add the valid TS alias `export type Nest = Nest[]` and run `npx bend-ts build`. Only named declarations enter the recursion table. Each array conversion awaits another conversion of the same element type indefinitely, growing the pending chain rather than producing a type or a build error.
Fix: Detect cycles through inline containers and report the need for a named record or union to break the cycle.

## 9 A cyclic tree crashes validation with RangeError
Where: packages/ts/README.md:136-140,174; packages/ts/src/runtime/index.ts:141-143,176,304-305,339
Failure: For `type TreeNode = { children: TreeNode[] }`, set `const n: TreeNode = { children: [] }; n.children.push(n)` and pass n to a binding. The lazy record and array codecs recurse until the JS stack overflows instead of rejecting the unrepresentable input with a path-specific `BridgeError`.
Fix: Track objects on the active encoding path and reject cycles without rejecting shared acyclic subtrees.

## 10 A widened tuple passes stale-codec checks and rejects valid inputs
Where: packages/ts/README.md:153; packages/ts/src/generator/emit.ts:102-104; packages/ts/src/runtime/index.ts:56-58,398-405
Failure: Build `export type Adjustment = [string, Int]`, widen the second slot to `Int | null` and run strict `tsc` without rebuilding. The old Int codec still satisfies the covariant `Decodes<Int | null>` and unconstrained encoder. The binding now typechecks a null adjustment but throws `BridgeError` on it.
Fix: Require invariant codecs for the tuple's current host element types and matching Bend slots.

## 11 A module named core generates an invalid TypeScript file
Where: packages/ts/src/generator/build.ts:174-175; packages/ts/src/generator/emit.ts:133-139,149
Failure: Set `modules[0].out` to `src/bend/core` and run `npx bend-ts build`. It emits both `const core = Core ...` and `export const core = ...`. Typechecking and loading the binding fail with a duplicate declaration. A basename like `123-pay` also yields an invalid identifier.
Fix: Allocate valid public identifiers and fresh internal names that cannot collide with the export or imports.

## 12 A comment on a valid Bend import can remove all the bindings or laws
Where: packages/core/src/read-module.ts:50-53,118-119,134-135,157,196; packages/core/src/emit-bend.ts:40; packages/ts/README.md:127-128
Failure: In the quick start append `  # generated` to `import ./types.bend as T` in payment.bend. This is the same comment syntax the generator uses, but R2's import regex requires the line to end after T. The compiler accepts the module while the reader skips step and replay. A comment on the P import in LAWS.bend instead removes replay's proven law from the binding.
Fix: Tokenize imports after stripping trailing Bend comments, preserving the path and alias.

## 13 A comment can change how the reader parses a def or law header
Where: packages/core/src/read-module.ts:37-46,91-95,163-165
Failure: Add `  # public` after the colon of the quick-start replay header and rebuild. The reader reports that it cannot read the header and omits the function. An unmatched parenthesis in a parameter comment also changes the scan depth before comments are removed. Even trailing spaces after `law refunded_is_final:` prevent that law from being recorded.
Fix: Remove comments before scanning delimiters and accept trailing whitespace on declaration lines while retaining original law text for documentation.

## 14 Legal string values named __proto__ disappear from generated codecs
Where: packages/ts/src/generator/emit.ts:84,90,99; packages/ts/src/runtime/index.ts:152-159,266-276
Failure: Build `export type Mode = '__proto__' | 'cash'` and call an identity binding with `'__proto__'`. In the emitted object literal the quoted `"__proto__": "Proto"` is a prototype setter, not an own key. The enum codec rejects the declared value. A discriminated union with that tag loses a case the same way.
Fix: Emit computed keys for user-controlled object entries and use own data properties when reconstructing fields.

## 15 The constructor collision fallback can itself collide
Where: packages/ts/src/generator/read-types.ts:65-73,226-228; packages/core/src/emit-bend.ts:45-46
Failure: Add `export type Shipping = 'in-stock' | 'in stock' | 'in_stock'`. All three normalize to InStock. The second and third are both renamed ShippingInStock, so the generated type has duplicate constructors rather than three distinct values and Bend cannot compile it.
Fix: Keep allocating a fresh constructor until it is unused, including after applying the type-name prefix.

## 16 Fresh readonly array fields fail strict typechecking
Where: docs/DESIGN.md:168; packages/ts/src/generator/read-types.ts:168-170; packages/ts/src/generator/emit.ts:39,84; packages/ts/src/runtime/index.ts:51,172,216-222
Failure: Build `export type Basket = { items: readonly string[] }` and run strict `tsc`. The generated `rt.array(rt.string())` has host type `string[]`; the invariant field codec requires `readonly string[]`, so the generated codec fails even though no types changed.
Fix: Preserve readonly array types through code generation and expose an appropriately typed array codec.

## 17 Nullable fields lose null when strictNullChecks is off
Where: packages/ts/README.md:166; packages/ts/src/generator/read-types.ts:27-30,138-144,157,210-214
Failure: In a project with `strictNullChecks: false`, build `export type Memo = { text: string | null }`. The checker has already collapsed the union to string. The generator emits String rather than Maybe and the binding rejects `{ text: null }` despite the documented mapping.
Fix: Require effective strict null checking before reading types, with a clear build error and setup instructions.

## 18 A literal comment terminator in a law breaks generated code
Where: packages/core/src/read-module.ts:91-95; packages/ts/src/generator/emit.ts:144-146
Failure: Put `# Applies to paths matching */orders` directly above the quick-start law and rebuild. The generated JSDoc contains the raw `*/`, ending the comment early and leaving `orders` and the law text as invalid TypeScript.
Fix: Escape comment terminators in all user text inserted into JSDoc.

## 19 A newline in a string literal breaks generated Bend source
Where: packages/core/src/emit-bend.ts:42,46,48; packages/ts/src/generator/read-types.ts:228,275
Failure: Add `export type Label = 'first\nsecond' | 'other'` to the quick start. The decoded newline is inserted verbatim into a Bend line comment. `second"` now appears as source on the next line and the proof build fails parsing types.bend.
Fix: Escape line breaks in generated Bend comments, including values, tags and rename notes.

## 20 Hidden output directories generate bare package imports
Where: packages/ts/src/generator/emit.ts:60-63,134-135
Failure: Set `codecs` to `src/bend/.generated/types.gen.ts` and keep the quick-start module output. The binding imports `.generated/types.gen.js`, not `./.generated/types.gen.js`. TypeScript and Node try package resolution and cannot find the codec.
Fix: Test specifically for `./` or `../` before deciding that a relative module specifier needs no prefix.

## 21 The documented core reader call no longer works
Where: packages/core/README.md:18,31; packages/core/src/read-module.ts:31-32,112-113; packages/core/src/ir.ts:24
Failure: A target author following the published README calls `readBindings(bendSrc, lawsSrc, mjsSrc, types)`. TypeScript requires five arguments; plain JS throws reading `.replace` on `module.source` because the first argument is a string. The documented K also omits the new `nullish` style.
Fix: Show both BendFile arguments, the generated types path and the complete Maybe style union.

## 22 The first-run import instruction is wrong for modules in subdirectories
Where: packages/ts/src/generator/build.ts:123-129
Failure: Set `bendTypes` to `bend/types.bend` and the module to `bend/payments/replay.bend`. Follow the first build's instruction to write `import ./types.bend as T` in replay.bend. Bend looks for `bend/payments/types.bend` and the second build fails.
Fix: Compute each missing file's own relative import path and print it beside that file.

## 23 The new collision guard does not protect the config itself
Where: packages/ts/src/generator/build.ts:88,105-117
Failure: Set `bendTypes` to `bend-ts.json` by mistake and run the quick-start first build. The config is not among the protected inputs. Its JSON is replaced with Bend code before the missing-module check, and the next build cannot parse it.
Fix: Include the resolved config path in the collision check's input list.

## 24 An exported plain number alias bypasses the documented error
Where: packages/ts/README.md:161,170-174; packages/ts/src/generator/read-types.ts:109-116,151-156
Failure: Add `export type Amount = number` to the quick start without referencing it in a record. `npx bend-ts build` silently skips the export and writes files, never reporting the promised choice of Nat, Int, U32 or F32. The early continue skips unbranded numbers as well as branded aliases.
Fix: Only short-circuit known branded number aliases; send plain number aliases through normal diagnostics.

## 25 The build API omits int.bend from its written files
Where: packages/ts/src/generator/build.ts:56,120,179; packages/core/src/steps.ts:18-21
Failure: Run `await build('bend-ts.json')` on a project with an Int field and copy the returned `written` files to a clean staging directory. The generated types import `./int.bend`, but the copied library is only logged, not listed, so the staged Bend source cannot resolve its dependency.
Fix: Append the path returned by `shipIntBend` to `written`.
