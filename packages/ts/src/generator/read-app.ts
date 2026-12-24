/**
 * The read step: the app's types, functions and laws, from one session of its TypeScript. The one step that needs the `typescript`
 * package, so a build loads this module only when it has something to read.
 *
 * @module
 */
import { basename, join } from "node:path";
import type { Files, TypeSet } from "@bend-bridge/core";
import { BuildError, stopAt } from "./build-error.ts";
import type { Plan } from "./plan.ts";
import { isAskedFor, readFunctions, TARGET_TAG, type Frontend } from "./read-functions.ts";
import { readTypes } from "./read-types.ts";
import { errorsIn, withProject } from "./ts-project.ts";

/** What a build reads from the app's TypeScript. */
export type AppReading = {
  readonly types: TypeSet;
  readonly frontend: Frontend;
  /** Every app file the types, functions and laws depend on. */
  readonly sources: readonly string[];
  /** What TypeScript read to say so: the config it used, when there is one, every file of the program, and the text of the app's own. */
  readonly program: { readonly config: string | undefined; readonly files: readonly string[]; readonly texts: ReadonlyMap<string, string> };
};

/** What reading the app needs. `baseNames`, the names Bend's Base uses, may still be on its way while TypeScript opens. */
export type AppToRead = { readonly files: Files; readonly plan: Plan; readonly tsc: string; readonly runtime: string; readonly baseNames: Promise<ReadonlySet<string>> };

/**
 * The app's selected functions (tagged `@bend-ts`, or in a file `prove` lists), its laws, and its types: those the types file
 * exports and those the functions and laws mention. Read in one session of the TS project that holds the types file, or without
 * one, of the tsconfig.json beside the config. With `strict`, throws {@link BuildError} at TypeScript's own errors in the files this
 * reads, as what is read relies on the checker's types: before anything is read, and again for the files of the helpers, which only reading finds.
 */
export async function readApp({ files, plan, tsc, runtime, baseNames }: AppToRead, { strict }: { readonly strict: boolean }): Promise<AppReading> {
  const { root, typesFile, prove, show } = plan;
  const tsconfig = join(root, "tsconfig.json");
  if (typesFile === undefined && files.read(tsconfig) === undefined) throw new BuildError(`there is no tsconfig.json in ${root}, so bend-ts can't tell which files are your project's (nothing was written)`);
  return withProject(typesFile ?? tsconfig, tsc, async (project) => {
    const stopAtErrors = async (names: readonly string[]): Promise<void> => {
      if (!strict) return;
      stopAt(await errorsIn(project, names, show), (n) => `TypeScript reports ${n} error(s) in the files bend-ts reads`);
    };
    await stopAtErrors([...(typesFile === undefined ? [] : [typesFile]), ...project.appFiles.filter((f) => isAskedFor(f, prove)).map((f) => f.fileName)]);
    const reading = await readTypes(project, typesFile, new Set(await baseNames));
    const frontend = await readFunctions(project, reading.kOf, reading.decls, runtime, show, prove);
    await stopAtErrors(frontend.helpers.map(({ file }) => file));
    const types = reading.finish();
    const sources = await reading.filesBehind([...frontend.targets.map(({ file, declared }) => ({ file, name: declared })), ...frontend.lawExports]);
    const { configFilePath } = project.program.getCompilerOptions();
    return {
      types,
      frontend,
      sources,
      program: {
        config: typeof configFilePath === "string" ? configFilePath : undefined,
        files: await project.program.getSourceFileNames(),
        texts: new Map(project.appFiles.map((f) => [f.fileName, f.text])),
      },
    };
  });
}

/** Stop at what the reading refused, and at an app that selects nothing. Throws {@link BuildError}. */
export function stopAtProblems({ types, frontend }: AppReading, { configPath, typesFile }: Plan): void {
  stopAt(types.problems, (n) => `${n} type(s) can't cross into Bend`);
  stopAt(frontend.problems, (n) => `${n} problem(s) in the functions and laws to translate`);
  if (typesFile === undefined && !frontend.targets.length)
    throw new BuildError("there is nothing to prove: no function is selected (nothing was written)", `  select a function in one of these ways:\n    put @${TARGET_TAG} in the doc comment above an exported function\n    list its file in ${basename(configPath)}, e.g. { "prove": ["src/payments.ts"] }, to select every function it exports`);
}

/** The lines a build says before it reads the app, and of the functions it found selected. */
export const readingLine = ({ typesFile, show }: Plan): string => `[1] reading TS from ${typesFile === undefined ? "your project" : show(typesFile)}: your types, @${TARGET_TAG} functions and laws`;
export const selectedLines = ({ targets }: Pick<Frontend, "targets">): readonly string[] => targets.map((t) => `    @${TARGET_TAG}: ${t.id}`);
