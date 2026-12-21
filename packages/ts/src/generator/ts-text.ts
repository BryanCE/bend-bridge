/**
 * The text of generated TS files: identifiers, comments, import specifiers and imports. Every emitted name, comment and import goes through here.
 *
 * @module
 */
import { dirname, relative } from "node:path";

/** Words a module binding can't be (reserved words, and the strict-mode `arguments` and `eval`). */
const RESERVED = new Set("break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static implements interface package private protected public await arguments eval".split(" "));
/** A legal module binding from any name: word characters, no leading digit, never reserved, never starting with `$` (generated names do). */
export const identifier = (raw: string): string => { const n = raw.replace(/\W/g, "_").replace(/^(?=\d)/, "_"); return RESERVED.has(n) ? `${n}_` : n; };
/** Every JS line terminator written as its escape, so text can sit inside a comment (JSON.stringify leaves U+2028 and U+2029 as they are). */
const LINE_ENDS: Readonly<Record<string, string>> = { "\r\n": "\\r\\n", "\r": "\\r", "\n": "\\n", "\u2028": "\\u2028", "\u2029": "\\u2029" };
const escapeLineEnds = (text: string): string => text.replace(/\r\n|[\r\n\u2028\u2029]/g, (c) => LINE_ENDS[c] ?? c);
/** A `//` comment line; every JS line terminator in `text` is escaped, so the comment can't end early. */
export const lineComment = (text: string): string => `// ${escapeLineEnds(text)}`;
/** A JSDoc block, indented by `indent`; `*\/` and line terminators inside a line are escaped. */
export const docComment = (lines: readonly string[], indent: string): string =>
  ["/**", ...lines.map((line) => `${indent} * ${escapeLineEnds(line.replace(/\*\//g, "*\\/"))}`.trimEnd()), `${indent} */`].join("\n");
/** Why `path` can't be a module specifier (`#`, `?` and `%` change what Node and TS resolve), or undefined. */
export const specifierProblem = (path: string): string | undefined => (/[#?%]/.test(path) ? `the path ${JSON.stringify(path)} has #, ? or %, which change what an import resolves to; rename it` : undefined);
/** A relative import specifier from the file `from` to `to` (`./x`, `../x`, `./.hidden/x`), as TS and Bend imports spell it. */
export const relativeSpecifier = (from: string, to: string): string => {
  const r = relative(dirname(from), to).replace(/\\/g, "/");
  return /^\.\.?\//.test(r) ? r : `./${r}`;
};
/** The import lines a file's body uses; unused imports are dropped, and empty modules get `export {};`. */
export const importsUsed = (imports: readonly (readonly [string, string])[], body: string): string[] => {
  const used = imports.filter(([name]) => body.includes(`${name}.`) || body.includes(`${name}[`) || body.includes(`${name},`) || body.includes(`${name})`) || body.includes(`${name} `)).map(([, line]) => line);
  return used.length || /\b(?:export|import)\b/.test(body) ? used : ["export {};"];
};
