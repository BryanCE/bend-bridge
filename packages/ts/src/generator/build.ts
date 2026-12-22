/**
 * The `bend-ts build` pipeline, usable from code as well as from the CLI.
 *
 *   1. stop at TypeScript's own errors in the files bend-ts reads, then read your TS types (TS 7 native API)
 *      -> types.bend (+ int.bend and map.bend if used)
 *   2. run the TS laws against your own functions
 *   3. translate the selected functions and their laws to Bend
 *   4. prove the laws file (each law with its proof under it), then find a proof of each TS law
 *      and check them all (optionally also --verdict). The build stops if any law is left
 *      unproven, and no TS file is written.
 *   5. write types.gen.ts, compile each Bend module with Bend's own compiler -> .mjs, and write
 *      <module>.gen.ts: its functions, typed with your types
 *   6. compare your functions with bend-ts's reading of them and with the translation, find the
 *      changes no law catches, then report what was shown, law by law
 *
 * @module
 */
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  atMost,
  bendBaseNames,
  bendVersion,
  checkText,
  compileModule,
  declsByName,
  emitAttempt,
  emitBend,
  emitFoundProofs,
  emitLawStatements,
  emitProofsEntry,
  emitTranslatedModule,
  findProofs,
  INT_ALIAS,
  intBendFile,
  lawAsFn,
  lawLimits,
  lemmasOf,
  listBendFile,
  loopBounds,
  mapBendFile,
  natBendFile,
  printLaw,
  proofStub,
  proveLaws,
  readBindings,
  readFoundProofs,
  scanBend,
  stringBendFile,
  TRANSLATED_MARK,
  TRANSLATION_ALIASES,
  usesAlias,
  usesInt,
  type Bend,
  type BendLaw,
  type Disproof,
  type Files,
  type Lemma,
  type Limit,
  type LoopBounds,
  type Problem,
  type Search,
  type StartBend,
  type TranslationImports,
  type TypeSet,
} from "@bend-bridge/core";
import { drawnParams, type CheckReport } from "../runtime/check.ts";
import { emitRunner, parseReport, type Run, type RunTs } from "./checks.ts";
import { emitBindings, emitCodecs, typesLabel, type EmitOptions } from "./emit.ts";
import { LOCK_FILE, lockChanges, lockOf, lockText, parseLock } from "./lock.ts";
import { isAskedFor, readFunctions, TARGET_TAG, type Frontend } from "./read-functions.ts";
import { readTypes } from "./read-types.ts";
import { inWords, REPORT_FILE, reportJson, reportLines, type BuildReport, type LawReport } from "./report.ts";
import { proveEntries, type ProveEntry } from "./select.ts";
import { lawTargets, selectedFns, translate, translationPaths, type Translation, type TranslationPaths } from "./translation.ts";
import { relativeSpecifier, specifierProblem } from "./ts-text.ts";
import { errorsIn, withProject } from "./ts-project.ts";
import { weakLaws, type WeakLaws } from "./weak-laws.ts";

/** The `bend-ts.json` config, with every default filled in by {@link parseConfig}. Paths are relative to the config file. */
export type Config = {
  /** A TS file whose every exported type is read, so your own Bend modules can use them. Default none: only the types your proven functions and laws mention are read. */
  readonly types?: string;
  /** Where to write the generated Bend types (your Bend code imports it). Default `bend-ts/types.bend`. */
  readonly bendTypes: string;
  /** Where to write the generated codecs. Default `bend-ts/types.gen.ts`. */
  readonly codecs: string;
  /** Your own Bend proofs of TS laws bend-ts can't prove. Default `bend/proofs.bend`; the file may be missing. */
  readonly proofs: string;
  /** Laws, each followed by its proof. Proven before anything TS-side is written. */
  readonly laws?: string;
  /** Also recheck the proofs with Bend's Lean-proven kernel. Default true. */
  readonly verdict: boolean;
  /** Files, and folders ending in `/**`, whose every exported function is proven, with no tags. Default none. */
  readonly prove: readonly string[];
  /** Bend modules to compile and bind. `out` is the path without extension. Default none. */
  readonly modules: readonly { readonly bend: string; readonly out: string }[];
  /** Extension for relative imports in generated files. Default ".js" (nodenext). */
  readonly importExtension: ".js" | ".ts";
};

/**
 * The folder the generated files go in by default. It has no leading dot because Bend refuses an
 * import path with one, and the developer's proofs import the files in it.
 */
const GENERATED_FOLDER = "bend-ts";

/** Why a build stopped. `problems` is set when your types can't cross into Bend. */
export class BuildError extends Error {
  override readonly name = "BuildError";
  constructor(message: string, readonly details?: string, readonly problems?: readonly Problem[]) {
    super(message);
  }
}

export type BuildResult = { readonly proofStatus: string; readonly bendVersion: string; readonly written: readonly string[] };

/** What one build uses: its config and where that is, the disk, bend, the app's TypeScript binary, and where progress lines go. */
export type BuildInput = {
  readonly config: Config;
  /** The config file's absolute path; every path in the config is relative to its folder. */
  readonly configPath: string;
  readonly files: Files;
  readonly bend: Bend;
  /** The same bend, run without blocking: the proof search's checks. */
  readonly startBend: StartBend;
  /** The most of those checks that run at once. */
  readonly checksAtOnce: number;
  /** The app's own TypeScript compiler binary (`projectTsc`). */
  readonly tsc: string;
  /** Runs the property runner with the app's module resolution. */
  readonly runTs: RunTs;
  /** The property runs' seed (printed with every failure, so it replays). */
  readonly seed: number;
  readonly log: (line: string) => void;
};

