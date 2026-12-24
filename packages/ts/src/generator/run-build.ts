/**
 * Every step of a build that has something to do. `build.ts` loads it once it knows that something changed, so a build with nothing to
 * do waits for none of this.
 *
 * @module
 */
import { declsByName, lawLimits } from "@bend-bridge/core";
import { resolve } from "node:path";
import { digestOfText, type Files } from "@bend-bridge/core/host";
import { importsFrom, placeLibraries, stopAtMissing, writeModule, writeTypes, type Write } from "./bend-side.ts";
import { BuildError, stopAt } from "./build-error.ts";
import type { BuildInput, BuildResult } from "./build.ts";
import { propertyRuns, RUNS, type PropertyRuns } from "./checks.ts";
import { compileAll, outputsFrom, type Output } from "./compile.ts";
import { hashesOf, lockText, type Lock } from "./lock.ts";
import { claimOutputs, ignoreGenerated, type Plan } from "./plan.ts";
import { proveOwnLaws, proveTranslation, type Proven, type ProveTools } from "./prove.ts";
import type * as ReadApp from "./read-app.ts";
import type { AppReading } from "./read-app.ts";
import { reportJson, reportLines, reportOf, type BuildReport, type Shown } from "./report.ts";
import { stepRecord } from "./step-record.ts";
import { translate, type Translation } from "./translation.ts";
import { weakLaws } from "./weak-laws.ts";
import { bendInputs, proofInputs, wholeOf, type Tools } from "./whole-inputs.ts";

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
 * Remove what the last build wrote and this one didn't: a report or a proven module that stays would still say what was proven then.
 * A file that was edited since, or that this build reads, stays.
 */
function removeOld(files: Files, { root }: Plan, last: Lock, isKept: (file: string) => boolean, log: (line: string) => void): void {
  for (const [f, hash] of Object.entries(last.outputs)) {
    const path = resolve(root, f);
    const text = isKept(path) ? undefined : files.read(path);
    if (text === undefined) continue;
    const isAsWritten = digestOfText(text) === hash;
    if (isAsWritten) files.remove(path);
    log(isAsWritten ? `    removed ${f}: this build no longer writes it` : `    ${f} is from an earlier build, and stays as it was edited since`);
  }
}

/** What `build.ts` knows once it has something to do: the plan, the versions, and the last good build's lock. */
export type Start = { readonly plan: Plan; readonly tools: Tools; readonly last: Lock | undefined };

/**
 * Run every step. The Bend side (the types, the libraries, the translation) is written first, because Bend proves and compiles
 * against it; every TS-side file is written only after every proof and compile succeeded, and taken back if anything then stops the
 * comparison with the original, so a failed build leaves the app's side as it was. Throws {@link BuildError} when the build stops.
 */
