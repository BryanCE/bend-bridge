# W11 R4: one owner per cause (C2, C6, C5)

Plan: docs/reviews/R4-fixes/PLAN.md. Findings: docs/reviews/R4-report.md (#n). Repo root: /mnt/c/dev/personal/bend-bridge.
Each task owns only the files it names. Match each file's style. Delete every old copy the owner replaces: no alias, shim or re-export.
Already done: `TypeSet.aliases: readonly { name: string; of: string }[]` in packages/core/src/ir.ts (further export names of a declared type).
Check your files with: bun lint <your files>. Do not run bun test and don't edit test files (the test wave does). bun check may fail in tests; that's fine.

## T50 C2: one Bend source scanner (#21, #6)
Create packages/core/src/bend-source.ts:
```ts
/**
 * Bend source -> its top-level items. The one reader of Bend text: comments and strings are handled
 * once, and an indented block (a law's body) runs through blank and comment-only lines.
 *
 * @module
 */

/** A top-level item of a Bend file. `def.header` is undefined when the header can't be read. */
export type BendItem =
  | { readonly kind: "import"; readonly path: string; readonly alias: string | undefined }
  | { readonly kind: "type"; readonly name: string }
  | { readonly kind: "def"; readonly name: string; readonly header: { readonly params: string; readonly ret: string } | undefined }
  | { readonly kind: "law"; readonly name: string; readonly text: string; readonly body: string };

/** `source` with every `#` comment blanked to spaces (strings kept), so offsets and lines match the original. */
const codeOf = (source: string): string => source.replace(/"(?:[^"\\\n]|\\.)*"|#[^\n]*/g, (m) => (m.startsWith("#") ? " ".repeat(m.length) : m));

