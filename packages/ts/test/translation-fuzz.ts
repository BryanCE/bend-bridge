// Random functions in the subset bend-ts translates, each run three ways on the same inputs: the
// original, core's reading of it, and the compiled Bend. Each also has a law that states one result the
// original gave, so Bend's checker has to compute the same value. Any difference is a wrong translation.
// translation-fuzz.test.ts runs a few functions of a fixed seed, and bench/fuzz.ts as many as asked.
import { atMost, runHost } from "@bend-bridge/core";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { BendRuntimeError } from "../src/runtime/index.ts";
import { same, show } from "../src/runtime/equality.ts";
import { buildBeside, importGenerated, projectOf } from "./helpers.ts";
import { DECLARATIONS, inputOf, makeProgram, prng, smaller, sourceOf, type Program } from "./program-maker.ts";
import { readProject, typesOf } from "./read.ts";

/** Functions built together: one build costs about the same for one as for many. */
const TOGETHER = 24;
/** Batches under way at once. */
const BATCHES = 3;
/** Inputs each function runs on, besides those the build draws. */
const INPUTS = 60;
/** What Bend, or a codec reading its result, says of a whole number past what compiled Bend holds. */
const PAST_BEND = /a Nat past the largest immediate|^an Int result -\d+ is past/;

type Verdict = { readonly kind: "agrees" } | { readonly kind: "refused" | "differs"; readonly why: string };
type Fn = (...args: readonly unknown[]) => unknown;

const IMPORTS = 'import type { Int, Nat } from "@bend-bridge/ts";\nimport type { Item, Shape, Side } from "./types.ts";\n';
/** The line of the source file the first function is on: each is on a line of its own, so a line names it. */
const FIRST_LINE = IMPORTS.split("\n").length;
const nameOf = (i: number): string => `f${i}`;

/** Inputs for `program`, the same ones each time. */
const inputsOf = (program: Program): unknown[][] => {
  const r = prng(1);
  return Array.from({ length: INPUTS }, () => program.params.map((p) => inputOf(r, p.type)));
};

let projects = 0;
/** The original functions, run from a file of their own before any build sees them. */
async function originalsOf(sources: readonly string[]): Promise<{ readonly dir: string; readonly originals: Record<string, Fn> }> {
  const dir = projectOf(`fuzz-${projects++}`, "fuzz", IMPORTS + sources.join("\n"), "");
  writeFileSync(join(dir, "src", "types.ts"), DECLARATIONS);
  return { dir, originals: await importGenerated<Record<string, Fn>>(join(dir, "src", "fuzz.ts")) };
}

