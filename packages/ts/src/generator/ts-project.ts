/**
 * One session with the app's TypeScript (TS 7's native API, `typescript/async`): the program and
 * checker every reader of the app shares, so type ids and symbols agree between the type reader
 * and the translator.
 *
 * @module
 */
import { API, flattenDiagnosticMessage } from "typescript/async";
import type { Checker, Program } from "typescript/async";
import { dirname } from "node:path";
import type { Problem } from "@bend-bridge/core";

/** A source file of the program. */
export type SourceFile = NonNullable<Awaited<ReturnType<Program["getSourceFile"]>>>;

/** The app's TypeScript project, open for reading. */
export type TsProject = {
  readonly checker: Checker;
  readonly program: Program;
  /** Whether a source file is one of TypeScript's own lib files (where Date, Map and the rest are declared). */
  readonly isLib: Program["isSourceFileDefaultLibrary"];
  /** The app's own sources: in the program, outside node_modules, not declaration files. */
  readonly appFiles: readonly SourceFile[];
};

/**
 * Open a TS project, run `read` on it, and close it.
 * @param at a source file, for the project whose tsconfig contains it, or a tsconfig.json, for its own
 * @param tsc the TypeScript binary to read with (`projectTsc`); default: the one next to the typescript package bend-ts imports
 */
export async function withProject<R>(at: string, tsc: string | undefined, read: (project: TsProject) => Promise<R>): Promise<R> {
  const api = new API({ cwd: dirname(at), tsserverPath: tsc });
  try {
    const isConfig = at.endsWith(".json");
    const snapshot = await api.createSnapshot(isConfig ? { openProjects: [at] } : { openFiles: [at] });
    const project = isConfig ? snapshot.getConfiguredProject(at) : await snapshot.getDefaultProjectForFile(at);
    if (!project) throw new Error(isConfig ? `bend-ts: ${at} isn't a TS project` : `bend-ts: no TS project contains ${at}`);
    const program = project.program;
    const appFiles: SourceFile[] = [];
    for (const name of await program.getSourceFileNames()) {
      if (/[\\/]node_modules[\\/]/.test(name) || /\.d\.[cm]?ts$/.test(name)) continue;
      const sf = await program.getSourceFile(name);
      if (sf && !(await program.isSourceFileDefaultLibrary(sf))) appFiles.push(sf);
    }
    return await read({ checker: project.checker, program, isLib: (f) => program.isSourceFileDefaultLibrary(f), appFiles });
  } finally {
    await api.close();
  }
}

/**
 * TypeScript's own errors in `files`, each as a problem: the syntax errors, and the type errors of every file that has none of those.
 * @param show a file's path as messages show it
 */
export async function errorsIn({ program }: TsProject, files: Iterable<string>, show: (file: string) => string): Promise<readonly Problem[]> {
  const asked = [...new Set(files)];
  // Asked about no file, TypeScript answers for every one.
  if (!asked.length) return [];
  const syntax = await program.getSyntacticDiagnostics(asked);
  const broken = new Set<string | undefined>(syntax.map((d) => d.fileName));
  const parsed = asked.filter((file) => !broken.has(file));
  const types = parsed.length ? [...(await program.getBindDiagnostics(parsed)), ...(await program.getSemanticDiagnostics(parsed))] : [];
  const problems = new Map<string, Problem>();
  for (const d of [...syntax, ...types]) {
    const where = `${d.fileName === undefined ? "tsconfig" : show(d.fileName)}${d.startPosition ? `:${d.startPosition.line + 1}` : ""}`;
    const problem = flattenDiagnosticMessage(d, "\n").replace(/\s*\n\s*/g, " ");
    problems.set(`${where} ${problem}`, { where, problem, fix: "fix the TypeScript error and rebuild" });
  }
  return [...problems.values()];
}
