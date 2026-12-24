/**
 * `bend-ts.json`: its fields, their defaults, and the one place its text is parsed.
 *
 * @module
 */
import { BuildError } from "./build-error.ts";

/** The config file's name. A folder below an app that has one of its own is another app. */
export const CONFIG_FILE = "bend-ts.json";

/** The `bend-ts.json` config, with every default filled in by {@link parseConfig}. Paths are relative to the config file. */
export type Config = {
  /** A TS file whose every exported type is read, so your own Bend modules can use them. Default none: only the types your proven functions and laws mention are read. */
  readonly types?: string;
  /** Where to write the generated Bend types (your Bend code imports it). Default `bend-ts/types.bend`. */
  readonly bendTypes: string;
  /** Where to write the generated codecs. Default `bend-ts/types.gen.ts`. */
  readonly codecs: string;
  /** Your own Bend proofs of TS laws bend-ts can't prove. Default `bend/proofs.bend`; the file may be missing. */
  readonly proofs: string;
  /** Laws, each followed by its proof. Proven before anything TS-side is written. */
  readonly laws?: string;
  /** Also recheck the proofs with Bend's Lean-proven kernel. Default true. */
  readonly verdict: boolean;
  /** Files, and folders ending in `/**`, whose every exported function is proven, with no tags. Default none. */
  readonly prove: readonly string[];
  /** Bend modules to compile and bind. `out` is the path without extension. Default none. */
  readonly modules: readonly { readonly bend: string; readonly out: string }[];
  /** Extension for relative imports in generated files. Default ".js" (nodenext). */
  readonly importExtension: ".js" | ".ts";
};

/**
 * The folder the generated files go in by default. It has no leading dot because Bend refuses an
 * import path with one, and the developer's proofs import the files in it.
 */
export const GENERATED_FOLDER = "bend-ts";

const isString = (x: unknown): x is string => typeof x === "string" && x.length > 0;
const isModule = (x: unknown): x is Config["modules"][number] =>
  typeof x === "object" && x !== null && "bend" in x && "out" in x && isString(x.bend) && isString(x.out);

/** bend-ts.json's text -> a {@link Config}, each missing field at its default. Throws {@link BuildError} naming the first field that is wrong. */
export function parseConfig(text: string, where: string): Config {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new BuildError(`${where} isn't JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  const bad = (field: string, want: string): never => {
    throw new BuildError(`${where}: "${field}" must be ${want} (see the @bend-bridge/ts README for bend-ts.json)`);
  };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return bad("(the file)", "a JSON object");
  const fields: Record<string, unknown> = { ...raw };
  const {
    types,
    laws,
    bendTypes = `${GENERATED_FOLDER}/types.bend`,
    codecs = `${GENERATED_FOLDER}/types.gen.ts`,
    proofs = "bend/proofs.bend",
    verdict = true,
    prove = [],
    importExtension = ".js",
    modules = [],
  } = fields;
  if (types !== undefined && !isString(types)) return bad("types", "a path");
  if (!isString(bendTypes)) return bad("bendTypes", "a path");
  if (!isString(codecs)) return bad("codecs", "a path");
  if (!isString(proofs)) return bad("proofs", "a path");
  if (laws !== undefined && !isString(laws)) return bad("laws", "a path");
  if (typeof verdict !== "boolean") return bad("verdict", "true or false");
  if (!Array.isArray(prove) || !prove.every(isString)) return bad("prove", 'a list of paths, e.g. ["src/payments.ts", "src/billing/**"]');
  if (importExtension !== ".js" && importExtension !== ".ts") return bad("importExtension", '".js" or ".ts"');
  if (!Array.isArray(modules) || !modules.every(isModule)) return bad("modules", 'a list of { "bend": path, "out": path }');
  return { bendTypes, codecs, proofs, verdict, prove, importExtension, modules, ...(types !== undefined ? { types } : {}), ...(laws !== undefined ? { laws } : {}) };
}