const isString = (x: unknown): x is string => typeof x === "string" && x.length > 0;
const isModule = (x: unknown): x is Config["modules"][number] =>
  typeof x === "object" && x !== null && "bend" in x && "out" in x && isString(x.bend) && isString(x.out);

/** bend-ts.json's text -> a {@link Config}, each missing field at its default. Throws {@link BuildError} naming the first field that is wrong. */
export function parseConfig(text: string, where: string): Config {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new BuildError(`${where} isn't JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  const bad = (field: string, want: string): never => {
    throw new BuildError(`${where}: "${field}" must be ${want} (see the @bend-bridge/ts README for bend-ts.json)`);
  };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return bad("(the file)", "a JSON object");
  const fields: Record<string, unknown> = { ...raw };
  const {
    types,
    laws,
    bendTypes = `${GENERATED_FOLDER}/types.bend`,
    codecs = `${GENERATED_FOLDER}/types.gen.ts`,
    proofs = "bend/proofs.bend",
    verdict = true,
    prove = [],
    importExtension = ".js",
    modules = [],
  } = fields;
  if (types !== undefined && !isString(types)) return bad("types", "a path");
  if (!isString(bendTypes)) return bad("bendTypes", "a path");
  if (!isString(codecs)) return bad("codecs", "a path");
  if (!isString(proofs)) return bad("proofs", "a path");
  if (laws !== undefined && !isString(laws)) return bad("laws", "a path");
  if (typeof verdict !== "boolean") return bad("verdict", "true or false");
  if (!Array.isArray(prove) || !prove.every(isString)) return bad("prove", 'a list of paths, e.g. ["src/payments.ts", "src/billing/**"]');
  if (importExtension !== ".js" && importExtension !== ".ts") return bad("importExtension", '".js" or ".ts"');
  if (!Array.isArray(modules) || !modules.every(isModule)) return bad("modules", 'a list of { "bend": path, "out": path }');
  return { bendTypes, codecs, proofs, verdict, prove, importExtension, modules, ...(types !== undefined ? { types } : {}), ...(laws !== undefined ? { laws } : {}) };
}

/** The config's "prove" list as entries. Throws {@link BuildError} when a pattern is wrong. */
const provedEntries = (cfg: Config, configPath: string): readonly ProveEntry[] => {
  const r = proveEntries(cfg.prove, dirname(configPath));
  if ("problem" in r) throw new BuildError(`${r.problem} (in ${basename(configPath)}; nothing was written)`);
  return r.entries;
};

/** The config's types file, absolute, when it names one. */
const typesFileOf = (cfg: Config, root: string): string | undefined => (cfg.types === undefined ? undefined : resolve(root, cfg.types));

/** The config's paths of a translation's files, absolute. */
const pathsOf = (cfg: Config, root: string): TranslationPaths => translationPaths(resolve(root, cfg.bendTypes), resolve(root, cfg.codecs), resolve(root, cfg.proofs));

/**
 * Keep a new {@link GENERATED_FOLDER} out of git. Only the build that first generates into it does
 * this, so a developer who deletes the .gitignore to commit the files keeps it deleted; and a
 * folder that also holds an input is left alone, because ignoring it would hide the developer's file.
 */
function ignoreGenerated(files: Files, root: string, outputs: readonly string[], inputs: readonly string[]): void {
  const folder = join(root, GENERATED_FOLDER);
  const inside = (f: string) => f.startsWith(folder + sep);
  const generated = outputs.filter(inside);
  const ignore = join(folder, ".gitignore");
  if (generated.length && !inputs.some(inside) && [ignore, ...generated].every((f) => files.read(f) === undefined)) files.write(ignore, "*\n");
}

/** Write `outputs`, then run `confirm` on them. If anything throws, every file is put back as it was. */
function promote<A>(files: Files, outputs: readonly (readonly [string, string])[], write: (f: string, text: string) => void, confirm: () => A): A {
  const before = outputs.map(([f]) => [f, files.read(f)] as const);
  let kept = false;
  try {
    for (const [f, text] of outputs) write(f, text);
    const confirmed = confirm();
    kept = true;
    return confirmed;
  } finally {
    if (!kept)
      for (const [f, text] of before) {
        if (text === undefined) files.remove(f);
        else files.write(f, text);
      }
  }
}

/** Declares a compiled Bend module for tsc: untyped; the generated files type each def. */
const RAW_MODULE_DTS = "// Generated by @bend-bridge/ts: the raw module, untyped. Import the .gen.ts instead.\ndeclare const core: Record<string, unknown>;\nexport default core;\n";

/** The first output written twice, or over an input, as a message; undefined when every file is distinct. */
function outputCollision(identity: Files["identity"], outputs: readonly (readonly [string, string])[], inputs: readonly (readonly [string, string])[], show: (f: string) => string): string | undefined {
  const inputAt = new Map(inputs.map(([f, what]) => [identity(f), what]));
  const outputAt = new Map<string, string>();
  for (const [f, what] of outputs) {
    const id = identity(f);
    const input = inputAt.get(id);
    if (input) return `${show(f)} would be written as ${what}, but it is ${input}`;
    const other = outputAt.get(id);
    if (other) return `${other} and ${what} would both be written to ${show(f)}`;
    outputAt.set(id, what);
  }
  return undefined;
}

/** This package's name and version: the runtime module the generated files import, and what the lock records. */
const packageOf = (files: Files): { readonly name: string; readonly version: string } => {
  const pkg: unknown = JSON.parse(files.read(fileURLToPath(new URL("../../package.json", import.meta.url))) ?? "{}");
  const known = typeof pkg === "object" && pkg !== null ? pkg : {};
  return {
    name: "name" in known && isString(known.name) ? known.name : "@bend-bridge/ts",
    version: "version" in known && isString(known.version) ? known.version : "0.0.0",
  };
};

/** The headline of each way the proof gate stops a build. */
const PROOF_STOP: Record<"bare-constructor" | "failed" | "verdict-failed", (lawsFile: string) => string> = {
  "bare-constructor": (f) => `a pattern in ${f}, or in a file it imports, names a constructor without braces`,
  failed: (f) => `some laws in ${f} are not proven; the build stops here`,
  "verdict-failed": (f) => `--verdict rejected the proofs in ${f}`,
};

/** What the build says of a law whose proof the kernel ran out of steps on: `where` is its name and place. */
const unconfirmed = (where: string): Problem => ({
  where,
  problem: "Bend's checker accepts this proof, and the Lean-proven kernel ran out of steps before it could confirm it (a division or a number written as text, on a literal near 10,000 or more, is the usual cause)",
  fix: "use smaller literals in this law, or state it for every number",
});

/** One of bend-bridge's own Bend libraries, to write beside the Bend types. Stops the build when a file of the developer's is in its place; `because` says why the build needs it. */
function libraryFile(file: ReturnType<typeof intBendFile>, because: string, show: (f: string) => string): { readonly path: string; readonly text: string } {
  if ("taken" in file) throw new BuildError(`${because}, so bend-ts puts its ${basename(file.path)} at ${show(file.path)}, but ${file.taken}; rename or move your file (nothing was written)`);
  return file;
}

/** The libraries of lemmas every build with a translation ships, in the order the search rewrites with them: what each is about, and `as`, the name its import and alias go by. A new one is a row here. */
const LEMMA_LIBRARIES = [
  { as: "lemmas", about: "Nat", fileOf: natBendFile },
  { as: "strings", about: "String", fileOf: stringBendFile },
  { as: "lists", about: "List", fileOf: listBendFile },
] as const satisfies readonly { readonly as: keyof TranslationImports; readonly about: string; readonly fileOf: typeof natBendFile }[];

/** A library this build ships, and the alias the attempt and proofs files import it by; `library` is undefined in a build that doesn't need it. */
type LemmaSource = { readonly library: { readonly text: string } | undefined; readonly alias: string };

/** The lemmas the search may rewrite with: those of every library the build ships, in order. */
const lemmaPool = (sources: readonly LemmaSource[]): readonly Lemma[] => sources.flatMap(({ library, alias }) => (library ? lemmasOf(library.text, alias) : []));

/** Why a build needs int.bend: a type of the app's uses Int, or the translation computes with one: an untyped `const floor = -50` is one. Undefined when neither does. */
const needsInt = (types: TypeSet, translation: Translation | undefined): string | undefined => {
  if (usesInt(types)) return "your types use Int";
  return translation && usesAlias(translation, INT_ALIAS) ? "your functions or laws use Int" : undefined;
};

/** The most candidate proofs tried for one law. */
const ATTEMPTS = 40;

/** The file a candidate proof is checked in, as a build names it. Those checked at once are each in a file of their own, named after this one. */
const ATTEMPT_FILE = ".bend-ts-attempt.bend";

/** Find a proof, the last build's first, rewriting with `lemmas` where that helps, of each law the developer's own proofs file (`own`: whether there is one) doesn't prove; `owned` counts those it does. */
async function searchProofs({ files, startBend, checksAtOnce }: Pick<BuildInput, "files" | "startBend" | "checksAtOnce">, paths: TranslationPaths, laws: readonly BendLaw[], types: TypeSet, lemmas: readonly Lemma[], imports: TranslationImports): Promise<{ readonly search: Search; readonly owned: number; readonly own: boolean }> {
  const own = files.read(paths.proofs);
  const proofs = new Set(scanBend(own ?? "").flatMap((item) => (item.kind === "def" ? [item.name] : [])));
  const unowned = laws.filter((l) => !proofs.has(`${TRANSLATION_ALIASES.laws}.${l.name}`));
  const inTurn = atMost(checksAtOnce);
  const accepts = (law: BendLaw, body: readonly string[], proven: Search["found"]) => inTurn(async (place) => {
    const attempt = join(dirname(paths.module), ATTEMPT_FILE.replace(/(?=\.bend$)/, `-${place}`));
    const output = await checkText(files, startBend, attempt, emitAttempt(law, body, relativeSpecifier(attempt, paths.module), imports, proven));
    // Which place a check had is chance, so what the build prints doesn't say.
    return output?.replaceAll(basename(attempt), ATTEMPT_FILE);
  });
  const earlier = readFoundProofs(files.read(paths.found) ?? "");
  return { search: await findProofs({ laws: unowned, decls: declsByName(types), lemmas, earlier, accepts, limit: ATTEMPTS }), owned: laws.length - unowned.length, own: own !== undefined };
}

/** The import lines the developer's proofs file needs: those of the found proofs, from where it sits. `imports` are its own. */
const proofImports = (paths: TranslationPaths, imports: TranslationImports): string[] =>
  emitFoundProofs([], relativeSpecifier(paths.proofs, paths.laws), relativeSpecifier(paths.proofs, paths.module), imports).split("\n").filter((l) => l.startsWith("import "));

/** The laws the search left open, as a build error's details: each statement, Bend's last output, and the stub to add to `proofs`. `header` is what that file must start with, when it doesn't exist yet. */
const openLaws = (open: Search["open"], proofs: string, header: readonly string[]): string => {
  const indented = (lines: readonly string[]) => lines.map((l) => `    ${l}`.trimEnd());
  return [
    ...open.flatMap(({ law, output }) => [
      ...indented(printLaw(law).map((l) => `# ${l}`)),
      "  Bend's output for the last attempt:",
      ...indented(output.trim().split("\n")),
      `  prove it by hand: add it to ${proofs}`,
      ...indented(proofStub(law, TRANSLATION_ALIASES.laws)),
      "",
    ]),
    ...(header.length ? [`  ${proofs} doesn't exist yet; start it with:`, ...indented(header)] : []),
  ].join("\n");
};

