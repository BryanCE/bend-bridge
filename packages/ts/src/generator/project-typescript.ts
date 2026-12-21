/**
 * The app's own TypeScript: bend-ts reads the app's types with the compiler the app builds with,
 * found from the app's project, so it works the same from the compiled bend-ts binary.
 *
 * @module
 */
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** Why `bend-ts build` can't start when the app's project has no TypeScript. */
export const NO_TYPESCRIPT = "`bend-ts build` needs TypeScript 7.1 or newer in your project: npm i -D typescript@^7.1";

/** The nearest `node_modules/<name>` at or above `dir`, found the way Node finds packages. */
function findPackage(dir: string, name: string): string | undefined {
  for (let d = dir, prev = ""; d !== prev; prev = d, d = dirname(d)) {
    if (basename(d) === "node_modules") continue;
    const candidate = join(d, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return candidate;
  }
  return undefined;
}

/** The TypeScript compiler binary of the project that holds `file`, or undefined when that project has no TypeScript. */
export function projectTsc(file: string): string | undefined {
  const ts = findPackage(dirname(file), "typescript");
  // Package managers link typescript; its platform package sits beside the real directory.
  const platform = ts && findPackage(realpathSync(ts), `@typescript/typescript-${process.platform}-${process.arch}`);
  const exe = platform && join(platform, "lib", process.platform === "win32" ? "tsc.exe" : "tsc");
  return exe && existsSync(exe) ? exe : undefined;
}