/** Every top-level item of a Bend source, in order. */
export function scanBend(source: string): BendItem[] { ... }
```
   `scanBend`: normalize `\r\n` to `\n`; `code = codeOf(src)`; walk the code line by line. A top-level line is one whose code starts with a non-space character. On a top-level line:
   - `/^import[ \t]+(\S+\.bend)(?:[ \t]+as[ \t]+(\w+))?[ \t]*$/` -> import (an `import Base` line, no `.bend`, is not an item).
   - `/^type[ \t]+([A-Za-z_]\w*)/` -> type.
   - `/^def[ \t]+([A-Za-z_][\w.]*)[ \t]*\(/` -> def: scan balanced parentheses in `code` from the `(` (across lines); after the closing `)`, `/[ \t]*->[ \t]*([^\n]*?)[ \t]*:[ \t]*$/my` at that offset gives `ret`; `params` is the code between the parentheses. Unbalanced, or no `-> Ret:`, gives `header: undefined`.
   - `/^law[ \t]+([\w.]+)[ \t]*:[ \t]*$/` -> law. Its block is every following line until the next top-level line (a line whose code is blank, or starts with a space or tab, belongs to the block); trailing blank lines are not part of it. `body` is the block's code lines joined with `\n`. `text` is the original lines of the leading doc comment (the consecutive original lines right above that start with `#`), the header line (trimEnd) and the block, joined with `\n` and trimEnd'd.
   Edit packages/core/src/read-module.ts to read Bend only through `scanBend`:
   - Delete `codeOf`, `defHeaders`, and the regexes they replace. `lawsOf(lawsSource)` becomes `scanBend(lawsSource).flatMap((i) => (i.kind === "law" ? [{ name: i.name, text: i.text, body: i.body }] : []))`.
   - `unprovenLaws(lawsSource)`: from one `scanBend`, the law names with no def of the same name.
   - `importPrefixes(from: BendFile, target: string)` takes the scanned imports: `scanBend(from.source)` import items whose `resolve(dirname(from.path), path) === resolve(target)`, mapped to `alias ? \`${alias}.\` : ""`.
   - `readBindings`: `const items = scanBend(module.source)`; the def headers come from its `def` items (an item with `header: undefined` is skipped with the existing "can't read its header" reason), `localTypes` from its `type` items. `callsIn` stays (it strips strings from a law body).
   - In `toK`, the `Maybe` branch (#6): `if (inner.k === "maybe") return "has a Maybe inside a Maybe, which TS's null can't tell apart (wrap the inner one in a record)";` before returning the maybe.
   Edit packages/core/src/index.ts: export `scanBend` and `type BendItem` from "./bend-source.ts".
Verify: packages/core/src/bend-source.ts packages/core/src/read-module.ts packages/core/src/index.ts
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".

## T51 C6: one owner for generated TS text (#19, #22, #23, #24, and R3 #11, #18, #20's code)
Create packages/ts/src/generator/ts-text.ts (module doc: "The text of generated TS files: identifiers, comments, import specifiers and imports. Every emitted name, comment and import goes through here.") with:
```ts
/** Words a module binding can't be (reserved words, and the strict-mode `arguments` and `eval`). */
const RESERVED = new Set("break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static implements interface package private protected public await arguments eval".split(" "));
/** A legal module binding from any name: word characters, no leading digit, never reserved, never starting with `$` (generated names do). */
export const identifier = (raw: string): string => { const n = raw.replace(/\W/g, "_").replace(/^(?=\d)/, "_"); return RESERVED.has(n) ? `${n}_` : n; };
/** A `//` comment line; every JS line terminator in `text` is escaped, so the comment can't end early. */
export const lineComment = (text: string): string => `// ${text.replace(/\r\n|[\r\n  ]/g, (c) => JSON.stringify(c).slice(1, -1))}`;
/** A JSDoc block, indented by `indent`; `*\/` and line terminators inside a line are escaped. */
export const docComment = (lines: readonly string[], indent: string): string => ...;   // "/**", each `${indent} * ${line}`.trimEnd() with `*/` -> `*\/` and terminators escaped as in lineComment, then `${indent} */`
/** Why `path` can't be a module specifier (`#`, `?` and `%` change what Node and TS resolve), or undefined. */
export const specifierProblem = (path: string): string | undefined => (/[#?%]/.test(path) ? `the path ${JSON.stringify(path)} has #, ? or %, which change what an import resolves to; rename it` : undefined);
/** A relative import specifier from the file `from` to `to` (`./x`, `../x`, `./.hidden/x`), as TS and Bend imports spell it. */
export const relativeSpecifier = (from: string, to: string): string => ...;   // move it here from emit.ts, unchanged
/** The import lines a file's body uses: each `[name, line]` is kept when `body` mentions `name.` or `name[` or `name ` / `name)` ... ; a file with no import and no export gets `export {};`. */
export const importsUsed = (imports: readonly (readonly [string, string])[], body: string): string[] => ...;
```
   (For `importsUsed`, a name is used when `new RegExp` is NOT used: test with `body.includes(\`${name}.\`) || body.includes(\`${name}[\`) || body.includes(\`${name},\`) || body.includes(\`${name})\`) || body.includes(\`${name} \`)`; the generated names all start with `$`, so no app text matches by accident.)
Edit packages/ts/src/generator/emit.ts to write through it, and delete its own copies:
   - `RESERVED`, `exportName`, `docText`, `relativeSpecifier` move out (delete them here); `exportName(x)` -> `identifier(x)`; the bindings' doc block -> `docComment(doc, "  ")`; both header comment lines -> `lineComment(...)`.
   - Both files: build the body first, then `[...headerLines, ...importsUsed(imports, body), "", body]`, where `imports` is the file's `[name, importLine]` list (`$rt`, `$App`, `$Builders` for codecs; `$rt`, `$T`, `$Core` for bindings). The `const $core = $Core ...` line belongs to the body.
   - Codecs: after the decls, for each `t.aliases` entry `{ name, of }`: `export type B_${name} = B_${of};` and `export const ${name} = ${of};`.
Edit packages/ts/src/generator/build.ts: import `relativeSpecifier` and `specifierProblem` from "./ts-text.ts" (not emit.ts). After the config is read, before anything is written:
   `const bad = [cfg.codecs, ...cfg.modules.map((m) => m.out)].map(specifierProblem).find((x) => x !== undefined); if (bad) throw new BuildError(\`${bad} (in ${basename(configPath)}; nothing was written)\`);`
Verify: packages/ts/src/generator/ts-text.ts packages/ts/src/generator/emit.ts packages/ts/src/generator/build.ts
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".

## T52 C5: one declarations step in the type reader (#9 reader side none, #12, #13, #14, #15, #16, #17, #18, #25)
Edit packages/ts/src/generator/read-types.ts only.
1. Built-ins by declaration (#15, and the same cause for Promise, Set, Map, ReadonlyMap, WeakMap, ReadonlyArray):
   add `const builtin = async (sym: Symbol | undefined): Promise<string | undefined>` returning `sym.name` only when the symbol's declaration lives in a TypeScript default lib file (find how the TS 7 async API exposes a symbol's declarations and their source file in node_modules/typescript/dist/api/async/api.d.ts; a file name matching `/[\\/]lib\.[\w.]*\.d\.ts$/` inside the typescript package counts). Every `symName === "Date" | "Promise" | "Set" | ...` test, and the `ReadonlyArray` test, uses `await builtin(sym)` instead of `sym?.name`.
2. Number brands need a number (#16): in `numberKind`, after the intersection check, `const parts = await (t as Type & { getTypes(): Promise<readonly Type[]> }).getTypes(); if (!parts.some((p) => has(p, TypeFlags.Number))) return undefined;`.
3. The export loop follows aliases and refuses what has no Bend form (#13, #14, #17, #18). Each export `s`:
   - `if (s.name === "default") { problem("default", "a default export has no name for its Bend type", "export it by name, e.g. \`export interface Receipt\`"); continue; }`
   - `const target = s.flags & SymbolFlags.Alias ? await checker.getAliasedSymbol(s) : s;` and use `target` for the flags and the declared type (keep `s.name` as the export name).
   - `if (target.flags & SymbolFlags.Class) { problem(s.name, \`class ${s.name} instances can't cross yet\`, "use a plain object type with the same fields"); continue; }`
   - skip anything that is not a TypeAlias or Interface after that (as now).
   - A type id already in `exportNames` (#14): `aliases.push({ name: s.name, of: exportNames.get(t.id)! })` and `continue` (the first export name stays the declaration's name). Add `const aliases: { name: string; of: string }[] = [];` and return it in the TypeSet (also in the strictNullChecks early return, as `aliases: []`).
4. Container cycles reset at each named declaration (#12): in `declare`, around `await define(...)`: `const outer = [...inlineActive]; inlineActive.clear(); try { await define(...); } finally { inlineActive.clear(); for (const id of outer) inlineActive.add(id); }`.
5. The tag key (#25): `if (tagKey === undefined || !tags)`.
Verify: packages/ts/src/generator/read-types.ts
Do only this. If something does not fit, report it in one line and stop.
Report: one line. "done: <files>, verify clean", "pending: <files>", or "blocked: <exact error>".