/** The case that makes a law false, a line each. */
const caseLines = ({ when, left, right }: Disproof): string[] => [
  ...when.map(({ param, value }) => `  when ${param} is ${value}`),
  `  the left side is ${left}`,
  `  the right side is ${right}`,
];

/** What the build says of the laws Bend showed false: each of `laws` that is in `refuted`, with its place, its case and what to do. */
const falseLaws = (refuted: Search["refuted"], laws: Frontend["laws"]): string =>
  laws.flatMap(({ name, at }) =>
    refuted.filter(({ law }) => law.name === name).map((disproof) => [`this law is false: ${name} (${at})`, ...caseLines(disproof), "  fix the function or the law"].join("\n"))).join("\n\n");

/** Problems as a build error's details. */
const listed = (problems: readonly Problem[]): string => problems.map((x) => `  - ${x.where}\n      ${x.problem}\n      fix: ${x.fix}`).join("\n\n");

/** What the property runner reported about `name`. */
const entryOf = <E extends { readonly name: string }>(entries: readonly E[], name: string): E => {
  const entry = entries.find((e) => e.name === name);
  if (!entry) throw new BuildError(`the property runner reported nothing about ${name}`);
  return entry;
};

/** The entries of `checked` that failed, as the build reports them, each under what `label` calls it. */
const failedLines = <C extends { readonly name: string }>(checked: readonly C[], entries: CheckReport["laws"] | CheckReport["compared"], label: (c: C) => string): string[] =>
  checked.flatMap((c) => {
    const e = entryOf<(typeof entries)[number]>(entries, c.name);
    return e.ok ? [] : [`  - ${label(c)}: ${e.why}\n      on: ${e.args}`];
  });

