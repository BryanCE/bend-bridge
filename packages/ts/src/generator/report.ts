/**
 * What a passing `bend-ts build` showed, law by law and function by function, as printed lines and
 * as JSON. The wording follows docs/PROVE-TS.md, "What gets claimed": a proof is about the Bend
 * translation, agreement with the original TS is about the inputs compared, and what is trusted is
 * named. Pure: nothing here reads or writes.
 *
 * @module
 */
import { INT_ALIAS, SAFE_MAX, TRANSLATION_ALIASES, type FoundProof, type How, type Limit, type LoopBounds } from "@bend-bridge/core";
import { LOOP_BOUND_MAX } from "../runtime/cases.ts";
import { PAST_BEND_STACK, PAST_BEND_WHOLE, PAST_EXACT, type CheckReport, type Pairs } from "../runtime/check.ts";
import { entryOf } from "./checks.ts";
import type { Frontend } from "./read-functions.ts";
import { lawTargets, selectedFns } from "./translation.ts";
import type { WeakLaws } from "./weak-laws.ts";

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
  /**
   * What the law needs to say something of the TypeScript: each operation, as the source writes it, whose result bend-ts could not show to stay
   * within the whole numbers JavaScript holds exactly. Empty for a law that holds for every input of its types.
   */
  readonly limits: readonly { readonly what: string; readonly at: string }[];
  /** The inputs the law ran on. `applied`: how many met its condition, all of them for a law without one. `beyondExact`: how many went past one of its `limits`, so were not run. */
  readonly sampled: { readonly cases: number; readonly applied: number; readonly beyondExact: number; readonly pairs: Pairs };
};

