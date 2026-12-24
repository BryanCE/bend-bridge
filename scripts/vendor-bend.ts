// Makes packages/core/vendor/bend again from a checkout of Bend's source: `bun scripts/vendor-bend.ts <checkout>`.
// Every edit must find its exact text once, so a Bend release that moved that text stops the script.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const checkout = process.argv[2];
if (checkout === undefined) {
  console.error("usage: bun scripts/vendor-bend.ts <checkout of bend's source>");
  process.exit(1);
}
const from = (path: string): string => readFileSync(join(resolve(checkout), path), "utf8");
const OUT = resolve(import.meta.dir, "../packages/core/vendor/bend");

/** Where `text` is in `source`. Throws unless it is there exactly once. */
function placeOf(source: string, text: string): number {
  const at = source.indexOf(text);
  if (at < 0 || source.includes(text, at + 1)) throw new Error(`vendor-bend: bend.ts must have this text exactly once: ${JSON.stringify(text)}`);
  return at;
}

/** `source` without what is from `start` up to `end`. */
function without(source: string, start: string, end: string): string {
  const [first, last] = [placeOf(source, start), placeOf(source, end)];
  if (last < first) throw new Error(`vendor-bend: ${JSON.stringify(end)} comes before ${JSON.stringify(start)}`);
  return source.slice(0, first) + source.slice(last);
}

// What finds, fetches and reads files goes: bend-bridge hands `parse_book` its text, and this part looks for base.bend on import.
const IMPORTS = 'import * as fs from "node:fs";\nimport * as os from "node:os";\nimport * as path from "node:path";\nimport * as url from "node:url";\n';
const LOADER = { start: "export const BEND_DIR = ", end: "// Tele\n// ====\n" };
const upstream = from("bend2/bend.ts");
const kept = without(upstream, LOADER.start, LOADER.end);
placeOf(kept, IMPORTS);
const source = kept.replace(IMPORTS, "");
const js = new Bun.Transpiler({ loader: "ts", target: "node" }).transformSync(source);
const left = /\b(?:fs\.\w+Sync|(?:os|path|url|process)\.|import[ .(]|fetch\(|BEND_\w+|book_load|book_file)/.exec(js);
if (left) throw new Error(`vendor-bend: bend.ts still uses ${left[0]} outside the part that is cut`);

const version = /^\s*(?:export )?const VERSION\s*=\s*"([\d.]+)"/m.exec(from("bend2/main.ts"))?.[1];
const git = spawnSync("git", ["-C", resolve(checkout), "rev-parse", "HEAD"], { encoding: "utf8" });
const commit = git.stdout.trim();
if (version === undefined || git.status !== 0) throw new Error("vendor-bend: can't tell the version or the commit of that checkout");
/** The number of the line `text` starts on. */
const lineOf = (text: string): number => upstream.slice(0, placeOf(upstream, text)).split("\n").length;

const readme = `# Bend's checker

\`bend.mjs\` and \`base.bend\` are from [Bend](https://github.com/bendlang/bend) ${version}, commit
\`${commit}\`, under the Apache License 2.0 in \`LICENSE\`.
bend-bridge's proof search checks its guesses with them. The \`bend\` you installed still decides what is proven.

- \`base.bend\` is Bend's \`bend2/base.bend\`, unchanged.
- \`bend.mjs\` is Bend's \`bend2/bend.ts\` with its types and comments removed, so Node can run it, and without two parts:
  - lines ${lineOf(IMPORTS)} to ${lineOf(IMPORTS) + 3}: the imports of \`node:fs\`, \`node:os\`, \`node:path\` and \`node:url\`
  - lines ${lineOf(LOADER.start)} to ${lineOf(LOADER.end) - 1}: from \`BEND_DIR\` to \`book_load\`, which find, download and read files. bend-bridge gives
    \`parse_book\` the text itself. This part also looked for \`base.bend\` on import, which stopped a bundled program.
- \`bend.d.mts\` is bend-bridge's own: the types of what it uses.

Make these files again with \`bun scripts/vendor-bend.ts <checkout of bend's source>\`. It stops when Bend's source no longer has the text it cuts.
`;
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "bend.mjs"), `// Bend ${version}'s checker, made from its bend2/bend.ts by scripts/vendor-bend.ts. Do not edit. See README.md for what changed.\n${js}`);
writeFileSync(join(OUT, "base.bend"), from("bend2/base.bend"));
writeFileSync(join(OUT, "LICENSE"), from("LICENSE"));
writeFileSync(join(OUT, "README.md"), readme);
