/**
 * The `bend-ts build` pipeline, usable from code as well as from the CLI.
 *
 *   1. read your TS types (TS 7 native API) -> types.bend (+ int.bend if used)
 *   2. prove the laws file (each law with its proof under it; optionally --verdict).
 *      The build stops if any law fails, and no TS file is written.
 *   3. write types.gen.ts, compile each Bend module with Bend's own compiler -> .mjs
 *   4. write <module>.gen.ts: the proven functions, typed with your types
 *
 * @module
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";
import {
  bendBaseNames,
  bendVersion,
  compileModule,
  emitBend,
  proveLaws,
  readBindings,
  shipIntBend,
  usesInt,
  type Problem,
} from "@bend-bridge/core";
import { emitBindings, emitCodecs, type EmitOptions } from "./emit.ts";
import { readTypes } from "./read-types.ts";

/** The `bend-ts.json` config. Paths are relative to the config file. */
export type Config = {
  /** Your TS types file. */
  readonly types: string;
  /** Where to write the generated Bend types (your Bend code imports it). */
  readonly bendTypes: string;
  /** Where to write the generated codecs. */
  readonly codecs: string;
  /** Laws, each followed by its proof. Proven before anything TS-side is written. */
  readonly laws?: string;
  /** Also recheck the proofs with Bend's Lean-proven kernel. Default true. */
  readonly verdict?: boolean;
  /** Bend modules to compile and bind. `out` is the path without extension. */
  readonly modules: readonly { readonly bend: string; readonly out: string }[];
  /** Extension for relative imports in generated files. Default ".js" (nodenext). */
  readonly importExtension?: ".js" | ".ts";
};

/** Why a build stopped. `problems` is set when your types can't cross into Bend. */
export class BuildError extends Error {
  override readonly name = "BuildError";
  constructor(message: string, readonly details?: string, readonly problems?: readonly Problem[]) {
    super(message);
  }
}

export type BuildResult = { readonly proofStatus: string; readonly bendVersion: string; readonly written: readonly string[] };

/** The runtime's module specifier: this package's own name. */
const RUNTIME: string = (JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { name: string }).name;

const write = (file: string, text: string, written: string[]) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  written.push(file);
};

/**
 * Run the whole pipeline for a config file. Progress lines go to `log`.
 * Throws {@link BuildError} when the build stops.
 */
export async function build(configPath: string, log: (line: string) => void = () => {}): Promise<BuildResult> {
  const root = dirname(resolve(configPath));
  if (!existsSync(configPath)) throw new BuildError(`no config at ${configPath} (see the @bend-bridge/ts README for bend-ts.json)`);
  const cfg = JSON.parse(readFileSync(configPath, "utf8")) as Config;
  const p = (x: string) => resolve(root, x);
  const show = (x: string) => relative(process.cwd(), x).replace(/\\/g, "/") || ".";
  const written: string[] = [];
  const version = bendVersion(root);

  log(`[1] reading TS types from ${show(p(cfg.types))}`);
  const types = await readTypes(p(cfg.types), bendBaseNames(root));
  if (types.problems.length) {
    const details = types.problems.map((x) => `  ✗ ${x.where}\n      ${x.problem}\n      fix: ${x.fix}`).join("\n\n");
    throw new BuildError(`${types.problems.length} type(s) can't cross into Bend; fix them and rebuild (nothing was written)`, details, types.problems);
  }
  const bendTypes = p(cfg.bendTypes);
  write(bendTypes, emitBend(types, relative(dirname(bendTypes), p(cfg.types)).replace(/\\/g, "/")), written);
  log(`    ${types.decls.length} Bend types${types.maps.length ? `, ${types.maps.length} map builder(s)` : ""} -> ${show(bendTypes)}`);
  for (const x of types.renames) log(`    renamed: ${x}`);
  if (usesInt(types)) log(`    Int -> ${show(shipIntBend(bendTypes))}`);

  // First run: the Bend types now exist, so the developer can write the Bend side.
  const missing = [...(cfg.laws ? [p(cfg.laws)] : []), ...cfg.modules.map((m) => p(m.bend))].filter((f) => !existsSync(f));
  if (missing.length)
    throw new BuildError(
      `your Bend types are ready in ${show(bendTypes)}; now write ${missing.map(show).join(" and ")}`,
      [
        `  Bend files still to write (import the generated types with \`import ./${basename(bendTypes)} as T\`):`,
        ...missing.map((f) => `    ${show(f)}${cfg.laws && f === p(cfg.laws) ? "   (laws, each followed by its proof)" : "   (the functions to prove and call from TS)"}`),
      ].join("\n"),
    );

  let proofStatus = "no laws file configured (functions are compiled but nothing was proven)";
  if (cfg.laws) {
    log(`[2] proving ${show(p(cfg.laws))} with Bend ${version}`);
    const res = proveLaws(p(cfg.laws), { verdict: cfg.verdict ?? true });
    if (!res.ok) {
      if (res.reason === "unproven")
        throw new BuildError(
          `${res.unproven.length === 1 ? "this law has" : "these laws have"} no proof: ${res.unproven.join(", ")}`,
          "write `def <law name>(<its for-parameters>):` with the proof right under each law",
        );
      throw new BuildError(res.reason === "verdict-failed" ? "--verdict rejected the proofs" : "some laws are not proven; the build stops here", res.output);
    }
    proofStatus = res.status;
    log(`    ${proofStatus}`);
  }

  // TS-side files are written only once the laws hold, so the app never
  // compiles against types whose Bend code failed its proofs.
  const opts: EmitOptions = { runtime: RUNTIME, importExtension: cfg.importExtension ?? ".js", stem: basename(bendTypes).replace(/\.bend$/, "") };
  write(p(cfg.codecs), emitCodecs(types, p(cfg.codecs), p(cfg.types), opts), written);
  log(`    codecs -> ${show(p(cfg.codecs))}`);

  for (const m of cfg.modules) {
    const src = p(m.bend);
    const mjs = `${p(m.out)}.mjs`;
    const gen = `${p(m.out)}.gen.ts`;
    log(`[3] compiling ${show(src)} with Bend's own compiler`);
    const c = compileModule(src, mjs);
    if (!c.ok) throw new BuildError(`bend could not compile ${show(src)}`, c.output);
    written.push(mjs);
    write(`${p(m.out)}.d.mts`, "// Generated by @bend-bridge/ts: the raw module, untyped. Import the .gen.ts instead.\ndeclare const core: Record<string, unknown>;\nexport default core;\n", written);
    log(`    -> ${show(mjs)}`);

    log(`[4] generating typed bindings`);
    const { bindings, skipped } = readBindings({ path: src, source: readFileSync(src, "utf8") }, cfg.laws ? { path: p(cfg.laws), source: readFileSync(p(cfg.laws), "utf8") } : undefined, readFileSync(mjs, "utf8"), types);
    const name = basename(m.out);
    write(gen, emitBindings(name, bindings, types, { out: gen, mjs, codecs: p(cfg.codecs), types: p(cfg.types) }, `${proofStatus}; Bend ${version}`, opts), written);
    log(`    -> ${show(gen)}: ${bindings.map((b) => `${b.def}${b.laws.length ? ` (${b.laws.length} law${b.laws.length > 1 ? "s" : ""})` : ""}`).join(", ")}`);
    for (const s of skipped) log(`    not exported to TS: ${s.def}: ${s.why}`);
  }
  return { proofStatus, bendVersion: version, written };
}
