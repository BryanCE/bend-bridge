/**
 * What a passing `bend-ts build` showed, law by law and function by function, as printed lines and
 * as JSON. The wording follows docs/PROVE-TS.md, "What gets claimed": a proof is about the Bend
 * translation, agreement with the original TS is about the inputs compared, and what is trusted is
 * named. Pure: nothing here reads or writes.
 *
 * @module
 */
import { PAST_BEND_NAT, type Pairs } from "../runtime/check.ts";

/** The report file's name, beside bend-ts.json. */
export const REPORT_FILE = "bend-ts.report.json";

export type LawReport = {
  readonly name: string;
  /** The law's file and line, as messages show it. */
  readonly at: string;
  /** The functions it is about, by name. */
  readonly about: readonly string[];
  /** Who proved it: bend-ts, with how in plain words ("by computation", "by cases on e"), or a proof the developer wrote, with its file. */
  readonly proof: { readonly by: "bend-ts"; readonly how: string } | { readonly by: "you"; readonly file: string };
  /** The inputs the law ran on. `applied`: how many met its condition, all of them for a law without one. */
  readonly sampled: { readonly cases: number; readonly applied: number; readonly pairs: Pairs };
};

export type FunctionReport = {
  readonly name: string;
  readonly at: string;
  readonly laws: readonly string[];
  /** `beyondBend`: how many inputs were past compiled Bend's Nat limit, so were not compared. */
  readonly compared: { readonly cases: number; readonly agreed: number; readonly beyondBend: number; readonly pairs: Pairs };
  /** Deliberate changes to the function that every law still accepted, each in plain words. Undefined when the check didn't run. */
  readonly uncaught: readonly string[] | undefined;
};

export type BuildReport = {
  readonly bend: string;
  readonly bendTs: string;
  readonly verdict: boolean;
  readonly laws: readonly LawReport[];
  readonly functions: readonly FunctionReport[];
};

/** A number with its noun, plural unless there is one. */
const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? "" : "s"}`;

const pairsText = ({ covered, of }: Pairs): string => `${covered} of ${count(of, "case pair")}`;

const proofText = (proof: LawReport["proof"]): string => {
  switch (proof.by) {
    case "bend-ts": return `proven by bend-ts, ${proof.how}`;
    case "you": return `proven by your proof in ${proof.file}`;
  }
};

const heldText = ({ cases, applied }: LawReport["sampled"]): string =>
  applied === cases ? `held on ${count(cases, "sampled input")}` : `held on the ${applied} of ${count(cases, "sampled input")} its condition applied to`;

const lawLine = ({ name, at, proof, sampled }: LawReport): string =>
  `    ${name} (${at}): ${proofText(proof)}; ${heldText(sampled)}, ${pairsText(sampled.pairs)}`;

const uncaughtLines = (uncaught: FunctionReport["uncaught"]): string[] => {
  if (uncaught === undefined) return [];
  if (uncaught.length === 0) return ["  every deliberate change was caught by a law"];
  return [`  changes no law catches: ${uncaught.length}`, ...uncaught.map((change) => `    ${change}`)];
};

const comparedText = ({ cases, agreed, beyondBend, pairs }: FunctionReport["compared"]): string => {
  const agreement = `agreed on ${agreed} of ${count(cases, "input")}, ${pairsText(pairs)}`;
  if (beyondBend === 0) return agreement;
  return `${agreement}; ${count(beyondBend, "input")} ${beyondBend === 1 ? "was" : "were"} ${PAST_BEND_NAT} and ${beyondBend === 1 ? "was" : "were"} not compared`;
};

const functionLines = (f: FunctionReport, laws: readonly LawReport[]): string[] => {
  const own = laws.filter((l) => f.laws.includes(l.name));
  return [
    `${f.name} (${f.at})`,
    "  runs: your original TypeScript",
    `  proven for its Bend translation: ${count(own.length, "law")}`,
    ...own.map(lawLine),
    `  compared with the translation: ${comparedText(f.compared)}`,
    ...uncaughtLines(f.uncaught),
  ];
};

const trustedLine = ({ bend, verdict }: BuildReport): string =>
  `trusted, not proven: bend-ts's reading of your TypeScript, Bend ${bend} ${verdict ? "and its kernel check (--verdict)" : "(its checker only: --verdict is off)"}`;

/** The report as the lines `bend-ts build` prints. */
export function reportLines(r: BuildReport): string[] {
  return [...r.functions.flatMap((f) => functionLines(f, r.laws)), trustedLine(r)];
}

/** Each object with its keys sorted, so the text doesn't depend on the order the build filled them in. */
const sortedKeys = (_key: string, v: unknown): unknown =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v;

/** The report as JSON text, stable across runs: keys in a fixed order, two-space indent, a final newline. */
export function reportJson(r: BuildReport): string {
  return `${JSON.stringify(r, sortedKeys, 2)}\n`;
}
