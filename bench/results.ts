// What bench/run.ts writes and bench/compare.ts reads.

/** What a build said of a law. `unknown`: the build stopped before it said. */
export const VERDICTS = ["proven", "open", "refuted", "unknown"] as const;
export type Verdict = (typeof VERDICTS)[number];

/** One build of one example. `bend` counts bend's starts by what each did. */
export type BuildFigures = {
  readonly code: number;
  readonly ms: number;
  readonly steps: Readonly<Record<string, number>>;
  readonly bendStarts: number;
  readonly bend: Readonly<Record<string, number>>;
  readonly laws: Readonly<Record<string, Verdict>>;
};
export type ExampleFigures = { readonly cold: BuildFigures; readonly unchanged: BuildFigures };
/** `atOnce` builds ran side by side, which is part of what the times mean. */
export type Figures = { readonly commit: string; readonly atOnce: number; readonly examples: Readonly<Record<string, ExampleFigures>> };

const isTable = (x: unknown): x is Readonly<Record<string, unknown>> => typeof x === "object" && x !== null && !Array.isArray(x);
const isVerdict = (x: unknown): x is Verdict => VERDICTS.some((v) => v === x);

/** `x`'s entries, each read by `read`; throws where `x` is not a table. */
const tableOf = <A>(x: unknown, where: string, read: (v: unknown, where: string) => A): Record<string, A> => {
  if (!isTable(x)) throw new Error(`${where}: not a table`);
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, read(v, `${where}.${k}`)]));
};
const numberOf = (x: unknown, where: string): number => {
  if (typeof x !== "number") throw new Error(`${where}: not a number`);
  return x;
};
const verdictOf = (x: unknown, where: string): Verdict => {
  if (!isVerdict(x)) throw new Error(`${where}: not a verdict`);
  return x;
};
const buildOf = (x: unknown, where: string): BuildFigures => {
  if (!isTable(x)) throw new Error(`${where}: no build`);
  return {
    code: numberOf(x.code, `${where}.code`),
    ms: numberOf(x.ms, `${where}.ms`),
    steps: tableOf(x.steps, `${where}.steps`, numberOf),
    bendStarts: numberOf(x.bendStarts, `${where}.bendStarts`),
    bend: tableOf(x.bend, `${where}.bend`, numberOf),
    laws: tableOf(x.laws, `${where}.laws`, verdictOf),
  };
};

/** The figures in a file bench/run.ts wrote. Throws, naming the field, when `text` is something else. */
export function parseFigures(text: string): Figures {
  const x: unknown = JSON.parse(text);
  if (!isTable(x) || typeof x.commit !== "string") throw new Error("not a file bench/run.ts wrote");
  const exampleOf = (e: unknown, where: string): ExampleFigures => {
    if (!isTable(e)) throw new Error(`${where}: not an example`);
    return { cold: buildOf(e.cold, `${where}.cold`), unchanged: buildOf(e.unchanged, `${where}.unchanged`) };
  };
  return { commit: x.commit, atOnce: numberOf(x.atOnce, "atOnce"), examples: tableOf(x.examples, "examples", exampleOf) };
}

/** How many of a build's laws got `verdict`. */
export const lawsWith = (build: BuildFigures, verdict: Verdict): number => Object.values(build.laws).filter((v) => v === verdict).length;
