/**
 * The translation of a project's `@bend-ts` functions, as a build needs it: where its files go,
 * the Bend it lowers to (through core), each target's laws, and the bindings of the translated
 * module, typed with the originals' exact signatures. Pure: the build does the I/O.
 *
 * @module
 */
import { basename, dirname, join } from "node:path";
import {
  callsIn,
  declsByName,
  isBendName,
  lowerFunctions,
  lowerLaws,
  printDef,
  printLaw,
  type BendDef,
  type BendLaw,
  type Binding,
  type HostLaw,
  type Problem,
  type TypeSet,
} from "@bend-bridge/core";
import type { Frontend, Target } from "./read-functions.ts";

/** Where a translation's files go, from the Bend types file and the codecs file. */
export type TranslationPaths = {
  /** The translated Bend module, beside the Bend types (Bend import names allow no dots). */
  readonly module: string;
  /** The laws entry the gate proves: statements joined with the owned proofs. */
  readonly laws: string;
  /** The developer's proofs of the TS laws. bend-ts never writes it. */
  readonly proofs: string;
  /** The compiled module and its bindings, beside the codecs, without extension. */
  readonly out: string;
  /** The proven entry beside a source file: `payments.ts` -> `payments.proven.ts`. */
  readonly entryOf: (file: string) => string;
};

export const translationPaths = (bendTypes: string, codecs: string): TranslationPaths => ({
  module: join(dirname(bendTypes), "proven-ts.bend"),
  laws: join(dirname(bendTypes), "laws-ts.bend"),
  proofs: join(dirname(bendTypes), "proofs.bend"),
  out: join(dirname(codecs), "proven"),
  entryOf: (file) => join(dirname(file), basename(file).replace(/\.(m?ts|tsx)$/, ".proven.$1")),
});

/** The translation, ready to write. */
export type Translation = {
  readonly defs: readonly BendDef[];
  readonly laws: readonly BendLaw[];
  /** The translated module's bindings, typed from the originals' signatures. */
  readonly bindings: readonly Binding[];
  /** Each source file with targets, and its targets in order. */
  readonly entries: readonly { readonly file: string; readonly targets: readonly { readonly name: string; readonly doc: readonly string[]; readonly laws: readonly string[] }[] }[];
};

/** The targets a law is about: those it calls. */
const lawTargets = (l: HostLaw): Set<string> => new Set(callsIn(l.lhs, l.rhs));

/** Lower the frontend's functions and laws over `types`; a target with no law, or no plain name, is a problem. */
export function translate(frontend: Frontend, types: TypeSet): { readonly ok: true; readonly translation: Translation } | { readonly ok: false; readonly problems: readonly Problem[] } {
  const decls = declsByName(types);
  const problems: Problem[] = [];
  const byName = new Map<string, Target>();
  for (const t of frontend.targets) {
    const where = `${t.id}`;
    if (!isBendName(t.name)) problems.push({ where, problem: `${t.name} isn't a plain Bend name`, fix: "name it with lowercase letters, digits and _ (Bend def names)" });
    const other = byName.get(t.name);
    if (other) problems.push({ where, problem: `${t.name} is also marked @bend-ts in ${other.id}`, fix: "give translated functions distinct names (they share one Bend module)" });
    byName.set(t.name, t);
  }
  const covered = new Set(frontend.laws.flatMap((l) => [...lawTargets(l)]));
  for (const t of frontend.targets)
    if (!covered.has(t.id)) problems.push({ where: t.id, problem: `${t.name} has no law, so nothing about it would be proven`, fix: `write one in a laws file: \`export const ${t.name}_law = law((...) => eq(${t.name}(...), ...))\`` });
  const ids = new Map(frontend.targets.map((t) => [t.id, t.name]));
  const defName = (id: string) => ids.get(id);
  const lowered = lowerFunctions(frontend.fns, decls, defName);
  const sigs = new Map(frontend.fns.map((f) => [f.id, { params: f.params.map((p) => p.k), ret: f.ret }]));
  const lawsOut = lowerLaws(frontend.laws, sigs, decls, defName);
  problems.push(...lowered.problems, ...lawsOut.problems);
  if (problems.length) return { ok: false, problems };

  const lawText = new Map(lawsOut.laws.map((l) => [l.name, printLaw(l).join("\n")]));
  const lawsAbout = (id: string): string[] => frontend.laws.filter((l) => lawTargets(l).has(id)).flatMap((l) => lawText.get(l.name) ?? []);
  const defs = new Map(lowered.defs.map((d) => [d.name, d]));
  const bindings: Binding[] = frontend.fns.flatMap((f) => {
    const d = defs.get(f.name);
    return d ? [{ def: d.name, params: f.params, ret: f.ret, laws: lawsAbout(f.id), header: printDef(d).find((l) => l.startsWith("def ")) ?? "" }] : [];
  });
  const files = [...new Set(frontend.targets.map((t) => t.file))];
  const entries = files.map((file) => ({
    file,
    targets: frontend.fns.filter((f) => frontend.targets.some((t) => t.id === f.id && t.file === file)).map((f) => ({ name: f.name, doc: f.doc, laws: lawsAbout(f.id) })),
  }));
  return { ok: true, translation: { defs: lowered.defs, laws: lawsOut.laws, bindings, entries } };
}
