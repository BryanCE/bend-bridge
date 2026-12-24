/**
 * The `bend-ts build` pipeline, usable from code as well as from the CLI. Each step is a file of its own; this one runs them in order.
 *
 *   plan     every path, from the config                                                  plan.ts
 *   same?    end at once when nothing the last build looked at changed                    whole-inputs.ts, lock.ts
 *   read     [1] stop at TypeScript's own errors, then read your types, functions, laws   read-app.ts
 *   sample   [2] run the laws against your own functions                                  checks.ts
 *   lower    [3] write the types, the functions and the laws as Bend                      translation.ts, bend-side.ts
 *   prove    [4] prove the laws file, then find a proof of each TS law and check them all prove.ts
 *   compile  [5] each Bend module with Bend's own compiler, beside the proving            compile.ts
 *   compare  [6] your functions with bend-ts's reading of them and with the translation,
 *            and find the changes no law catches                                          checks.ts, weak-laws.ts
 *   write    the report and the lock                                                      report.ts, lock.ts
 *
 * No TS file is written before every law is proven and every module compiled.
 *
 * @module
 */
import { declsByName, lawLimits, type Files, type InstalledBend } from "@bend-bridge/core";
import { resolve } from "node:path";
import { importsFrom, placeLibraries, stopAtMissing, writeModule, writeTypes, type Write } from "./bend-side.ts";
import { BuildError, stopAt } from "./build-error.ts";
import { propertyRuns, RUNS, type PropertyRuns, type RunTs } from "./checks.ts";
import { compileAll, outputsFrom, type Output } from "./compile.ts";
import type { Config } from "./config.ts";
import { hashesOf, lockChanges, lockText, parseLock, type Lock } from "./lock.ts";
import { claimOutputs, planOf, type Plan } from "./plan.ts";
import { NO_TYPESCRIPT } from "./project-typescript.ts";
import { proveOwnLaws, proveTranslation, type Proven, type ProveTools } from "./prove.ts";
import type * as ReadApp from "./read-app.ts";
import type { AppReading } from "./read-app.ts";
import { reportJson, reportLines, reportOf, type BuildReport, type Shown } from "./report.ts";
import { stepRecord } from "./step-record.ts";
import { translate, type Translation } from "./translation.ts";
import { weakLaws } from "./weak-laws.ts";
import { bendInputs, isSameWhole, wholeOf, type Disk, type Tools } from "./whole-inputs.ts";

/** What a build gives. `written` is empty for one that found nothing to do. */
export type BuildResult = { readonly proofStatus: string; readonly bendVersion: string; readonly written: readonly string[]; readonly isUnchanged: boolean };

/** What `bend-ts check` reads: a build's input, without what proving, comparing or writing takes. */
export type CheckInput = {
  readonly config: Config;
  /** The config file's absolute path; every path in the config is relative to its folder. */
  readonly configPath: string;
  readonly files: Files;
  /** What a folder holds, nothing for one that isn't there. */
  readonly list: Disk["list"];
  readonly bend: InstalledBend;
  /** The app's own TypeScript compiler binary (`projectTsc`), and its version. */
  readonly tsc: string;
  readonly typescript: string;
  /** This package: the runtime module the generated files import, its version, and a digest of its code, which tells two builds of one version apart. */
  readonly pkg: { readonly name: string; readonly version: string; readonly digest: string };
  /** The property runs' seed (printed with every failure, so it replays). */
  readonly seed: number;
};

/** What one build uses. */
export type BuildInput = CheckInput & {
  /** Runs the property runner with the app's module resolution. */
  readonly runTs: RunTs;
  /** Run every step, whatever the last build left. */
  readonly isForced: boolean;
  readonly log: (line: string) => void;
};

/** The step that needs the `typescript` package, an optional peer, loaded when there is something to read. */
async function loadReader(): Promise<typeof ReadApp> {
  try {
    return await import("./read-app.ts");
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ERR_MODULE_NOT_FOUND" && e.message.includes("typescript")) throw new BuildError(NO_TYPESCRIPT);
    throw e;
  }
}

/** The last good build's lock, when it is one. */
const lastLock = (files: Files, { lock }: Plan): Lock | undefined => parseLock(files.read(lock) ?? "");

const toolsOf = async ({ bend, pkg, typescript, seed }: CheckInput): Promise<Tools> => ({ bend: await bend.version(), bendTs: pkg.version, build: pkg.digest, typescript, seed });

/** The files the build of `last` wrote. */
const writtenBy = (last: Lock, { root }: Plan): readonly string[] => Object.keys(last.outputs).map((f) => resolve(root, f));

/** Whether the last build had all that is there now, and all it wrote is as it left it. */
function isUnchanged({ files, list }: CheckInput, plan: Plan, tools: Tools, last: Lock): boolean {
  const outputs = writtenBy(last, plan);
  const now = hashesOf(files.read, outputs, plan.show);
  return last.whole !== undefined && Object.entries(last.outputs).every(([f, hash]) => now[f] === hash) && isSameWhole({ files, list }, plan, tools, last.whole, outputs);
}