/** What a build's steps showed: the laws' runs, the proofs found (every other law is proven in `own`, the developer's proofs file), the comparison, the parameters that bound a loop, what each law needs to stay exact, and the changes no law catches. */
type Shown = { readonly sampled: CheckReport["laws"]; readonly found: Search["found"]; readonly own: string; readonly compared: CheckReport["compared"]; readonly bounds: LoopBounds; readonly limits: ReadonlyMap<string, readonly Limit[]>; readonly uncaught: WeakLaws["uncaught"] };

/** The build's report: each law and selected function of `frontend`, with what the steps showed about it. */
function reportOf(tools: Pick<BuildReport, "bend" | "bendTs" | "verdict">, frontend: Frontend, { sampled, found, own, compared, bounds, limits, uncaught }: Shown): BuildReport {
  const selected = selectedFns(frontend).map(({ fn }) => fn);
  const hows = new Map(found.map(({ law, how }) => [law.name, how]));
  const helpers = new Set(found.flatMap(({ law, helps }) => (helps ? [`${TRANSLATION_ALIASES.laws}.${law.name}`] : [])));
  const proofOf = (name: string): LawReport["proof"] => {
    const how = hows.get(name);
    if (!how) return { by: "you", file: own };
    const uses = how.uses.filter((used) => !helpers.has(used));
    return { by: "bend-ts", how: { ...how, uses }, helpers: how.uses.length - uses.length };
  };
  const lawReports = frontend.laws.map((l): LawReport => {
    const calls = lawTargets(l);
    const { cases, applied, beyondExact, pairs } = entryOf(sampled, l.name);
    return { name: l.name, at: l.at, about: selected.filter((f) => calls.has(f.id)).map((f) => f.name), proof: proofOf(l.name), limits: (limits.get(l.name) ?? []).map(({ what, at }) => ({ what, at })), sampled: { cases, applied, beyondExact, pairs } };
  });
  const functions = selected.map((f) => {
    const { cases, reading, agreed, beyondBend, beyondExact, pairs } = entryOf(compared, f.name);
    return { name: f.name, at: f.at, laws: lawReports.filter((l) => l.about.includes(f.name)).map((l) => l.name), compared: { cases, reading, agreed, beyondBend, beyondExact, pairs, small: [...(bounds.fns.get(f.id) ?? [])] }, uncaught: uncaught.get(f.id) };
  });
  return { ...tools, laws: lawReports, functions };
}

/**
 * Run the whole pipeline for one config. Progress lines go to `log`.
 * The Bend side (types.bend, int.bend, map.bend, the translation) is written first, because Bend proves and
 * compiles against it; every TS-side file is written only after every proof and compile
 * succeeded, and taken back if anything then stops the comparison with the original, so a failed
 * build leaves the app's side as it was. Throws {@link BuildError} when the build stops.
 */
