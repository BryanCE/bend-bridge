/**
 * The Bend files a translation writes: the translated module, and the laws about it in three files.
 *
 * - the statements: every law, open
 * - the found proofs: a def `L.<law>` for each proof bend-bridge found
 * - the entry the gate checks: it imports the found proofs and, when there is one, the developer's
 *   own proofs file, which is never written by bend-bridge
 *
 * Bend checks each proof against the statement it imports, so a proof can't change what is proven.
 *
 * @module
 */
import { TRANSLATED_MARK } from "./bend-files.ts";
import { BEND_LIBRARIES, TRANSLATION_ALIASES, type BendLibrary, type LibraryKey } from "./bend-libraries.ts";
import { oneLine, printDef, printExpr, printLaw, proofHead, type BendDef, type BendLaw, type Expr, type Param } from "./bend-term.ts";
import type { FoundProof, How } from "./proof.ts";

/** The libraries of `BEND_LIBRARIES` that go in with `when`, as {@link IMPORTED} lists them. */
const librariesShipped = (when: BendLibrary["shipped"]["when"]) => BEND_LIBRARIES.filter(({ shipped }) => shipped.when === when).map(({ as, alias }) => ({ as, alias, library: true }));

/** The files a generated file may import, in the order it does: the types, what the translated module itself may use, that module, and what only proofs use. */
const IMPORTED: readonly { readonly as: LibraryKey | "types" | "module"; readonly alias: string; readonly library: boolean }[] = [
  { as: "types", alias: TRANSLATION_ALIASES.types, library: false },
  ...librariesShipped("used"),
  { as: "module", alias: TRANSLATION_ALIASES.module, library: false },
  ...librariesShipped("translated"),
];

/** Where the types file and the libraries this build ships are, relative to the file that imports them: int.bend as `int`, map.bend as `maps`, sized.bend as `sized`, nat.bend as `lemmas`, string.bend as `strings`, list.bend as `lists`. */
export type TranslationImports = { readonly types: string; readonly int: string | undefined; readonly maps?: string | undefined; readonly sized?: string | undefined; readonly lemmas: string | undefined; readonly strings?: string | undefined; readonly lists?: string | undefined };

/** The files one generated file can import: `module` is the translated module it is about, when it is about one. */
type Importable = TranslationImports & { readonly module?: string };

/** The import lines of a generated file: Base, the types, the module it is about, and each library given that `needs` says it needs. */
const importLines = (from: Importable, needs: (alias: string) => boolean): string[] => [
  "import Base",
  ...IMPORTED.flatMap(({ as, alias, library }) => (from[as] && (!library || needs(alias)) ? [`import ${from[as]} as ${alias}`] : [])),
];

/** Generated defs and laws, before they are written to their files. */
type Generated = { readonly defs: readonly BendDef[]; readonly laws: readonly BendLaw[] };

/** Whether a def or a law uses the library that generated Bend imports as `alias`. The one rule for what a generated file imports and which libraries a build ships; a comment uses none. */
export function usesAlias({ defs, laws }: Generated, alias: string): boolean {
  const used = new RegExp(`(?<![\\w.])${alias}\\.`);
  return [...defs.map((d) => printDef({ ...d, doc: [] })), ...laws.map((l) => printLaw({ ...l, doc: [] }))].flat().some((line) => used.test(line));
}

/** The import lines of a file that holds `generated`: each library its text uses. */
const importsUsedBy = (generated: Generated, from: Importable): string[] => importLines(from, (alias) => usesAlias(generated, alias));

/** What a file of proofs about the translated module at `module` imports: every library given, since a proof may use a lemma of any. */
const importsToProve = (module: string, o: TranslationImports): string[] => importLines({ ...o, module }, () => true);

/** The translated module: every def lowered from the host, over the generated types. `source` names the host file. */
export function emitTranslatedModule(defs: readonly BendDef[], source: string, o: TranslationImports): string {
  const body = defs.flatMap((d) => [...printDef(d), ""]);
  return [`${TRANSLATED_MARK} ${source}. Do not edit: change the source and rebuild.`, ...importsUsedBy({ defs, laws: [] }, o), "", ...body].join("\n");
}

/** The statements file: every law, open. `source` names the host laws file, `module` is the translated module's path from this file. */
export function emitLawStatements(laws: readonly BendLaw[], source: string, module: string, o: TranslationImports): string {
  const body = laws.flatMap((l) => [...printLaw(l), ""]);
  return [`${TRANSLATED_MARK} ${source}. Do not edit: change the laws there and rebuild.`, ...importsUsedBy({ defs: [], laws }, { ...o, module }), "", ...body].join("\n");
}

/** How the comment line above a found proof starts. JSON follows: the law, how the proof goes, and the law it helps when it is a helper law. That law may have no proof here yet, so the line says it whole. */
const RECORD = "# proof: ";

/** `law` as a proof's comment line has it, which {@link readLaw} reads: each side and condition is Bend text. */
const writtenLaw = ({ name, params, given, lhs, rhs, type }: BendLaw): object => ({ name, params, given: given.map(printExpr), lhs: printExpr(lhs), rhs: printExpr(rhs), type });

