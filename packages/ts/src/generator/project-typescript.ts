/**
 * The app's own TypeScript: bend-ts reads the app's types with the compiler the app builds with,
 * found from the app's project, so it works the same from the compiled bend-ts binary.
 *
 * @module
 */
import { existsSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

/** Why `bend-ts build` can't start when the app's project has no TypeScript. */
export const NO_TYPESCRIPT = "`bend-ts build` needs TypeScript 7.1 or newer in your project: npm i -D typescript@^7.1";

/** The text of a source file, decoded as TypeScript does: UTF-16 where it starts with that byte order mark, else UTF-8. */
const decoded = (bytes: Uint8Array): string => {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(encoding).decode(bytes);
};

/** Each of the source files `names`, in order, with its text. */
export const readSources = (names: readonly string[]): Promise<readonly { readonly fileName: string; readonly text: string }[]> =>
  Promise.all(names.map(async (fileName) => ({ fileName, text: decoded(await readFile(fileName)) })));

/** The `node_modules` folders Node looks in for a package imported from `dir`, nearest first. */
function packageFolders(dir: string): readonly string[] {
  const folders: string[] = [];
  for (let d = dir, prev = ""; d !== prev; prev = d, d = dirname(d)) if (basename(d) !== "node_modules") folders.push(join(d, "node_modules"));
  return folders;
}

/** The first of `folders` that holds the package `name`, as that package's own folder. */
const packageIn = (folders: readonly string[], name: string): string | undefined => folders.map((f) => join(f, name)).find((p) => existsSync(join(p, "package.json")));

/** The TypeScript compiler binary of the project that holds `file`, with the `node_modules` folder that has it, or why that project has none: the folders looked in, or the TypeScript found with no compiler bend-ts can run. */
export function projectTsc(file: string): { readonly tsc: string; readonly packages: string } | { readonly missing: string } {
  const folders = packageFolders(dirname(file));
  const ts = packageIn(folders, "typescript");
  if (ts === undefined) return { missing: ["  typescript isn't in any of:", ...folders.map((f) => `    ${f}`)].join("\n") };
  // Package managers link typescript; its platform package sits beside the real directory.
  const target = `${process.platform}-${process.arch}`;
  const platform = packageIn(packageFolders(realpathSync.native(ts)), `@typescript/typescript-${target}`);
  const exe = platform && join(platform, "lib", process.platform === "win32" ? "tsc.exe" : "tsc");
  return exe && existsSync(exe) ? { tsc: exe, packages: dirname(ts) } : { missing: `  the TypeScript in ${ts} has no native compiler for ${target}` };
}