export async function build({ config: cfg, configPath, files, bend, startBend, checksAtOnce, tsc, runTs, seed, log }: BuildInput): Promise<BuildResult> {
  const root = dirname(configPath);
  const bad = [cfg.codecs, ...cfg.modules.map((m) => m.out)].map(specifierProblem).find((x) => x !== undefined);
  if (bad) throw new BuildError(`${bad} (in ${basename(configPath)}; nothing was written)`);
  const prove = provedEntries(cfg, configPath);
  const p = (x: string) => resolve(root, x);
  const show = (x: string) => relative(root, x).replace(/\\/g, "/") || ".";
  const written: string[] = [];
  const write = (f: string, text: string) => {
    files.write(f, text);
    written.push(f);
  };
  const version = bendVersion(bend, root);
  const pkg = packageOf(files);
  const paths = pathsOf(cfg, root);
  const { verdict } = cfg;

  const typesFile = typesFileOf(cfg, root);
  log(`[1] reading TS from ${typesFile === undefined ? "your project" : show(typesFile)}: your types, @${TARGET_TAG} functions and laws`);
  const app = await readApp(files, root, typesFile, bendBaseNames(bend, root), tsc, pkg.name, show, prove, (errors) => {
    if (errors.length) throw new BuildError(`TypeScript reports ${errors.length} error(s) in the files bend-ts reads; fix them and rebuild (nothing was written)`, listed(errors), errors);
  });
  const types = app.types;
  if (types.problems.length) throw new BuildError(`${types.problems.length} type(s) can't cross into Bend; fix them and rebuild (nothing was written)`, listed(types.problems), types.problems);
  const { frontend } = app;
  if (frontend.problems.length) throw new BuildError(`${frontend.problems.length} problem(s) in the functions and laws to translate; fix them and rebuild (nothing was written)`, listed(frontend.problems), frontend.problems);
  if (typesFile === undefined && !frontend.targets.length)
    throw new BuildError("there is nothing to prove: no function is selected (nothing was written)", `  select a function in one of these ways:\n    put @${TARGET_TAG} in the doc comment above an exported function\n    list its file in ${basename(configPath)}, e.g. { "prove": ["src/payments.ts"] }, to select every function it exports`);
  const translated = frontend.targets.length || frontend.laws.length ? translate(frontend, types) : undefined;
  if (translated && !translated.ok) throw new BuildError(`${translated.problems.length} problem(s) translating to Bend; fix them and rebuild (nothing was written)`, listed(translated.problems), translated.problems);
  const translation = translated?.translation;
  for (const t of frontend.targets) log(`    @${TARGET_TAG}: ${t.id}`);

  // Every run draws these parameters small: the laws on your TS, the comparison, and the changed copies.
  const bounds = loopBounds(frontend.fns, frontend.laws);

  // The laws hold for the original TS before any Bend is written: a counterexample is cheapest here.
  const run = (compare: Run["compare"]): CheckReport => {
    const runner = join(root, ".bend-ts-check.ts");
    files.write(runner, emitRunner({ runner, runtime: pkg.name, decls: types.decls, reading: [...frontend.fns, ...frontend.laws.map(lawAsFn)], seed, runs: RUNS, laws: frontend.laws.map((l) => ({ name: l.name, params: drawnParams(l.params, bounds.laws.get(l.name)), law: { file: l.file, name: l.name } })), compare }));
    try {
      const r = runTs(runner, root);
      const report = parseReport(r.out);
      if (typeof report === "string") throw new BuildError(`${report}; the property runner failed`, r.out.trim());
      return report;
    } finally {
      files.remove(runner);
    }
  };
  let sampled: CheckReport["laws"] = [];
  if (translation) {
    log(`[2] running ${frontend.laws.length} law(s) against your TS, ${RUNS} cases each (seed ${seed})`);
    const report = run([]);
    const failed = failedLines(frontend.laws, report.laws, (l) => `${l.name} (${l.at})`);
    if (failed.length) throw new BuildError(`${failed.length} law(s) don't hold for your TS, so they can't be proven (nothing was written; replay with BEND_TS_SEED=${seed})`, failed.join("\n\n"));
    sampled = report.laws;
  }

  const bendTypes = p(cfg.bendTypes);
  // Bend compiles a module's own defs only, so the Map builders in the types file get their own module.
  const builders = types.maps.length ? join(dirname(p(cfg.codecs)), basename(bendTypes).replace(/\.bend$/, ".mjs")) : undefined;
  const intBecause = needsInt(types, translation);
  const intBend = intBecause === undefined ? undefined : libraryFile(intBendFile(files, bendTypes), intBecause, show);
  const mapBend = translation && usesAlias(translation, TRANSLATION_ALIASES.maps) ? libraryFile(mapBendFile(files, bendTypes), "your functions or laws read a map by key", show) : undefined;
  const lemmaBends = translation ? LEMMA_LIBRARIES.map(({ as, about, fileOf }) => ({ as, about, ...libraryFile(fileOf(files, bendTypes), `proofs of your laws may use lemmas about ${about}`, show) })) : [];
  const generatedBend = translation ? [[paths.module, "the translated Bend module"], [paths.laws, "the translated laws"], [paths.found, "the proofs bend-ts found"], [paths.entry, "the entry that checks every proof"]] as const : [];
  const outputPaths: readonly (readonly [string, string])[] = [
    [bendTypes, "the Bend types (bendTypes)"],
    ...(intBend ? [[intBend.path, "int.bend, beside the Bend types"] as const] : []),
    ...(mapBend ? [[mapBend.path, "map.bend, beside the Bend types"] as const] : []),
    ...lemmaBends.map(({ path }) => [path, `${basename(path)}, beside the Bend types`] as const),
    ...generatedBend,
    ...(builders ? [[builders, "the Map builders (beside codecs)"] as const, [builders.replace(/\.mjs$/, ".d.mts"), "the Map builders' declarations"] as const] : []),
    [p(cfg.codecs), "the codecs (codecs)"],
    ...cfg.modules.flatMap((m) => [[`${p(m.out)}.mjs`, `${m.bend}'s compiled module (out)`], [`${p(m.out)}.d.mts`, `${m.bend}'s declarations (out)`], [`${p(m.out)}.gen.ts`, `${m.bend}'s bindings (out)`]] as const),
    ...(translation ? [[`${paths.out}.mjs`, "the translation's compiled module"] as const, [`${paths.out}.d.mts`, "the translation's declarations"] as const, [`${paths.out}.gen.ts`, "the translation's bindings"] as const] : []),
    ...(translation ? [[join(root, REPORT_FILE), `the report (${REPORT_FILE})`] as const] : []),
    [join(root, LOCK_FILE), `the lock (${LOCK_FILE})`],
  ];
  // The sources come first: a file that is also one of the config's paths goes by that name.
  const inputPaths: readonly (readonly [string, string])[] = [
    ...app.sources.map((f) => [f, `your source ${show(f)}`] as const),
    [configPath, `the config (${basename(configPath)})`],
    ...(typesFile === undefined ? [] : [[typesFile, "your TS types (types)"] as const]),
    ...(cfg.laws ? [[p(cfg.laws), "the laws (laws)"] as const] : []),
    ...cfg.modules.map((m) => [p(m.bend), `the Bend module ${m.bend}`] as const),
    ...(translation ? [[paths.proofs, "your proofs of the TS laws (proofs)"] as const] : []),
  ];
  const collision = outputCollision(files.identity, outputPaths, inputPaths, show);
  if (collision) throw new BuildError(`${collision}; give them different paths in ${basename(configPath)} (nothing was written)`);
  const takenBend = generatedBend.find(([f]) => !(files.read(f)?.startsWith(TRANSLATED_MARK) ?? true));
  if (takenBend) throw new BuildError(`bend-ts writes ${takenBend[1]} to ${show(takenBend[0])}, but a file of your own is there; rename or move it (nothing was written)`);

  ignoreGenerated(files, root, outputPaths.map(([f]) => f), inputPaths.map(([f]) => f));
  write(bendTypes, emitBend(types, typesLabel(types, typesFile, bendTypes)));
  log(`    ${types.decls.length} Bend types${types.maps.length ? `, ${types.maps.length} map builder(s)` : ""} -> ${show(bendTypes)}`);
  for (const x of types.renames) log(`    renamed: ${x}`);
  if (intBend) {
    write(intBend.path, intBend.text);
    log(`    Int -> ${show(intBend.path)}`);
  }
  if (mapBend) {
    write(mapBend.path, mapBend.text);
    log(`    maps by key -> ${show(mapBend.path)}`);
  }
  for (const { path, text } of lemmaBends) write(path, text);
  if (lemmaBends.length) log(`    lemmas about ${inWords(lemmaBends.map(({ about }) => about))} -> ${lemmaBends.map(({ path }) => show(path)).join(", ")}`);
  const importsFrom = (f: string): TranslationImports =>
    lemmaBends.reduce<TranslationImports>(
      (imports, { as, path }) => ({ ...imports, [as]: relativeSpecifier(f, path) }),
      { types: relativeSpecifier(f, bendTypes), int: intBend && relativeSpecifier(f, intBend.path), maps: mapBend && relativeSpecifier(f, mapBend.path), lemmas: undefined },
    );
  const imports = importsFrom(paths.module);
  /** The statements file with `laws` in it. */
  const statementsOf = (laws: readonly BendLaw[]): string => {
    const lawSources = [...new Set(frontend.laws.map((l) => relativeSpecifier(paths.laws, l.file)))].join(", ");
    return emitLawStatements(laws, lawSources, relativeSpecifier(paths.laws, paths.module), imports);
  };
  if (translation) {
    log(`[3] translating ${frontend.fns.length} function(s) to Bend`);
    const sources = translation.sources.map((f) => relativeSpecifier(paths.module, f)).join(", ");
    write(paths.module, emitTranslatedModule(translation.defs, sources, imports));
    log(`    -> ${show(paths.module)}`);
    write(paths.laws, statementsOf(translation.laws));
    log(`    -> ${show(paths.laws)}`);
  }

  // First run: the Bend types now exist, so the developer can write the Bend side.
  const missing = [...(cfg.laws ? [p(cfg.laws)] : []), ...cfg.modules.map((m) => p(m.bend))].filter((f) => files.read(f) === undefined);
  if (missing.length)
    throw new BuildError(
      `your Bend types are ready in ${show(bendTypes)}; now write ${inWords(missing.map(show))}`,
      [
        "  Bend files still to write, each importing the generated types:",
        ...missing.map((f) => {
          const role = cfg.laws && f === p(cfg.laws) ? "laws, each followed by its proof" : "the functions to prove and call from TS";
          return `    ${show(f)}   (${role}; \`import ${relativeSpecifier(f, bendTypes)} as T\`)`;
        }),
      ].join("\n"),
    );
  const source = (f: string): string => files.read(f) ?? "";

  const statuses: string[] = [];
  const gate = (lawsFile: string): void => {
    const res = proveLaws(files, bend, lawsFile, { verdict });
    if (!res.ok) {
      if (res.reason === "unproven")
        throw new BuildError(
          `${res.unproven.length === 1 ? "this law has" : "these laws have"} no proof: ${res.unproven.join(", ")}`,
          "write `def <law name>(<its for-parameters>):` with the proof right under each law",
        );
      if (res.reason === "out-of-steps") {
        const { def, file } = res;
        const law = file === paths.laws ? frontend.laws.find(({ name }) => name === def) : undefined;
        throw new BuildError(`the Lean-proven kernel could not confirm: ${def}`, listed([unconfirmed(`${def} (${law?.at ?? show(file)})`)]));
      }
      throw new BuildError(PROOF_STOP[res.reason](show(lawsFile)), res.output);
    }
    statuses.push(res.status);
    log(`    ${res.status}`);
  };
  if (cfg.laws) {
    log(`[4] proving ${show(p(cfg.laws))} with Bend ${version}`);
    gate(p(cfg.laws));
  }
  let found: Search["found"] = [];
  if (translation) {
    const lemmas = lemmaPool([
      ...lemmaBends.map((library) => ({ library, alias: TRANSLATION_ALIASES[library.as] })),
      { library: intBend, alias: INT_ALIAS },
      { library: mapBend, alias: TRANSLATION_ALIASES.maps },
    ]);
    const { search, owned, own } = await searchProofs({ files, startBend, checksAtOnce }, paths, translation.laws, types, lemmas, imports);
    const helpers = search.found.flatMap(({ law, helps }) => (helps ? [law] : []));
    log(`[4] proving ${translation.laws.length} law(s) with Bend ${version}: ${search.found.length - helpers.length} found by bend-ts${search.reused ? ` (${search.reused} from the last build)` : ""}, ${owned} from ${show(paths.proofs)}`);
    if (search.refuted.length) throw new BuildError(falseLaws(search.refuted, frontend.laws));
    if (search.open.length)
      throw new BuildError(`bend-ts couldn't find a proof for: ${search.open.map((o) => o.law.name).join(", ")}`, openLaws(search.open, show(paths.proofs), own ? [] : proofImports(paths, importsFrom(paths.proofs))));
    // The helper laws are known only now, and the found proofs need their statements too.
    if (helpers.length) files.write(paths.laws, statementsOf([...translation.laws, ...helpers]));
    write(paths.found, emitFoundProofs(search.found, relativeSpecifier(paths.found, paths.laws), relativeSpecifier(paths.found, paths.module), imports));
    write(paths.entry, emitProofsEntry(relativeSpecifier(paths.entry, paths.found), own ? relativeSpecifier(paths.entry, paths.proofs) : undefined));
    gate(paths.entry);
    found = search.found;
  }
  const proofStatus = statuses.length ? [...new Set(statuses)].join("; ") : "no laws file configured (functions are compiled but nothing was proven)";

  // Every TS-side file and compiled module waits here until every compile succeeded, so the app
  // never sees part of a build, nor types whose Bend code failed its proofs.
  const opts: EmitOptions = { runtime: pkg.name, importExtension: cfg.importExtension };
  const outputs: [string, string][] = [];
  if (builders) {
    const c = compileModule(files, bend, bendTypes);
    if (!c.ok) throw new BuildError(`bend could not compile ${show(bendTypes)}`, c.output);
    outputs.push([builders, c.js], [builders.replace(/\.mjs$/, ".d.mts"), RAW_MODULE_DTS]);
  }
  outputs.push([p(cfg.codecs), emitCodecs(types, p(cfg.codecs), typesFile, builders, opts)]);
  const status = `${proofStatus}; Bend ${version}`;
  if (translation) {
    log(`[5] compiling ${show(paths.module)} with Bend's own compiler`);
    const c = compileModule(files, bend, paths.module);
    if (!c.ok) throw new BuildError(`bend could not compile the translation ${show(paths.module)}`, c.output);
    const gen = `${paths.out}.gen.ts`;
    outputs.push([`${paths.out}.mjs`, c.js], [`${paths.out}.d.mts`, RAW_MODULE_DTS], [gen, emitBindings(basename(paths.out), translation.bindings, types, { out: gen, bend: paths.module, mjs: `${paths.out}.mjs`, codecs: p(cfg.codecs) }, status, opts)]);
    log(`    -> ${show(gen)}: ${translation.bindings.map((b) => `${b.def} (${b.laws.length} law${b.laws.length === 1 ? "" : "s"})`).join(", ")}`);
  }

  for (const m of cfg.modules) {
    const src = p(m.bend);
    const mjs = `${p(m.out)}.mjs`;
    const gen = `${p(m.out)}.gen.ts`;
    log(`[5] compiling ${show(src)} with Bend's own compiler`);
    const c = compileModule(files, bend, src);
    if (!c.ok) throw new BuildError(`bend could not compile ${show(src)}`, c.output);
    log(`    -> ${show(mjs)}`);
    const laws = cfg.laws ? { path: p(cfg.laws), source: source(p(cfg.laws)) } : undefined;
    const { bindings, skipped } = readBindings({ path: src, source: source(src) }, laws, c.js, types, bendTypes, files.identity);
    outputs.push([mjs, c.js], [`${p(m.out)}.d.mts`, RAW_MODULE_DTS], [gen, emitBindings(basename(m.out), bindings, types, { out: gen, bend: src, mjs, codecs: p(cfg.codecs) }, status, opts)]);
    log(`    -> ${show(gen)}: ${bindings.map((b) => `${b.def}${b.laws.length ? ` (${b.laws.length} law${b.laws.length > 1 ? "s" : ""})` : ""}`).join(", ")}`);
    for (const s of skipped) log(`    not exported to TS: ${s.def}: ${s.why}`);
  }

  // Promote the whole bundle, then compare the translation with the original through it, and try
  // the laws on broken copies of each function. When any of that stops, the app keeps its last good build.
  const shown = promote(files, outputs, write, (): BuildReport | undefined => {
    log(`    codecs -> ${show(p(cfg.codecs))}`);
    if (!translation) return undefined;
    log(`[6] comparing the translation with your TS on ${RUNS} generated inputs each`);
    const { selected } = translation;
    const report = run(selected.map(({ fn, target, def }) => ({
      name: fn.name,
      fn: fn.id,
      canThrow: frontend.throwing.has(fn.id),
      params: drawnParams(fn.params, bounds.fns.get(fn.id)),
      original: { file: target.file, name: target.declared },
      candidate: { file: `${paths.out}.gen.ts`, name: basename(paths.out), key: def },
    })));
    const failed = failedLines(selected.map(({ fn }) => fn), report.compared, (f) => f.name);
    if (failed.length) throw new BuildError(`bend-ts's reading or translation disagrees with your TS (the TS side was put back as it was; replay with BEND_TS_SEED=${seed})`, failed.join("\n\n"));
    const { uncaught, misread } = weakLaws({ fns: frontend.fns, laws: frontend.laws, bounds, decls: types.decls, seed, runs: RUNS });
    if (misread.length)
      throw new BuildError(`bend-ts read ${misread.length} law(s) differently from your TypeScript; this is a bug in bend-ts, please report it`, misread.map((m) => `  - ${m.law}: ${m.why}\n      on: ${m.args}`).join("\n\n"));
    return reportOf({ bend: version, bendTs: pkg.version, verdict }, frontend, { sampled, found, own: show(paths.proofs), compared: report.compared, bounds, limits: lawLimits(frontend.laws, frontend.fns, declsByName(types)), uncaught });
  });
  if (shown) {
    for (const line of reportLines(shown)) log(line);
    write(join(root, REPORT_FILE), reportJson(shown));
  }

  write(join(root, LOCK_FILE), lockText(lockOf(files, { bend: version, bendTs: pkg.version }, lockInputs(files, cfg, configPath, app, paths), written, show)));
  return { proofStatus, bendVersion: version, written };
}