/** The comment line above a found proof. */
const recordOf = ({ law, how, helps }: FoundProof): string => oneLine(RECORD + JSON.stringify({ law: writtenLaw(law), how, helps: helps && writtenLaw(helps) }));

/** The generated proofs file: `def L.<law>(params):` and its proof, for each found proof, under a line {@link readFoundProofs} reads. `statements` is the statements file's path from this file. */
export function emitFoundProofs(proofs: readonly FoundProof[], statements: string, module: string, o: TranslationImports): string {
  const out = [
    `${TRANSLATED_MARK} ${statements}: the proofs it found. Do not edit: write your own proofs in your proofs file.`,
    ...importsToProve(module, o),
    `import ${statements} as ${TRANSLATION_ALIASES.laws}`,
    "",
  ];
  for (const p of proofs) out.push(recordOf(p), proofHead(p.law, TRANSLATION_ALIASES.laws), ...p.body, "");
  return out.join("\n");
}

/** The fields of a JSON object; none for any other JSON. */
const fieldsOf = (x: unknown): Readonly<Record<string, unknown>> => (typeof x === "object" && x !== null ? { ...x } : {});

const isText = (x: unknown): x is string => typeof x === "string";
const isTexts = (x: unknown): x is readonly string[] => Array.isArray(x) && x.every(isText);
const isMethod = (x: unknown): x is How["method"] => x === "computation" || x === "cases" || x === "induction";

function isParams(x: unknown): x is readonly Param[] {
  return Array.isArray(x) && x.every((p) => {
    const { name, type } = fieldsOf(p);
    return isText(name) && isText(type);
  });
}

function readLaw(x: unknown): BendLaw | undefined {
  const { name, params, given, lhs, rhs, type } = fieldsOf(x);
  if (!isText(name) || !isParams(params) || !isTexts(given) || !isText(lhs) || !isText(rhs) || !isText(type)) return undefined;
  const written = (text: string): Expr => ({ t: "lit", text });
  return { doc: [], name, params, given: given.map(written), lhs: written(lhs), rhs: written(rhs), type };
}

function readHow(x: unknown): How | undefined {
  const { method, on, uses } = fieldsOf(x);
  return isMethod(method) && isTexts(on) && isTexts(uses) ? { method, on, uses } : undefined;
}

/** What the line above a proof says. */
type ProofRecord = Pick<FoundProof, "law" | "how" | "helps">;

/** Reads the JSON {@link recordOf} wrote; undefined for any other text. */
function readRecord(json: string): ProofRecord | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return undefined;
  }
  const { helps, ...fields } = fieldsOf(raw);
  const law = readLaw(fields.law);
  const how = readHow(fields.how);
  const helped = readLaw(helps);
  return law && how && (helps === undefined || helped) ? { law, how, ...(helped && { helps: helped }) } : undefined;
}

/**
 * The proofs in a file {@link emitFoundProofs} wrote, by law name and in the file's order. Each law prints as the one written, without
 * its doc. Empty when a proof in the file can't be read back, or none has its line. The file is only text: Bend must check each proof again.
 */
export function readFoundProofs(file: string): ReadonlyMap<string, FoundProof> {
  const lines = file.replaceAll("\r\n", "\n").split("\n");
  const read = new Map<string, FoundProof>();
  for (const [i, line] of lines.entries()) {
    if (!line.startsWith(RECORD)) continue;
    const record = readRecord(line.slice(RECORD.length));
    const end = lines.indexOf("", i);
    const [head, ...body] = lines.slice(i + 1, Math.max(end, 0));
    if (!record || head !== proofHead(record.law, TRANSLATION_ALIASES.laws)) return new Map();
    read.set(record.law.name, { ...record, body });
  }
  return read;
}

/** The entry the gate checks: it imports the generated proofs file and, when given, the developer's proofs file. */
export function emitProofsEntry(found: string, own: string | undefined): string {
  return [
    `${TRANSLATED_MARK} ${own === undefined ? found : `${found} and ${own}`}. Do not edit: Bend checks every proof through this file.`,
    "import Base",
    `import ${found} as Found`,
    ...(own === undefined ? [] : [`import ${own} as Own`]),
    "",
  ].join("\n");
}

/** One law with one candidate proof under it, as a file Bend can check alone. The laws in `proven`, each with its proof, are above it in order. Every law is named `L.<law>`, as in the found proofs file, so a proof reads the same in both. */
export function emitAttempt(law: BendLaw, proof: readonly string[], module: string, o: TranslationImports, proven: readonly FoundProof[] = []): string {
  const { laws } = TRANSLATION_ALIASES;
  const out = [`${TRANSLATED_MARK} ${module}: one attempt to prove ${law.name}.`, ...importsToProve(module, o), ""];
  for (const p of [...proven, { law, body: proof }]) out.push(...printLaw({ ...p.law, name: `${laws}.${p.law.name}` }), "", proofHead(p.law, laws), ...p.body, "");
  return out.join("\n");
}