/** Every input the proof depends on: the config, the types, every source file the types, functions and laws depend on, the developer's Bend files with what they import, and their own proofs when there are any. */
function inputsOf(files: Files, plan: Plan, app: AppReading, isOutput: (file: string) => boolean): readonly string[] {
  const isTranslated = app.frontend.targets.length > 0 || app.frontend.lawExports.length > 0;
  const own = bendInputs(files, plan).filter((f) => !isOutput(f) && (f !== plan.translation.proofs || (isTranslated && files.read(f) !== undefined)));
  return [plan.configPath, ...(plan.typesFile === undefined ? [] : [plan.typesFile]), ...own, ...app.sources];
}

/** `files`, with each file of the app as TypeScript read it: one edited since makes the next build run. */
const asRead = (files: Files, { program: { texts } }: AppReading): Pick<Files, "read" | "identity"> => ({ read: (f) => texts.get(f) ?? files.read(f), identity: files.identity });

/** Both results, once both are done. The first's error comes before the second's. */
async function both<A, B>(first: Promise<A>, second: Promise<B>): Promise<readonly [A, B]> {
  await Promise.allSettled([first, second]);
  return [await first, await second];
}

/** Write `outputs`, then run `confirm` on them. If anything fails, every file is put back as it was. */
async function promote<A>(files: Files, write: Write, outputs: readonly Output[], confirm: () => Promise<A>): Promise<A> {
  const before = outputs.map(([f]) => [f, files.read(f)] as const);
  let isKept = false;
  try {
    for (const [f, text] of outputs) write(f, text);
    const confirmed = await confirm();
    isKept = true;
    return confirmed;
  } finally {
    if (!isKept)
      for (const [f, text] of before) {
        if (text === undefined) files.remove(f);
        else files.write(f, text);
      }
  }
}

/** The translation of what `app` selected; undefined when it selected nothing. Throws {@link BuildError}. */
function lowered({ frontend, types }: AppReading): Translation | undefined {
  if (!frontend.targets.length && !frontend.laws.length) return undefined;
  const translated = translate(frontend, types);
  if (translated.ok) return translated.translation;
  stopAt(translated.problems, (n) => `${n} problem(s) translating to Bend`);
  return undefined;
}

/** Compare the translation with the app's own functions, and run the laws on broken copies of each, side by side. */
async function compareAll({ types, frontend }: AppReading, translation: Translation, runs: PropertyRuns, seed: number): Promise<Pick<Shown, "compared" | "uncaught">> {
  const [compared, { uncaught, misread }] = await both(
    runs.compared(translation),
    Promise.resolve().then(() => weakLaws({ fns: frontend.fns, laws: frontend.laws, bounds: runs.bounds, decls: types.decls, seed, runs: RUNS })),
  );
  if (misread.length)
    throw new BuildError(`bend-ts read ${misread.length} law(s) differently from your TypeScript; this is a bug in bend-ts, please report it`, misread.map((m) => `  - ${m.law}: ${m.why}\n      on: ${m.args}`).join("\n\n"));
  return { compared, uncaught };
}

/**
 * Run the whole pipeline for one config. Progress lines go to `log`.
 * The Bend side (the types, the libraries, the translation) is written first, because Bend proves and
 * compiles against it; every TS-side file is written only after every proof and compile
 * succeeded, and taken back if anything then stops the comparison with the original, so a failed
 * build leaves the app's side as it was. Throws {@link BuildError} when the build stops.
 */