/** Every input a build's proof depends on: the config, the types, the hand-written Bend, every source file the types, functions and laws depend on, and the developer's own proofs when there are any. */
const lockInputs = (files: Files, cfg: Config, configPath: string, app: AppReading, paths: TranslationPaths): string[] => {
  const p = (x: string) => resolve(dirname(configPath), x);
  const translated = app.frontend.targets.length > 0 || app.frontend.lawExports.length > 0;
  return [configPath, ...(cfg.types === undefined ? [] : [p(cfg.types)]), ...(cfg.laws ? [p(cfg.laws)] : []), ...cfg.modules.map((m) => p(m.bend)), ...app.sources, ...(translated && files.read(paths.proofs) !== undefined ? [paths.proofs] : [])];
};

/** What `bend-ts check` reads: a build's input, without proving, comparing or writing. */
export type CheckInput = Pick<BuildInput, "config" | "configPath" | "files" | "bend" | "tsc">;

/**
 * Every change since the last build, compared with its {@link LOCK_FILE}: an input or output
 * edited, added or deleted, or another bend or bend-ts. Empty when the build is current.
 */
export async function checkBuild({ config: cfg, configPath, files, bend, tsc }: CheckInput): Promise<string[]> {
  const root = dirname(configPath);
  const show = (x: string) => relative(root, x).replace(/\\/g, "/") || ".";
  const prove = provedEntries(cfg, configPath);
  const text = files.read(join(root, LOCK_FILE));
  if (text === undefined) return [`no ${LOCK_FILE}: run bend-ts build`];
  const last = parseLock(text);
  if (!last) return [`${LOCK_FILE} isn't a bend-ts lock: run bend-ts build`];
  const pkg = packageOf(files);
  const paths = pathsOf(cfg, root);
  const app = await readApp(files, root, typesFileOf(cfg, root), bendBaseNames(bend, root), tsc, pkg.name, show, prove);
  const now = lockOf(files, { bend: bendVersion(bend, root), bendTs: pkg.version }, lockInputs(files, cfg, configPath, app, paths), Object.keys(last.outputs).map((f) => resolve(root, f)), show);
  return lockChanges(last, now);
}

