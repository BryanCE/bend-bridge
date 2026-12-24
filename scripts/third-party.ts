// The code of others that is compiled into the bend-ts binaries, one row each. `scripts/licenses.ts` writes the licences of all
// rows into every platform package, and `scripts/pack.ts` checks them, and that a binary holds nothing without a row.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { VENDORED_BEND_VERSION } from "../packages/core/src/checker/version.ts";

const ROOT = resolve(import.meta.dir, "..");
const TYPESCRIPT = "node_modules/typescript";
const JSONRPC = `${TYPESCRIPT}/vendor/vscode-jsonrpc`;

const textAt = (path: string): string => readFileSync(join(ROOT, path), "utf8").replaceAll("\r\n", "\n");
const versionIn = (folder: string): string => (JSON.parse(textAt(`${folder}/package.json`)) as { readonly version: string }).version;

/** The Bun that compiles the binaries we publish. */
function releaseBun(): string {
  const versions = new Set([...textAt(".github/workflows/release.yml").matchAll(/bun-version: (\S+)/g)].map(([, version]) => version));
  const [version, other] = versions;
  if (version === undefined || other !== undefined) throw new Error("third-party: .github/workflows/release.yml must name one bun-version");
  return version;
}
export const BUN_VERSION = releaseBun();

/** Where Bun's licence is kept, from the repo: no installed package has it. */
export const BUN_LICENSE = `scripts/licenses/bun-${BUN_VERSION}/LICENSE.md`;

/** Bend's licence in core, from core's folder. */
export const BEND_LICENSE = "vendor/bend/LICENSE";

type ThirdParty = {
  /** The name of its folder in node_modules or vendor, by which a binary's list of modules has it. */
  readonly name: string;
  readonly about: string;
  readonly version: string;
  /** As its own files state it. */
  readonly license: string;
  /** Its licence files, from the repo. */
  readonly files: readonly string[];
  /** What those files ask for beyond being shipped, in their own words. */
  readonly quotes?: readonly string[];
  readonly note?: string;
};

export const THIRD_PARTY: readonly ThirdParty[] = [
  {
    name: "bend", about: "[Bend](https://github.com/bendlang/bend)'s checker and its Base library", version: VENDORED_BEND_VERSION, license: "Apache-2.0",
    files: [`packages/core/${BEND_LICENSE}`],
    note: "The checker is a changed copy. `vendor/bend/README.md` in [`@bend-bridge/core`](https://www.npmjs.com/package/@bend-bridge/core) says what changed.",
  },
  {
    name: "typescript", about: "[TypeScript](https://github.com/microsoft/TypeScript)'s API", version: versionIn(TYPESCRIPT), license: "Apache-2.0",
    files: [`${TYPESCRIPT}/LICENSE`, `${TYPESCRIPT}/NOTICE.txt`],
  },
  { name: "vscode-jsonrpc", about: "[vscode-jsonrpc](https://github.com/microsoft/vscode-languageserver-node), which TypeScript holds", version: versionIn(JSONRPC), license: "MIT", files: [`${JSONRPC}/License.txt`] },
  {
    name: "bun", about: "[Bun](https://github.com/oven-sh/bun)'s runtime", version: BUN_VERSION, license: "MIT, and others for the parts its file lists",
    files: [BUN_LICENSE],
    quotes: [
      "Bun statically links JavaScriptCore (and WebKit) which is LGPL-2 licensed.",
      "If you statically link against an LGPL’d library, you must also provide your application in an object (not necessarily source) format, so that a user has the opportunity to modify the library and relink the application.",
    ],
    note: "The same file says where WebKit's source is and how to build Bun with a changed one. The source of `bend-ts`, and `scripts/compile.ts`, which compiles it with the Bun that is installed, are in [bend-bridge](https://github.com/BryanCE/bend-bridge).",
  },
];

/** What the license field of a package that holds Bend's or TypeScript's code says. Bun's file lists more, for parts of the runtime. */
export const LICENSES = "MIT AND Apache-2.0";

/** The folder of a platform package that has every row's licence files, each row's in a folder of its name. */
export const LICENSES_FOLDER = "licenses";

const pathOf = ({ name }: ThirdParty, file: string): string => `${name}/${basename(file)}`;

/** The part of the list that a row with more to say has under its name. */
function sectionOf({ name, quotes = [], note }: ThirdParty): string {
  const said = quotes.length ? [`Its licence file says:`, quotes.map((quote) => `> ${quote}`).join("\n>\n")] : [];
  const parts = [...said, ...(note === undefined ? [] : [note])];
  return parts.length ? `\n${[`## ${name}`, ...parts].join("\n\n")}\n` : "";
}

const readme = (): string => `# Code of others in \`bend-ts\`

\`bend-ts\` is bend-bridge's own code, under the MIT License in \`../LICENSE\`, compiled together with this:

| What | Version | License | Files |
|---|---|---|---|
${THIRD_PARTY.map((row) => `| ${row.about} | ${row.version} | ${row.license} | ${row.files.map((file) => `\`${pathOf(row, file)}\``).join(", ")} |`).join("\n")}
${THIRD_PARTY.map(sectionOf).join("")}`;

/** The licence files of a row, by their paths in the licence folder. */
function filesOf(row: ThirdParty): readonly (readonly [path: string, text: string])[] {
  const files = row.files.map((file) => {
    if (!existsSync(join(ROOT, file))) throw new Error(`third-party: ${file} is missing: run bun scripts/licenses.ts`);
    return [pathOf(row, file), textAt(file)] as const;
  });
  const gone = row.quotes?.find((quote) => !files.some(([, text]) => text.includes(quote)));
  if (gone !== undefined) throw new Error(`third-party: the licence of ${row.name} no longer says: ${gone}`);
  return files;
}

/** Every file of a platform package's licence folder, by its path in the package. */
export const platformLicenses = (): ReadonlyMap<string, string> =>
  new Map([["README.md", readme()] as const, ...THIRD_PARTY.flatMap(filesOf)].map(([path, text]) => [`${LICENSES_FOLDER}/${path}`, text]));

/** The folders of the platform packages, from the repo. */
export const platformFolders = (): readonly string[] => readdirSync(join(ROOT, "packages")).filter((dir) => dir.startsWith("ts-")).map((dir) => `packages/${dir}`);

/** What is wrong with the code of others in the binary at `path`, whose list of modules names each package by its folder. */
export function bundleProblems(path: string): readonly string[] {
  const modules = [...readFileSync(path, "latin1").matchAll(/\$bunfs\/(?:(?!\$bunfs)[\w.+@/-])+/g)].map(([module]) => module);
  const names = new Set(modules.flatMap((module) => [...module.matchAll(/\/(?:node_modules|vendor)\/((?:@[\w.-]+\/)?\w[\w.-]*)(?=\/)/g)].flatMap(([, name]) => name ?? [])));
  // Every binary has TypeScript, so without it the list wasn't read, and what it lacks says nothing.
  if (!names.has("typescript")) return ["can't read the list of modules in bend-ts: it doesn't have typescript"];
  return [...names].filter((name) => !THIRD_PARTY.some((row) => row.name === name)).map((name) => `bend-ts holds code of ${name}, which has no row in scripts/third-party.ts`);
}
