// Builds every example from a clean copy, twice: cold, then again with nothing changed.
// Prints a table and writes the figures as JSON, for bench/compare.ts.
//   bun bench/run.ts [--out figures.json] [--checkout <repo>] [--at-once 1] [--keep <dir>] [example ...]
// --checkout   the built checkout to measure, by default this one
// --at-once    builds side by side; times are steady only at 1
// --keep       a folder that gets each example's generated Bend files, report and printed output
import { atMost } from "../packages/core/src/at-most.ts";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { cliOf, copyExampleOf, examplesOf, GENERATED_FOLDER, measureBuild, type MeasuredBuild } from "../packages/ts/test/checkout.ts";
import { lawsWith, type BuildFigures, type ExampleFigures, type Figures, type Verdict } from "./results.ts";

/** The generated files --keep copies: what a build proved and how. */
const KEPT = ["proofs-ts.bend", "proven-ts.bend", "laws-ts.bend"];
const REPORT = "bend-ts.report.json";
/** The same inputs for every run's property checks. */
const SEED = "1";

const { values: asked, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string", default: "bench-figures.json" },
    checkout: { type: "string", default: resolve(import.meta.dir, "..") },
    "at-once": { type: "string", default: "1" },
    keep: { type: "string" },
  },
});
const root = resolve(asked.checkout);
const atOnce = Number(asked["at-once"]);
if (!Number.isInteger(atOnce) || atOnce < 1) throw new Error(`--at-once must be a whole number from 1, not ${asked["at-once"]}`);
if (!existsSync(cliOf(root))) throw new Error(`run \`bun run build\` in ${root} first`);
process.env.BEND_TS_SEED = SEED;

/** The folder in `dir` the build wrote its Bend files to, when it got that far. */
const bendFolder = (dir: string): string | undefined => [GENERATED_FOLDER, "bend"].map((f) => join(dir, f)).find((f) => existsSync(join(f, "laws-ts.bend")));

const namesIn = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].flatMap(([, names]) => names?.split(", ") ?? []);

/** What a build said of each law it stated. A passing build proves them all; a stopped one names those it did not prove. */
function verdicts(built: MeasuredBuild, dir: string): Record<string, Verdict> {
  const folder = bendFolder(dir);
  if (folder === undefined) return {};
  const open = new Set(namesIn(built.out, /couldn't find a proof for: (.+)$/gm));
  const refuted = new Set(namesIn(built.out, /^(?:bend-ts: )?this law is false: (\S+)/gm));
  const verdictOf = (law: string): Verdict => {
    if (refuted.has(law)) return "refuted";
    if (open.has(law)) return "open";
    return built.code === 0 || open.size > 0 ? "proven" : "unknown";
  };
  return Object.fromEntries(statedLaws(folder, dir, built).map((law) => [law, verdictOf(law)]));
}

/** The app's own laws: from the report, or, where the build stopped before one, from the statements it wrote, without the helper laws (`name.helper1`) among them. */
function statedLaws(folder: string, dir: string, built: MeasuredBuild): string[] {
  const report = built.code === 0 ? readFileSync(join(dir, REPORT), "utf8") : undefined;
  if (report === undefined) return namesIn(readFileSync(join(folder, "laws-ts.bend"), "utf8"), /^law (\w+):/gm);
  const read: unknown = JSON.parse(report);
  if (typeof read !== "object" || read === null || !("laws" in read) || !Array.isArray(read.laws)) throw new Error(`${dir}/${REPORT} lists no laws`);
  return read.laws.map((law: unknown) => {
    if (typeof law !== "object" || law === null || !("name" in law) || typeof law.name !== "string") throw new Error(`${dir}/${REPORT} has a law without a name`);
    return law.name;
  });
}

/** What a start of bend did, by its arguments. */
const purpose = (args: string): string => /--verdict|--check-only| -o |^version|^base/.exec(args)?.[0].trim() ?? "other";

const figuresOf = (built: MeasuredBuild, dir: string): BuildFigures => {
  const bend: Record<string, number> = {};
  for (const args of built.bend) bend[purpose(args)] = (bend[purpose(args)] ?? 0) + 1;
  return { code: built.code, ms: built.ms, steps: built.steps, bendStarts: built.bend.length, bend, laws: verdicts(built, dir) };
};

/** Copy what the build of `example` in `dir` generated into --keep's folder. */
function keep(example: string, dir: string, built: MeasuredBuild): void {
  if (asked.keep === undefined) return;
  const to = join(resolve(asked.keep), example);
  mkdirSync(to, { recursive: true });
  writeFileSync(join(to, "output.txt"), built.out);
  const folder = bendFolder(dir);
  const from = [...(folder === undefined ? [] : KEPT.map((f) => join(folder, f))), join(dir, REPORT)];
  for (const f of from) if (existsSync(f)) cpSync(f, join(to, f.slice(f.lastIndexOf("/") + 1)));
}

const work = mkdtempSync(join(tmpdir(), "bend-bench-"));
async function measure(example: string): Promise<ExampleFigures> {
  const dir = join(work, example);
  copyExampleOf(root, example, dir);
  const first = await measureBuild(root, dir);
  const cold = figuresOf(first, dir);
  keep(example, dir, first);
  const unchanged = figuresOf(await measureBuild(root, dir), dir);
  console.error(`${example}: cold ${(cold.ms / 1000).toFixed(1)} s, unchanged ${(unchanged.ms / 1000).toFixed(1)} s`);
  return { cold, unchanged };
}

const names = positionals.length ? positionals : examplesOf(root);
const commit = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();
const done = new Map<string, ExampleFigures>();
/** Write the figures so far, in the examples' order: a run that is stopped keeps what it measured. */
function save(): void {
  const examples = Object.fromEntries(names.flatMap((name) => { const figures = done.get(name); return figures ? [[name, figures] as const] : []; }));
  const figures: Figures = { commit, atOnce, examples };
  writeFileSync(asked.out, `${JSON.stringify(figures, null, 2)}\n`);
}
const inTurn = atMost(atOnce);
await Promise.all(names.map((name) => inTurn(async () => {
  done.set(name, await measure(name));
  save();
})));
rmSync(work, { recursive: true, force: true });

const seconds = (ms: number): string => (ms / 1000).toFixed(1);
const stepsText = (steps: BuildFigures["steps"]): string => Object.entries(steps).map(([name, ms]) => `${name}:${seconds(ms)}`).join(" ");
const row = (example: string, kind: string, b: BuildFigures) => ({
  example, build: kind, seconds: seconds(b.ms), "bend starts": b.bendStarts, proven: lawsWith(b, "proven"), open: lawsWith(b, "open"), refuted: lawsWith(b, "refuted"), exit: b.code, "seconds by step": stepsText(b.steps),
});
console.table([...done].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([name, { cold, unchanged }]) => [row(name, "cold", cold), row(name, "unchanged", unchanged)]));
console.log(`figures: ${resolve(asked.out)}`);
