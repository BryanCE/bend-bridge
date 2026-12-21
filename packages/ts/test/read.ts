// Reads a fixture's types the way a build does: in one TS session over its project.
import type { TypeSet } from "@bend-bridge/core";
import { readTypes } from "../src/generator/read-types.ts";
import { withProject } from "../src/generator/ts-project.ts";

/** The type set of `typesFile`, read with the TypeScript bend-ts imports. */
export const typesOf = (typesFile: string, baseNames: Set<string>): Promise<TypeSet> =>
  withProject(typesFile, undefined, async (project) => (await readTypes(project, typesFile, baseNames)).types);