export type FunctionReport = {
  readonly name: string;
  readonly at: string;
  readonly laws: readonly string[];
  /**
   * `reading`: how many inputs bend-ts's reading agreed with the original on. `agreed`: how many the translation did.
   * `beyondBend`: how many were past compiled Bend's whole-number limit, so were not compared with the translation.
   * `beyondStack`: how many compiled Bend ran out of call stack on, so were not compared with it either.
   * `beyondExact`: how many took a whole number past what JavaScript holds exactly, so were not compared at all.
   * `small`: the parameters whose whole numbers were drawn small because they bound a loop, by name.
   */
  readonly compared: { readonly cases: number; readonly reading: number; readonly agreed: number; readonly beyondBend: number; readonly beyondStack: number; readonly beyondExact: number; readonly pairs: Pairs; readonly small: readonly string[] };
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

/** What a build's steps showed: the laws' runs, the proofs found (every other law is proven in `own`, the developer's proofs file), the comparison, the parameters that bound a loop, what each law needs to stay exact, and the changes no law catches. */
export type Shown = {
  readonly sampled: CheckReport["laws"];
  readonly found: readonly FoundProof[];
  readonly own: string;
  readonly compared: CheckReport["compared"];
  readonly bounds: LoopBounds;
  readonly limits: ReadonlyMap<string, readonly Limit[]>;
  readonly uncaught: WeakLaws["uncaught"];
};

/** The build's report: each law and selected function of `frontend`, with what the steps showed about it. */
export function reportOf(tools: Pick<BuildReport, "bend" | "bendTs" | "verdict">, frontend: Frontend, { sampled, found, own, compared, bounds, limits, uncaught }: Shown): BuildReport {
  const selected = selectedFns(frontend).map(({ fn }) => fn);
  const hows = new Map(found.map(({ law, how }) => [law.name, how]));
  const helpers = new Set(found.flatMap(({ law, helps }) => (helps ? [`${TRANSLATION_ALIASES.laws}.${law.name}`] : [])));
  const proofOf = (name: string): LawReport["proof"] => {
    const how = hows.get(name);
    if (!how) return { by: "you", file: own };
    const uses = how.uses.filter((used) => !helpers.has(used));
    return { by: "bend-ts", how: { ...how, uses }, helpers: how.uses.length - uses.length };
  };
  const laws = frontend.laws.map((l): LawReport => {
    const calls = lawTargets(l);
    const { cases, applied, beyondExact, pairs } = entryOf(sampled, l.name);
    return { name: l.name, at: l.at, about: selected.filter((f) => calls.has(f.id)).map((f) => f.name), proof: proofOf(l.name), limits: (limits.get(l.name) ?? []).map(({ what, at }) => ({ what, at })), sampled: { cases, applied, beyondExact, pairs } };
  });
  const functions = selected.map((f): FunctionReport => {
    const { cases, reading, agreed, beyondBend, beyondStack, beyondExact, pairs } = entryOf(compared, f.name);
    return { name: f.name, at: f.at, laws: laws.filter((l) => l.about.includes(f.name)).map((l) => l.name), compared: { cases, reading, agreed, beyondBend, beyondStack, beyondExact, pairs, small: [...(bounds.fns.get(f.id) ?? [])] }, uncaught: uncaught.get(f.id) };
  });
  return { ...tools, laws, functions };
}

/** A number with its noun, plural unless there is one. */
const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** How many inputs are `past` a limit. */
const pastText = (inputs: number, past: string): string => `${count(inputs, "input")} ${inputs === 1 ? "was" : "were"} ${past}`;

const pairsText = ({ covered, of }: Pairs): string => `${covered} of ${count(of, "case pair")}`;

/** Names as a sentence lists them: `a`, `a and b`, `a, b and c`. */
export const inWords = (names: readonly string[]): string => [names.slice(0, -1).join(", "), ...names.slice(-1)].filter((part) => part !== "").join(" and ");

/** A law's or lemma's own name, without the alias a proof imports its file under. */
const ownName = (used: string): string => {
  const alias = [...Object.values(TRANSLATION_ALIASES), INT_ALIAS].find((a) => used.startsWith(`${a}.`));
  return alias === undefined ? used : used.slice(alias.length + 1);
};

const howText = ({ method, on, uses }: How): string => `by ${method}${on.length ? ` on ${inWords(on)}` : ""}${uses.length ? `, using ${inWords(uses.map(ownName))}` : ""}`;

const helpersText = (helpers: number): string => (helpers === 0 ? "" : `, with ${helpers === 1 ? "a helper law" : count(helpers, "helper law")} it stated itself`);

const proofText = (proof: LawReport["proof"]): string => {
  switch (proof.by) {
    case "bend-ts": return `proven by bend-ts, ${howText(proof.how)}${helpersText(proof.helpers)}`;
    case "you": return `proven by your proof in ${proof.file}`;
  }
};

/** `text`, which counts the inputs that stay exact, and then how many don't; `text` alone where all do. */
const besideInexact = (text: string, beyondExact: number): string => (beyondExact === 0 ? text : `${text}; ${pastText(beyondExact, PAST_EXACT)} and ${beyondExact === 1 ? "was" : "were"} left out`);

const heldText = ({ cases, applied, beyondExact, pairs }: LawReport["sampled"]): string => {
  const ran = count(cases - beyondExact, "sampled input");
  return besideInexact(`${applied === cases - beyondExact ? `held on ${ran}` : `held on the ${applied} of ${ran} its condition applied to`}, ${pairsText(pairs)}`, beyondExact);
};

const lawLines = ({ name, at, proof, limits, sampled }: LawReport): string[] => [
  `    ${name} (${at}): ${proofText(proof)}; ${heldText(sampled)}`,
  ...(limits.length === 0 ? [] : [`      for every input where JavaScript holds ${limits.length === 1 ? "this" : "each of these"} exactly, up to 2^53 - 1 (${SAFE_MAX}) on either side of 0:`, ...limits.map(({ what, at: where }) => `        ${what} (${where})`)]),
];

const uncaughtLines = (uncaught: FunctionReport["uncaught"]): string[] => {
  if (uncaught === undefined) return [];
  if (uncaught.length === 0) return ["  every deliberate change was caught by a law"];
  return [`  changes no law catches: ${uncaught.length}`, ...uncaught.map((change) => `    ${change}`)];
};

const readingText = ({ cases, reading, beyondExact }: FunctionReport["compared"]): string => besideInexact(`agreed on ${reading} of ${count(cases - beyondExact, "input")}`, beyondExact);

const smallText = (small: readonly string[]): string => {
  const [were, bound] = small.length === 1 ? ["was", "it bounds"] : ["were", "they bound"];
  return `${inWords(small)} ${were} drawn from 0 to ${LOOP_BOUND_MAX}, since ${bound} a loop`;
};

const translationText = ({ cases, agreed, beyondBend, beyondStack, beyondExact, pairs, small }: FunctionReport["compared"]): string =>
  [
    `agreed on ${agreed} of ${count(cases - beyondExact, "input")}, ${pairsText(pairs)}`,
    ...([[beyondBend, PAST_BEND_WHOLE], [beyondStack, PAST_BEND_STACK]] as const).filter(([inputs]) => inputs > 0).map(([inputs, past]) => `${pastText(inputs, past)} and ${inputs === 1 ? "was" : "were"} not compared`),
    ...(small.length === 0 ? [] : [smallText(small)]),
  ].join("; ");

const functionLines = (f: FunctionReport, laws: readonly LawReport[]): string[] => {
  const own = laws.filter((l) => f.laws.includes(l.name));
  return [
    `${f.name} (${f.at})`,
    "  runs: your original TypeScript",
    `  proven for its Bend translation: ${count(own.length, "law")}`,
    ...own.flatMap(lawLines),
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
