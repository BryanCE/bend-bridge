/**
 * The build's record, `bend-ts.lock.json` beside `bend-ts.json`. It answers two questions about the last good build.
 *
 * - Is it still right? `inputs` and `outputs` have a hash of every file the proof depends on (the config, the tsconfig files, the types, the
 *   translated sources, the laws and proofs, every file of the app or a package those take a declaration from, the Bend modules and what they
 *   import) and of every file it wrote, beside the versions of bend, bend-ts and TypeScript. `bend-ts check` lists what changed there, so an app can't ship a proven module whose sources moved on.
 * - May the next build skip work? `whole` covers everything the build could have looked at (`whole-inputs.ts`), so a build with the
 *   same one ends at once. `steps` has the key of each step that ran Bend, so a step with the same key keeps its result.
 *
 * @module
 */
import { MISSING, type HashOf } from "./file-hashes.ts";

/** A hash for each file, by its path. */
export type Table = Readonly<Record<string, string>>;

/**
 * Everything a build could have looked at: the files whose text it read, the folders whose sources it took, the names it looked for in
 * each folder, found or not, and one digest of all that is there and of every version and option.
 */
export type Whole = {
  readonly files: readonly string[];
  readonly folders: readonly string[];
  readonly looked: Readonly<Record<string, readonly string[]>>;
  readonly digest: string;
};

/** What a build depended on and wrote. Every path is relative to the config's folder. */
export type Lock = {
  readonly bend: string;
  readonly bendTs: string;
  /** The version of the app's TypeScript, whose types the build read. */
  readonly typescript: string;
  /** What the build said of its laws, for a build that finds nothing to do. */
  readonly proofStatus: string;
  readonly inputs: Table;
  readonly outputs: Table;
  /** The key of each step that ran Bend, by the step and its file. */
  readonly steps: Table;
  /** Undefined when bend-ts can't tell everything the build depends on: the next one then runs. */
  readonly whole?: Whole;
};

/** What `hashOf` gives for each file, asked side by side, by its path as `show` has it. */
export const hashesOf = async (hashOf: HashOf, paths: Iterable<string>, show: (f: string) => string): Promise<Table> =>
  Object.fromEntries(await Promise.all([...new Set(paths)].sort().map(async (f) => [show(f), await hashOf(f)] as const)));

/** The lock file's text. `whole` lists every file of the program, so it takes one line. */
export function lockText({ whole, ...record }: Lock): string {
  const text = JSON.stringify(record, null, 2);
  return whole === undefined ? `${text}\n` : `${text.slice(0, -2)},\n  "whole": ${JSON.stringify(whole)}\n}\n`;
}

const isRecord = (x: unknown): x is Readonly<Record<string, unknown>> => typeof x === "object" && x !== null && !Array.isArray(x);
const isTable = (x: unknown): x is Table => isRecord(x) && Object.values(x).every((v) => typeof v === "string");
const isTexts = (x: unknown): x is readonly string[] => Array.isArray(x) && x.every((v) => typeof v === "string");
const isWhole = (x: unknown): x is Whole => isRecord(x) && isTexts(x.files) && isTexts(x.folders) && isRecord(x.looked) && Object.values(x.looked).every(isTexts) && typeof x.digest === "string";

/** A lock file's text as a {@link Lock}, or undefined when it isn't one. */
export function parseLock(text: string): Lock | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(raw)) return undefined;
  const { bend, bendTs, typescript, proofStatus, inputs, outputs, steps, whole } = raw;
  if (typeof bend !== "string" || typeof bendTs !== "string" || typeof typescript !== "string" || typeof proofStatus !== "string" || !isTable(inputs) || !isTable(outputs) || !isTable(steps)) return undefined;
  if (whole !== undefined && !isWhole(whole)) return undefined;
  return { bend, bendTs, typescript, proofStatus, inputs, outputs, steps, ...(whole && { whole }) };
}

/** What differs between the last build's lock and now: each changed, added or removed entry, as a line. */
export function lockChanges(last: Lock, now: Pick<Lock, "bend" | "bendTs" | "typescript" | "inputs" | "outputs">): string[] {
  const out: string[] = [];
  if (last.bend !== now.bend) out.push(`bend changed: ${last.bend} -> ${now.bend}`);
  if (last.bendTs !== now.bendTs) out.push(`bend-ts changed: ${last.bendTs} -> ${now.bendTs}`);
  if (last.typescript !== now.typescript) out.push(`TypeScript changed: ${last.typescript} -> ${now.typescript}`);
  for (const [kind, a, b] of [["input", last.inputs, now.inputs], ["output", last.outputs, now.outputs]] as const) {
    for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (a[f] === b[f]) continue;
      out.push(a[f] === undefined ? `new ${kind}: ${f}` : b[f] === undefined ? `${kind} gone: ${f}` : b[f] === MISSING ? `${kind} deleted: ${f}` : `${kind} changed: ${f}`);
    }
  }
  return out;
}
