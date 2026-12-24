// What `bend-ts` loads before it knows whether there is anything to do. Each module costs a few questions of the disk, so the
// TypeScript API, the translation, the search and the checker are loaded only once something changed.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { PKG, REPO } from "./helpers.ts";

const CORE = join(REPO, "packages", "core");
const CORE_NAME = "@bend-bridge/core";
const entries = (JSON.parse(readFileSync(join(CORE, "package.json"), "utf8")) as { readonly exports: Readonly<Record<string, string | { readonly types: string; readonly default: string }>> }).exports;

/** The modules a source file loads with it. An `import type` loads none; an `import()` loads later. An import of only types in braces loads its module all the same. */
const importsOf = (source: string): readonly string[] =>
  [...source.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^;"']*?\bfrom\s+)?"([^"]+)"/gm)].flatMap((m) => m[1] ?? []);

/** The source of what core's package.json exports as `name`. */
function coreSource(name: string): string {
  const entry = entries[`.${name.slice(CORE_NAME.length)}`];
  if (entry === undefined || typeof entry === "string") throw new Error(`${CORE_NAME} doesn't export ${name} as a module`);
  expect(entry.types).toBe(entry.default.replace(/\.js$/, ".d.ts"));
  return join(CORE, entry.default.replace(/^\.\/dist\//, "src/").replace(/\.js$/, ".ts"));
}

/** Every file of this repo that loading `first` loads, by its path in the repo, and every other package. */
function loadedWith(first: string): readonly string[] {
  const found = new Set<string>();
  const visit = (file: string): void => {
    const path = relative(REPO, file).replaceAll("\\", "/");
    if (found.has(path)) return;
    found.add(path);
    for (const name of importsOf(readFileSync(file, "utf8"))) {
      if (name.startsWith(".")) visit(resolve(dirname(file), name));
      else if (name === CORE_NAME || name.startsWith(`${CORE_NAME}/`)) visit(coreSource(name));
      else if (!name.startsWith("node:")) found.add(name);
    }
  };
  visit(join(PKG, "src", first));
  return [...found];
}

/** What only a build with something to do needs: core's main entry, its translation, search and checker, and the steps with the reading of TypeScript. */
const ONLY_TO_BUILD = /^packages\/core\/src\/(index|lower|search|checker|emit-|find-proof|run-host|run\/|compiler\/|mutate)|^packages\/ts\/src\/(runtime\/|generator\/(run-build|read|ts-project|translation|prove|checks|compile|emit|weak-laws|report)\b)/;

describe("starting bend-ts", () => {
  test.each(["bin.ts", "cli.ts"])("%s loads nothing that only a build with something to do needs, and no other package", (first) => {
    const loaded = loadedWith(first);
    expect(loaded.filter((f) => ONLY_TO_BUILD.test(f) || !f.startsWith("packages/"))).toEqual([]);
  });

  test("the walk goes into core, and finds all of it behind the steps", () => {
    const start = loadedWith("cli.ts");
    for (const f of ["packages/ts/src/generator/build.ts", "packages/core/src/host.ts", "packages/core/src/node-files.ts"]) expect(start).toContain(f);
    const steps = loadedWith(join("generator", "run-build.ts"));
    for (const f of ["index", "lower-host", "find-proof", "checker/loaded-checker"]) expect(steps).toContain(`packages/core/src/${f}.ts`);
    expect(loadedWith(join("generator", "read-app.ts")).some((name) => name === "typescript" || name.startsWith("typescript/"))).toBe(true);
  });
});
