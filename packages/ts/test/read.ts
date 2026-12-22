// Reads a fixture's types, functions and laws the way a build does: in one TS session over its project.
import { appendFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { bendBaseNames, declsByName, lowerFunctions, type HostFn, type TypeSet } from "@bend-bridge/core";
import { readFunctions, type Frontend } from "../src/generator/read-functions.ts";
import { readTypes } from "../src/generator/read-types.ts";
import { proveEntries } from "../src/generator/select.ts";
import { withProject } from "../src/generator/ts-project.ts";
import { BEND, WORK, workCopy } from "./helpers.ts";

/** The type set of `typesFile`, read with the TypeScript bend-ts imports. */
export const typesOf = (typesFile: string, baseNames: Set<string>): Promise<TypeSet> =>
  withProject(typesFile, undefined, async (project) => (await readTypes(project, typesFile, baseNames)).finish());

/** The functions and laws of the project in `dir`, read as a build with these "prove" patterns reads them. */
export const readProject = (dir: string, prove: readonly string[] = []): Promise<Frontend> => {
  const types = join(dir, "src", "types.ts");
  const selection = proveEntries(prove, dir);
  if ("problem" in selection) throw new Error(selection.problem);
  return withProject(types, undefined, async (project) => {
    const reading = await readTypes(project, types, bendBaseNames(BEND, dir));
    return readFunctions(project, reading.kOf, reading.decls, "@bend-bridge/ts", (f) => relative(dir, f).replace(/\\/g, "/"), selection.entries);
  });
};

/** A test file's own source in the example: src/<file>.ts, the imports above its functions, and types added to the example's. */
export type Fixture = {
  readonly file: string;
  readonly imports: string;
  readonly types?: string;
};

/** The example with these functions, all tagged, as the fixture's source, and these laws beside it, read as a build reads it. */
export const read = (fixture: Fixture, name: string, functions: string, laws = ""): Promise<Frontend> => {
  const dir = workCopy(name);
  if (fixture.types) appendFileSync(join(dir, "src", "types.ts"), fixture.types);
  writeFileSync(join(dir, "src", `${fixture.file}.ts`), fixture.imports + functions.replace(/^export /gm, "/** @bend-ts */\nexport "));
  if (laws) writeFileSync(join(dir, "src", `${fixture.file}.laws.ts`), laws);
  return readProject(dir);
};

/** What core lowers `fns` to, with the types of the copy `name` that {@link read} read them from. */
export const lowered = async (name: string, fns: readonly HostFn[]): Promise<ReturnType<typeof lowerFunctions>> =>
  lowerFunctions(fns, declsByName(await typesOf(join(WORK, name, "src", "types.ts"), new Set())), (id) => id.replace(/.*#/, ""));

/** Host IR as plain data, without where each part is. */
export const plain = (x: unknown): unknown => {
  if (x instanceof Map) return plain(Object.fromEntries(x));
  if (Array.isArray(x)) return x.map(plain);
  return x && typeof x === "object" ? Object.fromEntries(Object.entries(x).filter(([key]) => key !== "at").map(([key, inner]) => [key, plain(inner)])) : x;
};