/** Property cases per law and per translated function. */
const RUNS = 200;

/** What a build reads from the app's TypeScript, in one session. `sources` is every app file the types, functions and laws depend on. */
type AppReading = { readonly types: TypeSet; readonly frontend: Frontend; readonly sources: readonly string[] };

/**
 * The app's selected functions (tagged `@bend-ts`, or in a file `prove` lists), its laws, and its
 * types: those `typesFile` exports and those the functions and laws mention. Read in one session of
 * the TS project that holds `typesFile`, or without one, of the tsconfig.json in `root`.
 * `typed`, where it is given, gets TypeScript's own errors in the files this reads, and throws to stop at them: what is read
 * relies on the checker's types. It is called before anything is read, and again for the files of the helpers, which only reading finds.
 */
async function readApp(files: Files, root: string, typesFile: string | undefined, baseNames: Set<string>, tsc: string, runtime: string, show: (f: string) => string, prove: readonly ProveEntry[], typed?: (errors: readonly Problem[]) => void): Promise<AppReading> {
  const tsconfig = join(root, "tsconfig.json");
  if (typesFile === undefined && files.read(tsconfig) === undefined) throw new BuildError(`there is no tsconfig.json in ${root}, so bend-ts can't tell which files are your project's (nothing was written)`);
  return withProject(typesFile ?? tsconfig, tsc, async (project) => {
    typed?.(await errorsIn(project, [...(typesFile === undefined ? [] : [typesFile]), ...project.appFiles.filter((f) => isAskedFor(f, prove)).map((f) => f.fileName)], show));
    const reading = await readTypes(project, typesFile, baseNames);
    const frontend = await readFunctions(project, reading.kOf, reading.decls, runtime, show, prove);
    typed?.(await errorsIn(project, frontend.helpers.map(({ file }) => file), show));
    const types = reading.finish();
    return { types, frontend, sources: await reading.filesBehind([...frontend.targets.map(({ file, declared }) => ({ file, name: declared })), ...frontend.lawExports]) };
  });
}
