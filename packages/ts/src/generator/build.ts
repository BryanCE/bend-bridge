/**
 * The `bend-ts build` pipeline, usable from code as well as from the CLI.
 *
 *   1. read your TS types (TS 7 native API) -> types.bend (+ int.bend if used)
 *   2. prove the laws file (each law with its proof under it; optionally --verdict).
 *      The build stops if any law fails, and no TS file is written.
 *   3. write types.gen.ts, compile each Bend module with Bend's own compiler -> .mjs
 *   4. write <module>.gen.ts: the proven functions, typed with your types
 *
 * @module
 */
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  bendBaseNames,
  bendVersion,
  compileModule,
  declsByName,
  emitBend,
  emitLawsEntry,
  emitTranslatedModule,
  intBendFile,
  printLaw,
  proveLaws,
  readBindings,
  TRANSLATED_MARK,
  usesInt,
  type Bend,
  type Files,
  type Problem,
  type TypeSet,
} from "@bend-bridge/core";
import type { CheckReport } from "../runtime/check.ts";
import { emitRunner, parseReport, type Run, type RunTs } from "./checks.ts";
import { emitBindings, emitCodecs, emitProvenEntry, type EmitOptions } from "./emit.ts";
import { LOCK_FILE, lockChanges, lockOf, lockText, parseLock } from "./lock.ts";
import { readFunctions, TARGET_TAG, type Frontend } from "./read-functions.ts";
import { readTypes } from "./read-types.ts";
import { bypasses } from "./route.ts";
import { translate, translationPaths, type TranslationPaths } from "./translation.ts";
import { relativeSpecifier, specifierProblem } from "./ts-text.ts";
import { withProject } from "./ts-project.ts";

/** The `bend-ts.json` config. Paths are relative to the config file. */
export type Config = {
  /** Your TS types file. */
  readonly types: string;
  /** Where to write the generated Bend types (your Bend code imports it). */
  readonly bendTypes: string;
  /** Where to write the generated codecs. */
  readonly codecs: string;
  /** Laws, each followed by its proof. Proven before anything TS-side is written. */
  readonly laws?: string;
  /** Also recheck the proofs with Bend's Lean-proven kernel. Default true. */
  readonly verdict?: boolean;
  /** Bend modules to compile and bind. `out` is the path without extension. */
  readonly modules: readonly { readonly bend: string; readonly out: string }[];
  /** Extension for relative imports in generated files. Default ".js" (nodenext). */
  readonly importExtension?: ".js" | ".ts";
};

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

/** bend-ts.json's text -> a {@link Config}. Throws {@link BuildError} naming the first field that is wrong. */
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
  const { types, bendTypes, codecs, laws, verdict, importExtension, modules } = fields;
  if (!isString(types)) return bad("types", "a path");
  if (!isString(bendTypes)) return bad("bendTypes", "a path");
  if (!isString(codecs)) return bad("codecs", "a path");
  if (laws !== undefined && !isString(laws)) return bad("laws", "a path");
  if (verdict !== undefined && typeof verdict !== "boolean") return bad("verdict", "true or false");
  if (importExtension !== undefined && importExtension !== ".js" && importExtension !== ".ts") return bad("importExtension", '".js" or ".ts"');
  if (!Array.isArray(modules) || !modules.every(isModule)) return bad("modules", 'a list of { "bend": path, "out": path }');
  return {
    types,
    bendTypes,
    codecs,
    modules,
    ...(laws !== undefined ? { laws } : {}),
    ...(verdict !== undefined ? { verdict } : {}),
    ...(importExtension !== undefined ? { importExtension } : {}),
  };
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

/** Problems as a build error's details. */
const listed = (problems: readonly Problem[]): string => problems.map((x) => `  - ${x.where}\n      ${x.problem}\n      fix: ${x.fix}`).join("\n\n");

/** A failed check entry, as the build reports it. */
const failedLines = (report: CheckReport, what: "laws" | "compared"): string[] =>
  report[what].flatMap((e) => (e.ok ? [] : [`  - ${e.name}: ${e.why}\n      on: ${e.args}`]));

