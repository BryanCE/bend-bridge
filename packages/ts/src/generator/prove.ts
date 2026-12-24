/**
 * The prove step: the developer's own laws file through the gate, and the app's laws through the search and then the gate. It throws
 * a {@link BuildError} at the first thing left unproven, after saving the proofs it found: the next build starts from them.
 *
 * @module
 */
import { basename, dirname } from "node:path";
import {
  declsByName,
  emitFoundProofs,
  emitProofsEntry,
  helperLaws,
  openBendChecker,
  openLoadedChecker,
  printLaw,
  proofStub,
  proveLaws,
  provenStatus,
  readFoundProofs,
  searchProofs,
  TRANSLATION_ALIASES,
  VENDORED_BEND_VERSION,
  type Disproof,
  type FoundProof,
  type Problem,
  type ProofChecker,
  type Searched,
} from "@bend-bridge/core";
import type { Files, InstalledBend } from "@bend-bridge/core/host";
import { importsFrom, lemmaPool, statementsOf, type PlacedLibrary, type Write } from "./bend-side.ts";
import type { BuildInput } from "./build.ts";
import { BuildError, listed } from "./build-error.ts";
import type { Plan } from "./plan.ts";
import type { AppReading } from "./read-app.ts";
import type { Frontend } from "./read-functions.ts";
import type { StepRecord } from "./step-record.ts";
import type { Translation } from "./translation.ts";
import { relativeSpecifier } from "./ts-text.ts";

/** The longest one check of the search may take, in milliseconds. */
const CHECK_LIMIT = 60_000;

/** What proving uses. */
export type ProveTools = Pick<BuildInput, "startThread" | "checksAtOnce"> & { readonly files: Files; readonly bend: InstalledBend; readonly write: Write; readonly log: (line: string) => void; readonly steps: StepRecord };

/** The headline of each way the proof gate stops a build. */
const PROOF_STOP: Record<"bare-constructor" | "failed" | "verdict-failed" | "timed-out", (lawsFile: string) => string> = {
  "bare-constructor": (f) => `a pattern in ${f}, or in a file it imports, names a constructor without braces`,
  failed: (f) => `some laws in ${f} are not proven; the build stops here`,
  "verdict-failed": (f) => `--verdict rejected the proofs in ${f}`,
  "timed-out": (f) => `Bend took too long to check ${f}, so nothing is known of its laws; the build stops here`,
};

/** What the build says of a law whose proof the kernel ran out of steps on: `where` is its name and place. */
const unconfirmed = (where: string): Problem => ({
  where,
  problem: "Bend's checker accepts this proof, and the Lean-proven kernel ran out of steps before it could confirm it (a division or a number written as text, on a literal near 10,000 or more, is the usual cause)",
  fix: "use smaller literals in this law, or state it for every number",
});

/** Have the installed Bend check every law in `lawsFile`, unless it already did. Gives what the build says of them; throws {@link BuildError} when one isn't proven. */
async function gate({ files, bend, log, steps }: ProveTools, { config: { verdict }, show, translation }: Plan, lawsFile: string, laws: Frontend["laws"]): Promise<string> {
  if (steps.isDone("prove", lawsFile)) {
    log(`    ${provenStatus(verdict)}, as in the last build`);
    return provenStatus(verdict);
  }
  const res = await proveLaws(files, bend.run, lawsFile, { verdict });
  if (res.ok) {
    steps.passed("prove", lawsFile);
    log(`    ${res.status}`);
    return res.status;
  }
  switch (res.reason) {
    case "unproven":
      throw new BuildError(`${res.unproven.length === 1 ? "this law has" : "these laws have"} no proof: ${res.unproven.join(", ")}`, "write `def <law name>(<its for-parameters>):` with the proof right under each law");
    case "out-of-steps": {
      const law = res.file === translation.laws ? laws.find(({ name }) => name === res.def) : undefined;
      throw new BuildError(`the Lean-proven kernel could not confirm: ${res.def}`, listed([unconfirmed(`${res.def} (${law?.at ?? show(res.file)})`)]));
    }
    case "bare-constructor":
    case "failed":
    case "verdict-failed":
    case "timed-out":
      throw new BuildError(PROOF_STOP[res.reason](show(lawsFile)), res.output);
  }
}

/** Prove the developer's own laws file, each law with its proof under it. */
export async function proveOwnLaws(tools: ProveTools, plan: Plan, lawsFile: string): Promise<string> {
  tools.log(`[4] proving ${plan.show(lawsFile)} with Bend ${await tools.bend.version()}`);
  return gate(tools, plan, lawsFile, []);
}

/** The translation's proofs: what bend-ts found, and what the build says of all its laws. */
export type Proven = { readonly found: readonly FoundProof[]; readonly status: string };