export async function build(input: BuildInput): Promise<BuildResult> {
  const { config, configPath, files, list, bend, tsc, runTs, pkg, seed, isForced, log } = input;
  const plan = planOf(config, configPath);
  const { show } = plan;
  const last = isForced ? undefined : lastLock(files, plan);
  const tools = await toolsOf(input);
  if (last && isUnchanged(input, plan, tools, last)) {
    log("nothing changed since the last build, so there is nothing to do (--force runs every step)");
    return { proofStatus: last.proofStatus, bendVersion: tools.bend, written: [], isUnchanged: true };
  }

  const { readApp, readingLine, selectedLines, stopAtProblems } = await loadReader();
  log(readingLine(plan));
  const app = await readApp({ files, plan, tsc, runtime: pkg.name, baseNames: bend.baseNames() }, { strict: true });
  stopAtProblems(app, plan);
  const { types, frontend } = app;
  const translation = lowered(app);
  for (const line of selectedLines(frontend)) log(line);

  const runs = propertyRuns({ files, runTs, runtime: pkg.name, seed }, plan, app);
  // The laws hold for the original TS before any Bend is written: a counterexample is cheapest here.
  if (translation) log(`[2] running ${frontend.laws.length} law(s) against your TS, ${RUNS} cases each (seed ${seed})`);
  const sampled = translation ? await runs.laws() : [];

  const libraries = placeLibraries(files, plan, types, translation);
  const outputPaths = claimOutputs(files, plan, { types, isTranslated: translation !== undefined, sources: app.sources, libraries: libraries.map(({ path }) => path) });
  // What this build is of, before it writes anything: a file edited from here on makes the next one run.
  const isOutput = (f: string): boolean => outputPaths.includes(f);
  const reading = { files: asRead(files, app), list };
  const inputs = hashesOf(reading.files.read, inputsOf(files, plan, app, isOutput), show);
  const whole = wholeOf(reading, plan, tools, app, outputPaths);
  if (!whole) log("    bend-ts can't find or read a tsconfig yours extends or refers to, so it can't tell when nothing changed: the next build will run too");

  const written = new Set<string>();
  const write: Write = (f, text) => {
    files.write(f, text);
    written.add(f);
  };
  writeTypes(write, log, plan, types, libraries);
  if (translation) {
    log(`[3] translating ${frontend.fns.length} function(s) to Bend`);
    writeModule(write, plan, translation, importsFrom(plan.translation.module, plan.bendTypes, libraries));
    log(`    -> ${show(plan.translation.module)}`);
  }
  stopAtMissing(files, plan);

  const steps = stepRecord(files, plan, [tools.bend, tools.build, config.verdict], last?.steps ?? {});
  const proving: ProveTools = { files, bend, write, log, steps };
  const prove = async (): Promise<Proven> => {
    const own = plan.laws === undefined ? [] : [await proveOwnLaws(proving, plan, plan.laws)];
    const { found, status } = translation ? await proveTranslation(proving, plan, app, translation, libraries) : { found: [], status: undefined };
    const statuses = new Set([...own, ...(status === undefined ? [] : [status])]);
    return { found, status: statuses.size ? [...statuses].join("; ") : "no laws file configured (functions are compiled but nothing was proven)" };
  };
  const lastOutputs = last?.outputs ?? {};
  const isLastOutput = (f: string): boolean => hashesOf(files.read, [f], show)[show(f)] === lastOutputs[show(f)];
  const [{ found, status: proofStatus }, compiled] = await both(prove(), compileAll({ files, bend, steps, isLastOutput }, plan, types, translation !== undefined));

  // Promote the whole bundle, then compare the translation with the original through it, and try
  // the laws on broken copies of each function. When any of that stops, the app keeps its last good build.
  const outputs = outputsFrom(files, plan, types, translation, compiled, { status: `${proofStatus}; Bend ${tools.bend}`, runtime: pkg.name }, log);
  const report = await promote(files, write, outputs, async (): Promise<BuildReport | undefined> => {
    log(`    codecs -> ${show(plan.codecs)}`);
    if (!translation) return undefined;
    log(`[6] comparing the translation with your TS on ${RUNS} generated inputs each`);
    const { compared, uncaught } = await compareAll(app, translation, runs, seed);
    return reportOf({ bend: tools.bend, bendTs: pkg.version, verdict: config.verdict }, frontend, { sampled, found, own: show(plan.translation.proofs), compared, bounds: runs.bounds, limits: lawLimits(frontend.laws, frontend.fns, declsByName(types)), uncaught });
  });
  if (report) {
    for (const line of reportLines(report)) log(line);
    write(plan.report, reportJson(report));
  }
  const lock: Lock = { bend: tools.bend, bendTs: pkg.version, proofStatus, inputs, outputs: hashesOf(files.read, written, show), steps: steps.keys(), ...(whole && { whole }) };
  write(plan.lock, lockText(lock));
  return { proofStatus, bendVersion: tools.bend, written: [...written], isUnchanged: false };
}

/**
 * Every change since the last build that its proof could rest on: an input or output edited, added or deleted, or another bend or
 * bend-ts. Empty when the build is current. Where nothing at all changed, it says so without opening TypeScript.
 */
export async function checkBuild(input: CheckInput): Promise<string[]> {
  const { config, configPath, files, bend, tsc, pkg } = input;
  const plan = planOf(config, configPath);
  const { show, lock } = plan;
  if (files.read(lock) === undefined) return [`no ${show(lock)}: run bend-ts build`];
  const last = lastLock(files, plan);
  if (!last) return [`${show(lock)} isn't a lock of this bend-ts: run bend-ts build`];
  const tools = await toolsOf(input);
  if (isUnchanged(input, plan, tools, last)) return [];
  const { readApp } = await loadReader();
  const app = await readApp({ files, plan, tsc, runtime: pkg.name, baseNames: bend.baseNames() }, { strict: false });
  const outputs = writtenBy(last, plan);
  return lockChanges(last, {
    bend: tools.bend,
    bendTs: pkg.version,
    inputs: hashesOf(files.read, inputsOf(files, plan, app, (f) => outputs.includes(f)), show),
    outputs: hashesOf(files.read, outputs, show),
  });
}