/** `run`'s value, or why it has none. */
const attempt = (run: () => unknown): { readonly value: unknown } | { readonly threw: string } => {
  try {
    return { value: run() };
  } catch (error) {
    return { threw: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
};

/** What a stopped build says of one function or its law, by the pattern that finds it: `named` is what the first group holds, and the second says why. */
const SAID: readonly { readonly kind: "refused" | "differs"; readonly pattern: RegExp; readonly named: "source line" | "law line" | "function" }[] = [
  { kind: "refused", named: "source line", pattern: /^ {2}- src\/fuzz\.ts:(\d+).*\n((?: {6}.*\n?)+)/gm },
  { kind: "refused", named: "law line", pattern: /^ {2}- src\/fuzz\.laws\.ts:(\d+).*\n((?: {6}.*\n?)+)/gm },
  { kind: "differs", named: "function", pattern: /^ {2}- f(\d+): (.*\n {6}on: .*)/gm },
  { kind: "differs", named: "function", pattern: /^(?:bend-ts: )?this law is false: law_f(\d+) .*\n((?: {2}.*\n?)+)/gm },
  { kind: "differs", named: "function", pattern: /^ {4}# law law_f(\d+):\n([\s\S]*?)(?=\n {2}prove it by hand)/gm },
];
/** Lines above the first law: the two imports. */
const FIRST_LAW_LINE = 3;

/** The verdicts `out`, printed by a build that stopped, gives of the functions of the programs `taken`, by index. */
function verdictsIn(out: string, taken: readonly number[]): ReadonlyMap<number, Verdict> {
  const indexOf = { "source line": (n: number) => taken[n - FIRST_LINE], "law line": (n: number) => taken[n - FIRST_LAW_LINE], function: (n: number) => n };
  const verdicts = new Map<number, Verdict>();
  for (const { kind, named, pattern } of SAID)
    for (const [, number = "", why = ""] of out.matchAll(pattern)) {
      const i = indexOf[named](Number(number));
      if (i !== undefined && !verdicts.has(i)) verdicts.set(i, { kind, why: why.trim() });
    }
  return verdicts;
}

/** A law for each function: what the original gives for its first input. */
const lawsOf = (taken: readonly number[], programs: readonly Program[], originals: Readonly<Record<string, Fn>>): string => {
  const laws = taken.map((i) => {
    const [args = []] = inputsOf(programs[i]!);
    return `export const law_${nameOf(i)} = law(() => eq(${nameOf(i)}(${args.map(show).join(", ")}), ${show(originals[nameOf(i)]?.(...args))}));`;
  });
  return `import { eq, law } from "@bend-bridge/ts";\nimport { ${taken.map(nameOf).join(", ")} } from "./fuzz.ts";\n${laws.join("\n")}\n`;
};

/** Build the programs `taken` together: the verdict on each one this settles. It settles none where the build stops and names no function. */
async function settle(programs: readonly Program[], taken: readonly number[]): Promise<{ readonly verdicts: ReadonlyMap<number, Verdict>; readonly out: string }> {
  const { dir, originals } = await originalsOf(taken.map((i) => sourceOf(programs[i]!, nameOf(i))));
  // A smaller version may read a local that is gone.
  const broken = taken.filter((i) => inputsOf(programs[i]!).some((args) => "threw" in attempt(() => originals[nameOf(i)]?.(...args))));
  if (broken.length) return { verdicts: new Map(broken.map((i) => [i, { kind: "refused", why: "the original throws" }])), out: "" };
  writeFileSync(join(dir, "src", "fuzz.laws.ts"), lawsOf(taken, programs, originals));
  const { code, out } = await buildBeside(dir, 1);
  if (code !== 0) return { verdicts: verdictsIn(out, taken), out };
  const verdicts = new Map<number, Verdict>();
  for (const i of taken) verdicts.set(i, await ranAlike(dir, programs[i]!, nameOf(i), originals));
  return { verdicts, out };
}

/** What each of `programs` came to, in order. The build is asked again without the functions it refused or found wrong, until it takes the rest. */
async function verdictsOf(programs: readonly Program[]): Promise<Verdict[]> {
  const known = new Map<number, Verdict>();
  const decide = async (taken: readonly number[]): Promise<void> => {
    if (taken.length === 0) return;
    const { verdicts, out } = await settle(programs, taken);
    for (const [i, verdict] of verdicts) known.set(i, verdict);
    if (verdicts.size) return decide(taken.filter((i) => !known.has(i)));
    const [first, ...others] = taken;
    if (first !== undefined && others.length === 0) {
      known.set(first, { kind: "differs", why: `the build fails:\n${out.trim().split("\n").slice(-25).join("\n")}` });
      return;
    }
    // The output names no function: each half is built apart until the one it is about is alone.
    const half = Math.ceil(taken.length / 2);
    await decide(taken.slice(0, half));
    await decide(taken.slice(half));
  };
  await decide(programs.map((_, i) => i));
  return programs.map((_, i) => known.get(i) ?? { kind: "differs", why: "no verdict" });
}

const readings = new Map<string, Promise<Awaited<ReturnType<typeof readingIn>>>>();
async function readingIn(dir: string) {
  const [{ fns }, { decls }] = [await readProject(dir, ["src/fuzz.ts"]), await typesOf(join(dir, "src", "types.ts"), new Set())];
  return { fns: new Map(fns.map((f) => [f.id, f])), decls: new Map(decls.map((d) => [d.name, d])) };
}
/** Core's reading of the project in `dir`, read once. */
const readingOf = (dir: string) => {
  const known = readings.get(dir) ?? readingIn(dir);
  readings.set(dir, known);
  return known;
};

/** Run `name` of the built project in `dir` all three ways on inputs of its own. */
async function ranAlike(dir: string, program: Program, name: string, originals: Readonly<Record<string, Fn>>): Promise<Verdict> {
  const { proven } = await importGenerated<{ proven: Record<string, Fn> }>(join(dir, "bend-ts", "proven.gen.ts"));
  const { fns, decls } = await readingOf(dir);
  for (const args of inputsOf(program)) {
    const original = attempt(() => originals[name]?.(...args));
    const on = `\n      on: ${args.map(show).join(", ")}`;
    if ("threw" in original) return { kind: "differs", why: `the original threw ${original.threw}${on}` };
    const reading = runHost(fns, decls, `src/fuzz.ts#${name}`, args);
    // Past 2^53 - 1 JavaScript rounds, and nothing is claimed.
    if (reading.kind === "inexact") continue;
    if (reading.kind === "stuck") return { kind: "differs", why: `the reading stopped: ${reading.why}; the original gave ${show(original.value)}${on}` };
    if (!same(reading.value, original.value)) return { kind: "differs", why: `the reading gave ${show(reading.value)}, the original ${show(original.value)}${on}` };
    try {
      const compiled = proven[name]?.(...args);
      if (!same(compiled, original.value)) return { kind: "differs", why: `the compiled Bend gave ${show(compiled)}, the original ${show(original.value)}${on}` };
    } catch (error) {
      // Compiled Bend stops at a whole number past 2^48 - 1, and the report counts those inputs apart.
      if (error instanceof BendRuntimeError && PAST_BEND.test(error.reason)) continue;
      return { kind: "differs", why: `the compiled Bend threw ${String(error)}, the original gave ${show(original.value)}${on}` };
    }
  }
  return { kind: "agrees" };
}

/** The smallest version of `program` found that still differs. */
async function smallest(program: Program, why: string): Promise<string> {
  const tries = smaller(program);
  for (let from = 0; from < tries.length; from += TOGETHER) {
    const batch = tries.slice(from, from + TOGETHER);
    const verdicts = await verdictsOf(batch);
    const at = verdicts.findIndex((v) => v.kind === "differs");
    const [next, verdict] = [batch[at], verdicts[at]];
    if (next && verdict?.kind === "differs") return smallest(next, verdict.why);
  }
  return `${sourceOf(program, "f")}\n  ${why}`;
}

/** What a run found. `wrong` holds the smallest version found of each function that differs, and `refusals` how often each was given. */
export type Fuzzed = { readonly counted: Readonly<Record<Verdict["kind"], number>>; readonly wrong: readonly string[]; readonly refusals: ReadonlyMap<string, number> };

/** Make and compare `functions` random functions from `seed`. `found` hears of each one that differs as soon as it is as small as it gets. */
export async function fuzz(functions: number, seed: number, found: (wrong: string) => void = () => undefined): Promise<Fuzzed> {
  const programs = Array.from({ length: functions }, (_, i) => makeProgram(prng(seed * 1_000_003 + i)));
  const counted = { agrees: 0, refused: 0, differs: 0 };
  const wrong: string[] = [];
  const refusals = new Map<string, number>();
  const inTurn = atMost(BATCHES);
  await Promise.all(Array.from({ length: Math.ceil(functions / TOGETHER) }, (_, n) => inTurn(async () => {
    const batch = programs.slice(n * TOGETHER, (n + 1) * TOGETHER);
    for (const [i, verdict] of (await verdictsOf(batch)).entries()) {
      counted[verdict.kind]++;
      if (verdict.kind === "refused") refusals.set(verdict.why, (refusals.get(verdict.why) ?? 0) + 1);
      if (verdict.kind !== "differs") continue;
      const least = await smallest(batch[i]!, verdict.why);
      wrong.push(least);
      found(least);
    }
  })));
  return { counted, wrong, refusals };
}