/** Prove every law of the translation: keep the last build's proofs where nothing they rest on changed, else search. */
export async function proveTranslation(tools: ProveTools, plan: Plan, { types, frontend }: AppReading, { defs, laws }: Translation, libraries: readonly PlacedLibrary[]): Promise<Proven> {
  const { files, bend, write, log, steps } = tools;
  const { translation: paths, bendTypes, show } = plan;
  const imports = importsFrom(paths.module, bendTypes, libraries);
  const statements = (found: readonly FoundProof[]): string => statementsOf([...laws, ...helperLaws(found)], plan, frontend, imports);
  const isOwn = files.read(paths.proofs) !== undefined;
  const entry = emitProofsEntry(relativeSpecifier(paths.entry, paths.found), isOwn ? relativeSpecifier(paths.entry, paths.proofs) : undefined);
  /** Write the statements, `found` and the entry that checks them. The found proofs need the statements of their helper laws, known only now. */
  const save = (found: readonly FoundProof[]): void => {
    write(paths.laws, statements(found));
    write(paths.found, emitFoundProofs(found, relativeSpecifier(paths.found, paths.laws), relativeSpecifier(paths.found, paths.module), imports));
    write(paths.entry, entry);
  };
  const version = await bend.version();
  const say = (found: number, reused: number, owned: number): void =>
    log(`[4] proving ${laws.length} law(s) with Bend ${version}: ${found} found by bend-ts${reused ? ` (${reused} from the last build)` : ""}, ${owned} from ${show(paths.proofs)}`);

  const last = [...readFoundProofs(files.read(paths.found) ?? "").values()];
  if (files.read(paths.laws) === statements(last) && files.read(paths.entry) === entry && steps.isDone("prove", paths.entry)) {
    const kept = last.length - helperLaws(last).length;
    say(kept, kept, laws.length - kept);
    save(last);
    return { found: last, status: await gate(tools, plan, paths.entry, frontend.laws) };
  }

  // A proof of the developer's imports the statements, so they are there before the search too.
  write(paths.laws, statements([]));
  const search = await withCheckers(tools, plan, imports, (checkers) =>
    searchProofs({ files, found: paths.found, proofs: paths.proofs, laws, defs, decls: declsByName(types), lemmas: lemmaPool(libraries), ...checkers }));
  say(search.found.length - helperLaws(search.found).length, search.reused, search.owned);
  save(search.found);
  if (search.refuted.length) throw new BuildError(falseLaws(search.refuted, frontend.laws));
  if (search.open.length) {
    const header = search.own ? [] : proofImports(plan, libraries);
    throw new BuildError(`bend-ts couldn't find a proof for: ${search.open.map((o) => o.law.name).join(", ")}`, openLaws(search, show(paths.proofs), header, version));
  }
  return { found: search.found, status: await gate(tools, plan, paths.entry, frontend.laws) };
}

/**
 * Give `use` the checker the search asks, and the installed Bend that confirms what it calls false, and close them after. The checker
 * bend-ts holds is one version of Bend's: where another is installed, the search asks that one, as the gate will.
 */
async function withCheckers<R>({ files, bend, startThread, checksAtOnce, log }: ProveTools, { translation: { module } }: Plan, imports: ReturnType<typeof importsFrom>, use: (checkers: { readonly checker: ProofChecker; readonly installed: ProofChecker }) => Promise<R>): Promise<R> {
  const input = { files, bend: bend.run, folder: dirname(module), module: `./${basename(module)}`, imports, limit: CHECK_LIMIT, atOnce: checksAtOnce };
  const version = await bend.version();
  const isSame = version === VENDORED_BEND_VERSION;
  if (!isSame) log(`    Bend ${version} is installed and bend-ts holds the checker of Bend ${VENDORED_BEND_VERSION}, so the search asks the installed one, which is slower`);
  const installed = openBendChecker(input);
  const checker = isSame ? openLoadedChecker(input, startThread) : installed;
  try {
    return await use({ checker, installed });
  } finally {
    await checker.close();
    await installed.close();
  }
}

/** The import lines the developer's proofs file needs: those of the found proofs, from where it sits. */
const proofImports = ({ translation: paths, bendTypes }: Plan, libraries: readonly PlacedLibrary[]): string[] =>
  emitFoundProofs([], relativeSpecifier(paths.proofs, paths.laws), relativeSpecifier(paths.proofs, paths.module), importsFrom(paths.proofs, bendTypes, libraries)).split("\n").filter((l) => l.startsWith("import "));

/** The laws the search left open, as a build error's details: each statement, Bend's last output, and the stub to add to `proofs`. `header` is what that file must start with, when it doesn't exist yet. */
const openLaws = ({ open, doubted }: Pick<Searched, "open" | "doubted">, proofs: string, header: readonly string[], version: string): string => {
  const indented = (lines: readonly string[]) => lines.map((l) => `    ${l}`.trimEnd());
  return [
    ...open.flatMap(({ law, output }) => [
      ...indented(printLaw(law).map((l) => `# ${l}`)),
      ...(doubted.includes(law.name) ? [`  bend-ts's own copy of Bend ${VENDORED_BEND_VERSION} calls this law false, and the installed Bend ${version} doesn't confirm it: please report it`] : []),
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
const falseLaws = (refuted: Searched["refuted"], laws: Frontend["laws"]): string =>
  laws.flatMap(({ name, at }) =>
    refuted.filter(({ law }) => law.name === name).map((disproof) => [`this law is false: ${name} (${at})`, ...caseLines(disproof), "  fix the function or the law"].join("\n"))).join("\n\n");