/**
 * Run the whole pipeline for one config. Progress lines go to `log`.
 * The Bend side (types.bend, int.bend, the translation) is written first, because Bend proves and
 * compiles against it; every TS-side file is written only after every proof and compile
 * succeeded, and taken back if the translation then disagrees with the original, so a failed
 * build leaves the app's side as it was. Throws {@link BuildError} when the build stops.
 */
export async function build({ config: cfg, configPath, files, bend, tsc, runTs, seed, log }: BuildInput): Promise<BuildResult> {
  const root = dirname(configPath);
  const bad = [cfg.codecs, ...cfg.modules.map((m) => m.out)].map(specifierProblem).find((x) => x !== undefined);
  if (bad) throw new BuildError(`${bad} (in ${basename(configPath)}; nothing was written)`);
  const p = (x: string) => resolve(root, x);
  const show = (x: string) => relative(root, x).replace(/\\/g, "/") || ".";
  const written: string[] = [];
  const write = (f: string, text: string) => {
    files.write(f, text);
    written.push(f);
  };
  const version = bendVersion(bend, root);
  const pkg = packageOf(files);
  const paths = translationPaths(p(cfg.bendTypes), p(cfg.codecs));

  log(`[1] reading TS from ${show(p(cfg.types))}: your types, @${TARGET_TAG} functions and laws`);
  const app = await readApp(p(cfg.types), bendBaseNames(bend, root), tsc, pkg.name, show, paths);
  const types = app.types;
  if (types.problems.length) throw new BuildError(`${types.problems.length} type(s) can't cross into Bend; fix them and rebuild (nothing was written)`, listed(types.problems), types.problems);
  const { frontend } = app;
  if (frontend.problems.length) throw new BuildError(`${frontend.problems.length} problem(s) in the functions and laws to translate; fix them and rebuild (nothing was written)`, listed(frontend.problems), frontend.problems);
  if (app.bypasses.length) throw new BuildError(`${app.bypasses.length} place(s) call an original @${TARGET_TAG} function instead of its proven version (nothing was written)`, listed(app.bypasses), app.bypasses);
  const translated = frontend.targets.length || frontend.laws.length ? translate(frontend, types) : undefined;
  if (translated && !translated.ok) throw new BuildError(`${translated.problems.length} problem(s) translating to Bend; fix them and rebuild (nothing was written)`, listed(translated.problems), translated.problems);
  const translation = translated?.translation;
  for (const t of frontend.targets) log(`    @${TARGET_TAG}: ${t.id}`);

  // The laws hold for the original TS before any Bend is written: a counterexample is cheapest here.
  const run = (compare: Run["compare"]): CheckReport => {
    const runner = join(root, ".bend-ts-check.ts");
    files.write(runner, emitRunner({ runner, runtime: pkg.name, decls: types.decls, seed, runs: RUNS, laws: frontend.laws.map((l) => ({ name: l.name, params: l.params.map((x) => x.k), law: { file: l.file, name: l.name } })), compare }));
    try {
      const r = runTs(runner, root);
      const report = parseReport(r.out);
      if (typeof report === "string") throw new BuildError(`${report}; the property runner failed`, r.out.trim());
      return report;
    } finally {
      files.remove(runner);
    }
  };
  if (translation) {
    log(`[2] running ${frontend.laws.length} law(s) against your TS, ${RUNS} cases each (seed ${seed})`);
    const report = run([]);
    const failed = failedLines(report, "laws");
    if (failed.length) throw new BuildError(`${failed.length} law(s) don't hold for your TS, so they can't be proven (nothing was written; replay with BEND_TS_SEED=${seed})`, failed.join("\n\n"));
  }

  const bendTypes = p(cfg.bendTypes);
  // Bend compiles a module's own defs only, so the Map builders in the types file get their own module.
  const builders = types.maps.length ? join(dirname(p(cfg.codecs)), basename(bendTypes).replace(/\.bend$/, ".mjs")) : undefined;
  const intBend = usesInt(types) ? intBendFile(files, bendTypes) : undefined;
  const generatedBend = translation ? [[paths.module, "the translated Bend module"], [paths.laws, "the translated laws"]] as const : [];
  const collision = outputCollision(
    files.identity,
    [
      [bendTypes, "the Bend types (bendTypes)"],
      ...(intBend ? [[intBend.path, "int.bend, beside the Bend types"] as const] : []),
      ...generatedBend,
      ...(builders ? [[builders, "the Map builders (beside codecs)"] as const, [builders.replace(/\.mjs$/, ".d.mts"), "the Map builders' declarations"] as const] : []),
      [p(cfg.codecs), "the codecs (codecs)"],
      ...cfg.modules.flatMap((m) => [[`${p(m.out)}.mjs`, `${m.bend}'s compiled module (out)`], [`${p(m.out)}.d.mts`, `${m.bend}'s declarations (out)`], [`${p(m.out)}.gen.ts`, `${m.bend}'s bindings (out)`]] as const),
      ...(translation ? [[`${paths.out}.mjs`, "the translation's compiled module"] as const, [`${paths.out}.d.mts`, "the translation's declarations"] as const, [`${paths.out}.gen.ts`, "the translation's bindings"] as const, ...translation.entries.map((e) => [paths.entryOf(e.file), `the proven entry for ${show(e.file)}`] as const)] : []),
      [join(root, LOCK_FILE), `the lock (${LOCK_FILE})`],
    ],
    [
      [configPath, `the config (${basename(configPath)})`],
      [p(cfg.types), "your TS types (types)"],
      ...(cfg.laws ? [[p(cfg.laws), "the laws (laws)"] as const] : []),
      ...cfg.modules.map((m) => [p(m.bend), `the Bend module ${m.bend}`] as const),
      ...(translation ? [[paths.proofs, "your proofs of the TS laws"] as const] : []),
      ...app.sources.map((f) => [f, `your source ${show(f)}`] as const),
    ],
    show,
  );
  if (collision) throw new BuildError(`${collision}; give them different paths in ${basename(configPath)} (nothing was written)`);
  if (intBend && "taken" in intBend)
    throw new BuildError(`your types use Int, so bend-ts puts its int.bend at ${show(intBend.path)}, but ${intBend.taken}; rename or move your file (nothing was written)`);
  const takenBend = generatedBend.find(([f]) => !(files.read(f)?.startsWith(TRANSLATED_MARK) ?? true));
  if (takenBend) throw new BuildError(`bend-ts writes ${takenBend[1]} to ${show(takenBend[0])}, but a file of your own is there; rename or move it (nothing was written)`);

  write(bendTypes, emitBend(types, relative(dirname(bendTypes), p(cfg.types)).replace(/\\/g, "/")));
  log(`    ${types.decls.length} Bend types${types.maps.length ? `, ${types.maps.length} map builder(s)` : ""} -> ${show(bendTypes)}`);
  for (const x of types.renames) log(`    renamed: ${x}`);
  if (intBend) {
    write(intBend.path, intBend.text);
    log(`    Int -> ${show(intBend.path)}`);
  }
  const imports = { types: relativeSpecifier(paths.module, bendTypes), int: intBend ? relativeSpecifier(paths.module, intBend.path) : undefined };
  if (translation) {
    log(`[3] translating ${translation.bindings.length} function(s) to Bend`);
    const sources = translation.entries.map((e) => relativeSpecifier(paths.module, e.file)).join(", ");
    write(paths.module, emitTranslatedModule(translation.defs, sources, imports));
    log(`    -> ${show(paths.module)}`);
    const lawSources = [...new Set(frontend.laws.map((l) => relativeSpecifier(paths.laws, l.file)))].join(", ");
    const entry = emitLawsEntry(translation.laws, { label: basename(paths.proofs), source: files.read(paths.proofs) ?? "" }, lawSources, relativeSpecifier(paths.laws, paths.module), imports);
    const statement = new Map(translation.laws.map((l) => [l.name, printLaw(l)]));
    if (!entry.ok)
      throw new BuildError(
        `${entry.missing.length === 1 ? "this law needs" : "these laws need"} a proof in ${show(paths.proofs)}: ${entry.missing.map((m) => m.law).join(", ")}`,
        [
          `  The translation is in ${show(paths.module)} (as P), your types in ${show(bendTypes)} (as T).`,
          `  Add to ${show(paths.proofs)} (\`{==}\` proves a law that holds by computation; see ${show(paths.module)} for what to prove about):`,
          "",
          ...entry.missing.flatMap((m) => [...(statement.get(m.law) ?? []).map((l) => `    # ${l}`), ...m.stub.split("\n").map((l) => `    ${l}`), ""]),
        ].join("\n"),
      );
    write(paths.laws, entry.text);
  }

  // First run: the Bend types now exist, so the developer can write the Bend side.
  const missing = [...(cfg.laws ? [p(cfg.laws)] : []), ...cfg.modules.map((m) => p(m.bend))].filter((f) => files.read(f) === undefined);
  if (missing.length)
    throw new BuildError(
      `your Bend types are ready in ${show(bendTypes)}; now write ${missing.map(show).join(" and ")}`,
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
  for (const lawsFile of [...(cfg.laws ? [p(cfg.laws)] : []), ...(translation ? [paths.laws] : [])]) {
    log(`[4] proving ${show(lawsFile)} with Bend ${version}`);
    const res = proveLaws(files, bend, lawsFile, { verdict: cfg.verdict ?? true });
    if (!res.ok) {
      if (res.reason === "unproven")
        throw new BuildError(
          `${res.unproven.length === 1 ? "this law has" : "these laws have"} no proof: ${res.unproven.join(", ")}`,
          "write `def <law name>(<its for-parameters>):` with the proof right under each law",
        );
      throw new BuildError(PROOF_STOP[res.reason](show(lawsFile)), res.output);
    }
    statuses.push(res.status);
    log(`    ${res.status}`);
  }
  const proofStatus = statuses.length ? [...new Set(statuses)].join("; ") : "no laws file configured (functions are compiled but nothing was proven)";

  // Every TS-side file and compiled module waits here until every compile succeeded, so the app
  // never sees part of a build, nor types whose Bend code failed its proofs.
  const opts: EmitOptions = { runtime: pkg.name, importExtension: cfg.importExtension ?? ".js" };
  const outputs: [string, string][] = [];
  if (builders) {
    const c = compileModule(files, bend, bendTypes);
    if (!c.ok) throw new BuildError(`bend could not compile ${show(bendTypes)}`, c.output);
    outputs.push([builders, c.js], [builders.replace(/\.mjs$/, ".d.mts"), RAW_MODULE_DTS]);
  }
  outputs.push([p(cfg.codecs), emitCodecs(types, p(cfg.codecs), p(cfg.types), builders, opts)]);
  const status = `${proofStatus}; Bend ${version}`;
  if (translation) {
    log(`[5] compiling ${show(paths.module)} with Bend's own compiler`);
    const c = compileModule(files, bend, paths.module);
    if (!c.ok) throw new BuildError(`bend could not compile the translation ${show(paths.module)}`, c.output);
    const gen = `${paths.out}.gen.ts`;
    outputs.push([`${paths.out}.mjs`, c.js], [`${paths.out}.d.mts`, RAW_MODULE_DTS], [gen, emitBindings(basename(paths.out), translation.bindings, types, { out: gen, bend: paths.module, mjs: `${paths.out}.mjs`, codecs: p(cfg.codecs), types: p(cfg.types) }, status, opts)]);
    for (const e of translation.entries)
      outputs.push([paths.entryOf(e.file), emitProvenEntry(e.targets, { out: paths.entryOf(e.file), original: e.file, bindings: gen, bindingsName: basename(paths.out) }, status, opts)]);
    log(`    -> ${translation.entries.map((e) => show(paths.entryOf(e.file))).join(", ")}: ${translation.bindings.map((b) => `${b.def} (${b.laws.length} law${b.laws.length === 1 ? "" : "s"})`).join(", ")}`);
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
    outputs.push([mjs, c.js], [`${p(m.out)}.d.mts`, RAW_MODULE_DTS], [gen, emitBindings(basename(m.out), bindings, types, { out: gen, bend: src, mjs, codecs: p(cfg.codecs), types: p(cfg.types) }, status, opts)]);
    log(`    -> ${show(gen)}: ${bindings.map((b) => `${b.def}${b.laws.length ? ` (${b.laws.length} law${b.laws.length > 1 ? "s" : ""})` : ""}`).join(", ")}`);
    for (const s of skipped) log(`    not exported to TS: ${s.def}: ${s.why}`);
  }

  // Promote the whole bundle, then compare the translation with the original through it; on a
  // disagreement the bundle is taken back, so the app keeps its last good build.
  const before = outputs.map(([f]) => [f, files.read(f)] as const);
  for (const [f, text] of outputs) write(f, text);
  log(`    codecs -> ${show(p(cfg.codecs))}`);
  if (translation) {
    log(`[6] comparing the translation with your TS on ${RUNS} generated inputs each`);
    const report = run(frontend.fns.map((f) => {
      const t = frontend.targets.find((x) => x.id === f.id);
      return { name: f.name, params: f.params.map((x) => x.k), original: { file: t?.file ?? "", name: f.name }, candidate: { file: `${paths.out}.gen.ts`, name: basename(paths.out), key: f.name } };
    }));
    const failed = failedLines(report, "compared");
    if (failed.length) {
      for (const [f, text] of before) {
        if (text === undefined) files.remove(f);
        else files.write(f, text);
      }
      throw new BuildError(`the translation disagrees with your TS (the TS side was put back as it was; replay with BEND_TS_SEED=${seed})`, failed.join("\n\n"));
    }
    for (const c of report.compared) log(`    ${c.name}: agrees on ${c.agreed} of ${c.cases} inputs`);
  }

  write(join(root, LOCK_FILE), lockText(lockOf(files, { bend: version, bendTs: pkg.version }, lockInputs(cfg, configPath, app, paths), written, show)));
  return { proofStatus, bendVersion: version, written };
}

/** Every input a build's proof depends on: the config, the types, the hand-written Bend, and the translated sources, laws and proofs. */
const lockInputs = (cfg: Config, configPath: string, app: AppReading, paths: TranslationPaths): string[] => {
  const p = (x: string) => resolve(dirname(configPath), x);
  const translated = app.frontend.targets.length > 0 || app.frontend.laws.length > 0;
  return [configPath, p(cfg.types), ...(cfg.laws ? [p(cfg.laws)] : []), ...cfg.modules.map((m) => p(m.bend)), ...app.sources, ...(translated ? [paths.proofs] : [])];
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
  const text = files.read(join(root, LOCK_FILE));
  if (text === undefined) return [`no ${LOCK_FILE}: run bend-ts build`];
  const last = parseLock(text);
  if (!last) return [`${LOCK_FILE} isn't a bend-ts lock: run bend-ts build`];
  const pkg = packageOf(files);
  const paths = translationPaths(resolve(root, cfg.bendTypes), resolve(root, cfg.codecs));
  const app = await readApp(resolve(root, cfg.types), bendBaseNames(bend, root), tsc, pkg.name, show, paths);
  const now = lockOf(files, { bend: bendVersion(bend, root), bendTs: pkg.version }, lockInputs(cfg, configPath, app, paths), Object.keys(last.outputs).map((f) => resolve(root, f)), show);
  return lockChanges(last, now);
}

/** Property cases per law and per translated function. */
const RUNS = 200;

/** What a build reads from the app's TypeScript, in one session. */
type AppReading = { readonly types: TypeSet; readonly frontend: Frontend; readonly bypasses: readonly Problem[]; readonly sources: readonly string[] };

/** The app's types, its `@bend-ts` functions and laws, and the places that bypass a proven function, read in one TS session. */
async function readApp(typesFile: string, baseNames: Set<string>, tsc: string, runtime: string, show: (f: string) => string, paths: TranslationPaths): Promise<AppReading> {
  return withProject(typesFile, tsc, async (project) => {
    const reading = await readTypes(project, typesFile, baseNames);
    const empty = { targets: [], fns: [], laws: [], problems: [] };
    if (reading.types.problems.length) return { types: reading.types, frontend: empty, bypasses: [], sources: [] };
    const frontend = await readFunctions(project, reading.kOf, declsByName(reading.types), runtime, show);
    const lawFiles = new Set(frontend.laws.map((l) => l.file));
    const entries = new Set(frontend.targets.map((t) => paths.entryOf(t.file)));
    const found = frontend.problems.length ? [] : await bypasses(project, frontend.targets, (f) => lawFiles.has(f) || entries.has(f), (t) => relativeSpecifier(t.file, paths.entryOf(t.file)).replace(/\.ts$/, ".js"), show);
    return { types: reading.types, frontend, bypasses: found, sources: [...new Set([...frontend.targets.map((t) => t.file), ...lawFiles])] };
  });
}
