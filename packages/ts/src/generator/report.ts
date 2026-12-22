/**
 * What a passing `bend-ts build` showed, law by law and function by function, as printed lines and
 * as JSON. The wording follows docs/PROVE-TS.md, "What gets claimed": a proof is about the Bend
 * translation, agreement with the original TS is about the inputs compared, and what is trusted is
 * named. Pure: nothing here reads or writes.
 *
 * @module
 */
import { INT_ALIAS, TRANSLATION_ALIASES, type How } from "@bend-bridge/core";
import { LOOP_BOUND_MAX, PAST_BEND_WHOLE, type Pairs } from "../runtime/check.ts";

/** The report file's name, beside bend-ts.json. */
export const REPORT_FILE = "bend-ts.report.json";

export type LawReport = {
  readonly name: string;
  /** The law's file and line, as messages show it. */
  readonly at: string;
  /** The functions it is about, by name. */
  readonly about: readonly string[];
  /**
   * Who proved it: bend-ts, with how it found the proof, or a proof the developer wrote, with its file.
   * `helpers`: how many laws bend-ts stated itself the proof uses; `how.uses` leaves those out.
   */
  readonly proof: { readonly by: "bend-ts"; readonly how: How; readonly helpers: number } | { readonly by: "you"; readonly file: string };
  /** The inputs the law ran on. `applied`: how many met its condition, all of them for a law without one. */
  readonly sampled: { readonly cases: number; readonly applied: number; readonly pairs: Pairs };
};

export type FunctionReport = {
  readonly name: string;
  readonly at: string;
  readonly laws: readonly string[];
  /**
   * `reading`: how many inputs bend-ts's reading agreed with the original on. `agreed`: how many the translation did.
   * `beyondBend`: how many were past compiled Bend's whole-number limit, so were not compared with the translation.
   * `small`: the parameters whose whole numbers were drawn small because they bound a loop, by name.
   */
  readonly compared: { readonly cases: number; readonly reading: number; readonly agreed: number; readonly beyondBend: number; readonly pairs: Pairs; readonly small: readonly string[] };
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

/** Names as a sentence lists them: `a`, `a and b`, `a, b and c`. */
const listed = (names: readonly string[]): string => [names.slice(0, -1).join(", "), ...names.slice(-1)].filter((part) => part !== "").join(" and ");

/** A law's or lemma's own name, without the alias a proof imports its file under. */
const ownName = (used: string): string => {
  const alias = [TRANSLATION_ALIASES.lemmas, TRANSLATION_ALIASES.strings, TRANSLATION_ALIASES.maps, INT_ALIAS, TRANSLATION_ALIASES.laws].find((a) => used.startsWith(`${a}.`));
  return alias === undefined ? used : used.slice(alias.length + 1);
};

const howText = ({ method, on, uses }: How): string => `by ${method}${on.length ? ` on ${listed(on)}` : ""}${uses.length ? `, using ${listed(uses.map(ownName))}` : ""}`;

const helpersText = (helpers: number): string => (helpers === 0 ? "" : `, with ${helpers === 1 ? "a helper law" : count(helpers, "helper law")} it stated itself`);

const proofText = (proof: LawReport["proof"]): string => {
  switch (proof.by) {
    case "bend-ts": return `proven by bend-ts, ${howText(proof.how)}${helpersText(proof.helpers)}`;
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

const readingText = ({ cases, reading }: FunctionReport["compared"]): string => `agreed on ${reading} of ${count(cases, "input")}`;

const beyondText = (beyondBend: number): string => {
  const were = beyondBend === 1 ? "was" : "were";
  return `${count(beyondBend, "input")} ${were} ${PAST_BEND_WHOLE} and ${were} not compared`;
};

const smallText = (small: readonly string[]): string => {
  const [were, bound] = small.length === 1 ? ["was", "it bounds"] : ["were", "they bound"];
  return `${listed(small)} ${were} drawn from 0 to ${LOOP_BOUND_MAX}, since ${bound} a loop`;
};

const translationText = ({ cases, agreed, beyondBend, pairs, small }: FunctionReport["compared"]): string =>
  [
    `agreed on ${agreed} of ${count(cases, "input")}, ${pairsText(pairs)}`,
    ...(beyondBend === 0 ? [] : [beyondText(beyondBend)]),
    ...(small.length === 0 ? [] : [smallText(small)]),
  ].join("; ");

const functionLines = (f: FunctionReport, laws: readonly LawReport[]): string[] => {
  const own = laws.filter((l) => f.laws.includes(l.name));
  return [
    `${f.name} (${f.at})`,
    "  runs: your original TypeScript",
    `  proven for its Bend translation: ${count(own.length, "law")}`,
    ...own.map(lawLine),
    `  compared with bend-ts's reading: ${readingText(f.compared)}`,
    `  compared with the translation: ${translationText(f.compared)}`,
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
