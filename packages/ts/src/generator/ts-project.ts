/**
 * One session with the app's TypeScript (TS 7's native API, `typescript/async`): the program and
 * checker every reader of the app shares, so type ids and symbols agree between the type reader
 * and the translator.
 *
 * @module
 */
import { API, flattenDiagnosticMessage } from "typescript/async";
import type { NodeHandle, Program } from "typescript/async";
import type { Node } from "typescript/ast";
import type { FileSystemCallbacks } from "typescript/fs";
import { dirname } from "node:path";
import type { Problem } from "@bend-bridge/core";
import { type Facts, factsOf } from "./facts.ts";
import { readSources } from "./project-typescript.ts";

/** A source file of the program, parsed. */
export type SourceFile = NonNullable<Awaited<ReturnType<Program["getSourceFile"]>>>;

/** One of the app's own sources, as text. */
export type AppFile = Pick<SourceFile, "text"> & { readonly fileName: string };

/** The app's TypeScript project, open for reading. */
export type TsProject = {
  readonly checker: Facts;
  readonly program: Program;
  /** The app's own sources: in the program, outside node_modules, not declaration files. */
  readonly appFiles: readonly AppFile[];
  /** Whether `name` is one of {@link appFiles}. */
  readonly isAppFile: (name: string) => boolean;
  /** Whether a declaration is in one of TypeScript's own lib files (where Date, Map and the rest are declared). */
  readonly isInLib: (declaration: NodeHandle) => Promise<boolean>;
  /** The node a declaration is, where one of {@link appFiles} has it. */
  readonly inApp: (declaration: NodeHandle | undefined) => Promise<Node | undefined>;
  /** The node a declaration is, where the developer keeps its file in the app, a declaration file included: not TypeScript's own, nor an installed package's. */
  readonly inOwnFile: (declaration: NodeHandle) => Promise<Node | undefined>;
  /** The node a declaration is, where a package has its file: not TypeScript's own, nor one the developer keeps in the app. */
  readonly inPackage: (declaration: NodeHandle) => Promise<Node | undefined>;
  /** These files, parsed, in the order given. TypeScript sends a whole file for each, so ask only for those whose text says they matter. */
  readonly parsed: (files: readonly AppFile[]) => Promise<readonly SourceFile[]>;
  /** A file the project doesn't have, parsed from its text alone. */
  readonly parsedAlone: (file: AppFile) => Promise<SourceFile>;
};

/** Whether the file at `path` is in an installed package. */
const isInstalled = (path: string): boolean => /[\\/]node_modules[\\/]/.test(path);

/** Whether the program's file `name`, a path of it too, is one of the app's own sources. TypeScript's lib files are declaration files. */
const isAppSource = (name: string): boolean => !isInstalled(name) && !/\.d\.[cm]?ts$/.test(name);

/** Which of the program's files a declaration is in. A declaration's node comes with its whole file, and TypeScript's own are large, so its path is asked about first. */
const placesIn = (program: Program, isAppFile: TsProject["isAppFile"]): Pick<TsProject, "isInLib" | "inApp" | "inOwnFile" | "inPackage"> => {
  const fetched = new Map<string, Promise<Node | undefined>>();
  /** The node `declaration` is. The first one asked for in a file fetches it, and the others wait for that: TypeScript's client would fetch it for each. */
  const nodeOf = async (declaration: NodeHandle): Promise<Node | undefined> => {
    const first = fetched.get(declaration.path);
    const node = first ? first.then(() => declaration.resolve()) : declaration.resolve();
    if (!first) fetched.set(declaration.path, node);
    return node;
  };
  const isInLib: TsProject["isInLib"] = async ({ path }) => (await program.getSourceFileMetadataByPath(path))?.isDefaultLibrary ?? false;
  const inApp: TsProject["inApp"] = async (declaration) => {
    const node = declaration && isAppSource(declaration.path) ? await nodeOf(declaration) : undefined;
    return node && isAppFile(node.getSourceFile().fileName) ? node : undefined;
  };
  return {
    isInLib,
    inApp,
    inOwnFile: async (declaration) => {
      const own = await inApp(declaration);
      if (own || isInstalled(declaration.path)) return own;
      const file = await program.getSourceFileMetadataByPath(declaration.path);
      return file?.isDefaultLibrary || file?.isFromExternalLibrary ? undefined : nodeOf(declaration);
    },
    inPackage: async (declaration) => {
      const file = await program.getSourceFileMetadataByPath(declaration.path);
      return file && !file.isDefaultLibrary && (file.isFromExternalLibrary || isInstalled(declaration.path)) ? nodeOf(declaration) : undefined;
    },
  };
};

/**
 * Open a TS project, run `read` on it, and close it.
 * @param at a source file, for the project whose tsconfig contains it, or a tsconfig.json, for its own
 * @param tsc the TypeScript binary to read with (`projectTsc`); default: the one next to the typescript package bend-ts imports
 * @param fs what TypeScript asks about the disk (`askedOf`); default: nothing, it asks the disk itself
 */
export async function withProject<R>(at: string, tsc: string | undefined, read: (project: TsProject) => Promise<R>, fs?: FileSystemCallbacks): Promise<R> {
  const api = new API({ cwd: dirname(at), tsserverPath: tsc, fs });
  try {
    const isConfig = at.endsWith(".json");
    const snapshot = await api.createSnapshot(isConfig ? { openProjects: [at] } : { openFiles: [at] });
    const project = isConfig ? snapshot.getConfiguredProject(at) : await snapshot.getDefaultProjectForFile(at);
    if (!project) throw new Error(isConfig ? `bend-ts: ${at} isn't a TS project` : `bend-ts: no TS project contains ${at}`);
    const program = project.program;
    const appFiles = await readSources((await program.getSourceFileNames()).filter(isAppSource));
    const names = new Set(appFiles.map((f) => f.fileName));
    const isAppFile = (name: string): boolean => names.has(name);
    return await read({
      checker: factsOf(project.checker),
      program,
      appFiles,
      isAppFile,
      ...placesIn(program, isAppFile),
      parsed: async (files) => (await Promise.all(files.map(({ fileName }) => program.getSourceFile(fileName)))).filter((file) => file !== undefined),
      parsedAlone: async ({ fileName, text }) => (await api.createSourceFile(fileName, text)).sourceFile,
    });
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
  const [syntax, binding, types] = await Promise.all([program.getSyntacticDiagnostics(asked), program.getBindDiagnostics(asked), program.getSemanticDiagnostics(asked)]);
  const broken = new Set<string | undefined>(syntax.map((d) => d.fileName));
  const problems = new Map<string, Problem>();
  for (const d of [...syntax, ...[...binding, ...types].filter((d) => !broken.has(d.fileName))]) {
    const where = `${d.fileName === undefined ? "tsconfig" : show(d.fileName)}${d.startPosition ? `:${d.startPosition.line + 1}` : ""}`;
    const problem = flattenDiagnosticMessage(d, "\n").replace(/\s*\n\s*/g, " ");
    problems.set(`${where} ${problem}`, { where, problem, fix: "fix the TypeScript error and rebuild" });
  }
  return [...problems.values()];
}