export async function runBuild(input: BuildInput, { plan, tools, last }: Start, { readApp, readingLine, selectedLines, stopAtProblems }: typeof ReadApp): Promise<BuildResult> {
  const { config, configPath, configText, files, disk, hashes, bend, tsc, runTs, pkg, seed, startThread, checksAtOnce, isForced, log } = input;
  const { show } = plan;
  log(readingLine(plan));
  const { since, hashes: hashesOfRead } = await hashes.beforeReading();
  const app = await readApp({ files, disk, plan, tsc, runtime: pkg.name, baseNames: bend.baseNames() }, { strict: true });
  stopAtProblems(app, plan);
  const { types, frontend } = app;
  const translation = lowered(app);
  for (const line of selectedLines(frontend)) log(line);

  const runs = propertyRuns({ files, runTs, runtime: pkg.name, seed }, plan, app);
  const libraries = placeLibraries(files, plan, types, translation);
  const writing = { types, isTranslated: translation !== undefined, sources: app.sources, libraries: libraries.map(({ path }) => path) };
  const outputs = claimOutputs(files, plan, writing);
  // What this build is of, before it writes or runs anything: whatever changed since it started reading makes the next one run.
  const hashOf = hashesOfRead(new Map([...app.program.texts, [configPath, configText]]));
  const bendFiles = bendInputs(files, plan);
  const [inputs, whole] = await Promise.all([
    hashesOf(hashOf, proofInputs(files, plan, app, { bend: bendFiles, outputs }), show),
    wholeOf({ hashOf, ...disk }, plan, tools, app, { bend: bendFiles, outputs, since }),
  ]);
  if (typeof whole === "string") log(`    ${whole}, so the next build will run too`);

  // The laws hold for the original TS before any Bend is written: a counterexample is cheapest here.
  if (translation) log(`[2] running ${frontend.laws.length} law(s) against your TS, ${RUNS} cases each (seed ${seed})`);
  const sampled = translation ? await runs.laws() : [];
  ignoreGenerated(files, plan, writing, outputs);

  const written = new Map<string, string>();
  const write: Write = (f, text) => {
    files.write(f, text);
    written.set(f, text);
  };
  writeTypes(write, log, plan, types, libraries);
  if (translation) {
    log(`[3] translating ${frontend.fns.length} function(s) to Bend`);
    writeModule(write, plan, translation, importsFrom(plan.translation.module, plan.bendTypes, libraries));
    log(`    -> ${show(plan.translation.module)}`);
  }
  stopAtMissing(files, plan);

  const steps = stepRecord(files, plan, [tools.bend, tools.build, config.verdict], isForced ? {} : (last?.steps ?? {}));
  const proving: ProveTools = { files, bend, startThread, checksAtOnce, write, log, steps };
  const prove = async (): Promise<Proven> => {
    const own = plan.laws === undefined ? [] : [await proveOwnLaws(proving, plan, plan.laws)];
    const { found, status } = translation ? await proveTranslation(proving, plan, app, translation, libraries) : { found: [], status: undefined };
    const statuses = new Set([...own, ...(status === undefined ? [] : [status])]);
    return { found, status: statuses.size ? [...statuses].join("; ") : "no laws file configured (functions are compiled but nothing was proven)" };
  };
  const lastOutputs = last?.outputs ?? {};
  const lastOutput = (f: string): string | undefined => {
    const text = files.read(f);
    return text !== undefined && digestOfText(text) === lastOutputs[show(f)] ? text : undefined;
  };
  const [{ found: proofs, status: proofStatus }, compiled] = await both(prove(), compileAll({ files, bend, steps, lastOutput }, plan, types, translation !== undefined));

  // Promote the whole bundle, then compare the translation with the original through it, and try
  // the laws on broken copies of each function. When any of that stops, the app keeps its last good build.
  const bundle = outputsFrom(files, plan, types, translation, compiled, { status: `${proofStatus}; Bend ${tools.bend}`, runtime: pkg.name }, log);
  const report = await promote(files, write, bundle, async (): Promise<BuildReport | undefined> => {
    log(`    codecs -> ${show(plan.codecs)}`);
    if (!translation) return undefined;
    log(`[6] comparing the translation with your TS on ${RUNS} generated inputs each`);
    const { compared, uncaught } = await compareAll(app, translation, runs, seed);
    return reportOf({ bend: tools.bend, bendTs: pkg.version, verdict: config.verdict }, frontend, { sampled, found: proofs, own: show(plan.translation.proofs), compared, bounds: runs.bounds, limits: lawLimits(frontend.laws, frontend.fns, declsByName(types)), uncaught });
  });
  if (report) {
    for (const line of reportLines(report)) log(line);
    write(plan.report, reportJson(report));
  }
  if (last) removeOld(files, plan, last, (path) => written.has(path) || Object.hasOwn(inputs, show(path)), log);
  // The hash of what was written, not of what is there: an output edited since is one the next build finds changed.
  const outputHashes = await hashesOf((f) => Promise.resolve(digestOfText(written.get(f) ?? "")), written.keys(), show);
  const lock: Lock = { bend: tools.bend, bendTs: pkg.version, typescript: tools.typescript, proofStatus, inputs, outputs: outputHashes, steps: steps.keys(), ...(typeof whole !== "string" && { whole }) };
  write(plan.lock, lockText(lock));
  return { proofStatus, bendVersion: tools.bend, written: [...written.keys()], isUnchanged: false };
}
