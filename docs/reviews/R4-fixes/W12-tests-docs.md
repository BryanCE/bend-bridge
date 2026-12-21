# W12 R4: tests for C2, C5, C6, and the doc fixes

Plan: docs/reviews/R4-fixes/PLAN.md. Findings: docs/reviews/R4-report.md (#n). Repo root: /mnt/c/dev/personal/bend-bridge.
Already landed (read them, don't edit them): packages/core/src/bend-source.ts (`scanBend`), packages/ts/src/generator/ts-text.ts,
read-types.ts (aliases, built-ins by declaration, classes and default exports refused), read-module.ts (Maybe in Maybe skipped).
Each task owns only the files it names. Match each file's test style. Run only your own test file through the lock:
`'/home/bryan/.nvm/versions/node/v24.12.0/lib/node_modules/@bryance/orch/dist/bin/orch.js' lock -- 'bun test <your test file>'` (run `bun run build` first, the same way, if the test imports dist).
A test that fails because the source is wrong: report the test name and the failure in one line; don't change source files.

## T53 Type reader tests (#12, #13, #14, #15, #16, #17, #18, #25)
Create packages/ts/test/fixtures/shapes/src/r4-domain.ts:
```ts
// Declared here, exported from r4.ts by re-export (#13).
import type { Nat } from "@bend-bridge/ts";
export interface Account { id: string; balance: Nat }
```
Create packages/ts/test/fixtures/shapes/src/r4.ts:
```ts
// R4's type-reader cases: each export is read by its declaration, not its name or type id.
export type { Account } from "./r4-domain.ts";
export interface Wallet { id: string }
export type Payer = Wallet;
export interface Date { iso: string }
export interface Entry { when: Date }
export type Label = { __bend: "Nat" } & { text: string };
export type Row = { label: Label };
export class Invoice { id = "x"; }
export default interface Receipt { id: string }
export type Forest = TreeNode[];
export interface TreeNode { children: Forest }
export type Action = { "": "pay" } | { "": "refund" };
```
(If the shapes tsconfig doesn't include the new files by its glob, report it.)
Append to packages/ts/test/read-types.test.ts one `test("each export is read by its declaration (R4 #12-#18, #25)", async () => { ... }, 30_000)`, with `const r4 = await readTypes(join(import.meta.dir, "fixtures", "shapes", "src", "r4.ts"), new Set());` and:
- `expect(r4.problems.map((p) => [p.where, p.problem])).toEqual([["Invoice", "class Invoice instances can't cross yet"], ["default", "a default export has no name for its Bend type"]]);` (if the order differs, keep the actual order and say so in the report)
- #13: `r4.decls.some((d) => d.name === "Account")` is true.
- #14: `Wallet` is a decl, `Payer` is not; `r4.aliases` equals `[{ name: "Payer", of: "Wallet" }]`.
- #15: the `Entry` decl is a record whose `when` field type has `k: "ref"` (not `"date"`), and a decl named `Date` exists.
- #16: the `Row` decl's `label` field type has `k` other than `"num"`.
- #12: no problem mentions "only through arrays"; a decl named `TreeNode` exists.
- #25: the `Action` decl is a union with `tagKey === ""` and its case tags are `["pay", "refund"]`.
Verify: packages/ts/test/read-types.test.ts packages/ts/test/fixtures/shapes/src/r4.ts packages/ts/test/fixtures/shapes/src/r4-domain.ts
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".

## T54 Bend scanner tests (#21, #6)
Append to packages/core/test/core.test.ts a `describe("scanBend", () => { ... })` (import `scanBend` from the same place the file imports `readBindings`), with:
- A law with a blank line and a comment-only line inside it (#21):
  source `"law L.a:\n  for +n: Nat\n\n  # why\n  n == n\n\ndef other() -> Nat:\n  0\n"`; the law item's `body` contains `n == n`, its `text` ends with `  n == n`, and the next item is the def `other` with header `{ params: "", ret: "Nat" }`.
- A def header over two lines: `"def f(\n  a: Nat,\n  b: Nat\n) -> Nat:\n  a\n"` gives `params` containing `a: Nat` and `b: Nat`, `ret: "Nat"`. An unclosed `"def g(a: Nat\n"` gives `header: undefined`.
- `#` inside a string is not a comment: `"def s() -> String:\n  \"a#b\"\n"` keeps one def item; `"import ./t.bend as T  # generated\n"` is an import `{ path: "./t.bend", alias: "T" }`; `"import Base\n"` is no item.
- A doc comment above a law is in its `text`: `"# Refunds are final.\nlaw L.b:\n  1 == 1\n"` gives `text` starting with `# Refunds are final.`.
- In the existing `describe("readBindings")`, one test (#21 end to end): a laws file whose law has a blank line between its `for` line and its call to the module's def still lists that law on the binding (copy the shape of the nearest existing laws test there).
- One test (#6): a def returning `Maybe<&2, Maybe<&2, Nat>>` is skipped with `why` containing "Maybe inside a Maybe" (copy the shape of the nearest existing skipped-def test).
Verify: packages/core/test/core.test.ts
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".

## T55 Generated text tests (#19, #22, #23, #24)
Create packages/ts/test/ts-text.test.ts (`import { expect, test } from "bun:test";` and the functions from "../src/generator/ts-text.ts"):
- `identifier`: `"arguments"` -> `"arguments_"`, `"eval"` -> `"eval_"`, `"default"` -> `"default_"`, `"9lives"` -> `"_9lives"`, `"pay-ments"` -> `"pay_ments"`, `"payment"` -> `"payment"`.
- `lineComment("a\nb\r\nc\u2028d")` contains no `\n`, `\r` or `\u2028` character, and starts with `"// a"`.
- `docComment(["x */ y", "a\nb"], "  ")` contains `*\/`, and splitting it on `\n` gives exactly 4 lines.
- `specifierProblem("src/bend/payment#2")` and `("a?b")` and `("a%20b")` are strings; `specifierProblem("src/bend/payment")` is undefined.
- `relativeSpecifier("/a/b/x.ts", "/a/b/y.ts")` is `"./y.ts"`; `("/a/b/x.ts", "/a/c/y.ts")` is `"../c/y.ts"`; `("/a/x.ts", "/a/.hidden/y.ts")` is `"./.hidden/y.ts"`.
- `importsUsed([["$rt", "import * as $rt from 'r';"], ["$T", "import * as $T from 't';"]], "export const x = $rt.nat();")` equals `["import * as $rt from 'r';"]`; with body `"const y = 1;"` it equals `["export {};"]`.
Verify: packages/ts/test/ts-text.test.ts
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".

## T56 Docs (#4, #27, #28, P1 #2)
Edit packages/ts/package.json: `"node": ">=20"` -> `"node": "^20.16.0 || >=22.3.0"`.
Edit packages/ts/README.md:
- The bad-input example (the line after "**Bad input:** throws `BridgeError` with the exact path, for example"): `replay(arg 0)[2].amountCents: required field is missing`.
- The guarantee bullet becomes: `- **Guarantee:** if a call returns, the proven Bend function ran on valid inputs, so every law proven about it holds for that Bend function on this call. What is proven is the Bend code; a TS function you ported by hand is as faithful as the port (test it against the original).`
- Where the README lists requirements or installs (search "Node"/"npm i"/"bun add"), add one line: `The JS build of bend-ts needs Node ^20.16 or >=22.3 (TypeScript 7's native client uses process.getBuiltinModule).` If there is no requirements spot, put it right under the install command.
Edit CONTRIBUTING.md: the `bun run compile` line's comment becomes `# bend-ts compiled ahead of time -> packages/ts-<platform>-<arch>/bend-ts (Linux and macOS; on Windows run it in WSL, which builds the Linux binary)`.
Verify: packages/ts/package.json packages/ts/README.md CONTRIBUTING.md
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".
