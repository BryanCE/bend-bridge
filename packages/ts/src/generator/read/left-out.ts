/**
 * What the developer means to have proven in the files that tsconfig.json leaves out of the project: TypeScript never opens one, so
 * nothing else would say that its functions or its laws aren't read.
 *
 * @module
 */
import { basename } from "node:path";
import type { Node } from "typescript/ast";
import type { Problem } from "@bend-bridge/core";
import type { Disk, Files } from "@bend-bridge/core/host";
import { sourcesOf } from "../files-under.ts";
import type { Plan } from "../plan.ts";
import { isLawsFile, listed } from "../select.ts";
import type { AppFile, SourceFile, TsProject } from "../ts-project.ts";
import { type LawSource, lawTakenIn } from "./law-calls.ts";
import { isTagged, placeAt, strayTags } from "./syntax.ts";

/** Where the files are: what a folder and a file hold, and which paths are one file. */
type Place = Pick<Disk, "list" | "read"> & Pick<Files, "identity">;

/** What says that a file has something to prove: the tag, and each place that gives `law`. */
type Marks = { readonly tag: string; readonly laws: readonly LawSource[] };

/** The files left out, each with its text, and what is lost with them. */
export type LeftOut = { readonly files: readonly AppFile[]; readonly problems: readonly Problem[] };

/** An export of a value: a file with none, such as most test files, has no function to prove. */
const EXPORTS_A_VALUE = /^\s*export\s+(?:default\b|async\b|function\b|const\b|let\b|var\b|\*|\{\s*[^\s}])/m;

/** Where `file` first has the tag `tag`: on a node, or in a comment that isn't one's doc comment. A tag in a string is only text. */
const taggedIn = (file: SourceFile, tag: string): number | undefined => {
  let tagged: Node | undefined;
  const visit = (n: Node): void => {
    if (!tagged && isTagged(n, tag)) tagged = n;
    if (!tagged) n.forEachChild(visit);
  };
  visit(file);
  return tagged?.getStart() ?? strayTags(file, tag)[0];
};

/** Whether the text of a file could hold one of the marks. Most hold none, and only one that could is parsed. */
const couldHold = ({ text }: AppFile, { tag, laws }: Marks): boolean => text.includes(`@${tag}`) || laws.some(({ mark, name }) => text.includes(mark) && (name === "default" || text.includes(name)));

const problemAt = (where: string, lost: string, fix: string): Problem => ({ where, problem: `your tsconfig.json leaves this file out, ${lost}`, fix });

/** What is lost where the project leaves `file` out; none for one with nothing to prove. */
const lostWith = async (file: AppFile, { prove, show }: Pick<Plan, "prove" | "show">, { parsedAlone }: Pick<TsProject, "parsedAlone">, marks: Marks): Promise<readonly Problem[]> => {
  const { fileName, text } = file;
  if (isLawsFile(fileName)) return [problemAt(show(fileName), "so its laws aren't read", "include it in tsconfig.json, or remove the file")];
  if (listed(prove.filter(({ kind }) => kind === "folder"), fileName) && EXPORTS_A_VALUE.test(text))
    return [problemAt(show(fileName), 'and "prove" in bend-ts.json lists its folder, so what it exports isn\'t read', 'include it in tsconfig.json, or list only the files to prove under "prove"')];
  if (!couldHold(file, marks)) return [];
  const parsed = await parsedAlone(file);
  const tagged = taggedIn(parsed, marks.tag);
  const [law] = marks.laws.flatMap((source) => lawTakenIn(parsed, source) ?? []);
  return [
    ...(tagged !== undefined ? [problemAt(placeAt(parsed, tagged, show), `so what it tags @${marks.tag} isn't proven`, "include it in tsconfig.json, or remove the tag")] : []),
    ...(law ? [problemAt(placeAt(parsed, law.getStart(), show), "so the laws it makes aren't read", "include it in tsconfig.json, or don't use `law` in it")] : []),
  ];
};

/**
 * Every TypeScript source of the app that isn't one of the project's own, and a problem for each that has something to prove: a laws file,
 * one with an export in a folder `prove` lists, and one with a tag or a use of the runtime's `law`, from the package or from a file of the app's that passes it on.
 */
export const leftOutFiles = async ({ list, read, identity }: Place, plan: Pick<Plan, "root" | "prove" | "show">, project: Pick<TsProject, "appFiles" | "parsedAlone">, marks: Marks): Promise<LeftOut> => {
  const { appFiles } = project;
  const shown = new Set(appFiles.map(({ fileName }) => plan.show(fileName)));
  const absent = (await sourcesOf(list, plan)).filter((file) => !shown.has(plan.show(file)));
  // A link gives one file two paths, and the project has it under either. The disk is asked only about files of one name.
  const names = new Set(absent.map((file) => basename(file)));
  const twins = appFiles.map(({ fileName }) => fileName).filter((file) => names.has(basename(file)));
  const [twinNames, held] = [new Set(twins.map((file) => basename(file))), new Set(twins.map((file) => identity(file)))];
  const out = absent.filter((file) => !twinNames.has(basename(file)) || !held.has(identity(file)));
  const texts = await Promise.all(out.map(async (fileName) => ({ fileName, text: await read(fileName) })));
  const files = texts.flatMap(({ fileName, text }) => (text === undefined ? [] : [{ fileName, text }]));
  const problems = await Promise.all(files.map((file) => lostWith(file, plan, project, marks)));
  return { files, problems: problems.flat().sort((a, b) => (a.where < b.where ? -1 : 1)) };
};
