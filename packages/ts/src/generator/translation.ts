/**
 * The translation of a project's `@bend-ts` functions, as a build needs it: where its files go,
 * the Bend it lowers to (through core), each target's laws, and the bindings of the translated
 * module, typed with the originals' exact signatures. Pure: the build does the I/O.
 *
 * @module
 */
import { dirname, join } from "node:path";
import {
  callsIn,
  declsByName,
  lowerFunctions,
  lowerLaws,
  printDef,
  printLaw,
  type BendDef,
  type BendLaw,
  type Binding,
  type HostFn,
  type HostLaw,
  type Problem,
  type TypeSet,
} from "@bend-bridge/core";
import type { Frontend, Target } from "./read-functions.ts";

/** Where a translation's files go, from the Bend types file, the codecs file and the config's `proofs`. */
export type TranslationPaths = {
  /** The translated Bend module, beside the Bend types (Bend import names allow no dots). */
  readonly module: string;
  /** The law statements, open. */
  readonly laws: string;
  /** The proofs bend-ts found. */
  readonly found: string;
  /** The developer's own proofs (the config's `proofs`), for laws the search can't prove. Optional; bend-ts never writes it. */
  readonly proofs: string;
  /** What the gate checks: it imports the found proofs and the developer's own. */
  readonly entry: string;
  /** The compiled module and its bindings, beside the codecs, without extension. */
  readonly out: string;
};

export const translationPaths = (bendTypes: string, codecs: string, proofs: string): TranslationPaths => ({
  module: join(dirname(bendTypes), "proven-ts.bend"),
  laws: join(dirname(bendTypes), "laws-ts.bend"),
  found: join(dirname(bendTypes), "proofs-ts.bend"),
  proofs,
  entry: join(dirname(bendTypes), "check-ts.bend"),
  out: join(dirname(codecs), "proven"),
});

/** The translation, ready to write. */
export type Translation = {
  readonly defs: readonly BendDef[];
  readonly laws: readonly BendLaw[];
  /** The selected functions' bindings in the translated module, typed from the originals' signatures. */
  readonly bindings: readonly Binding[];
  /** The selected functions, each with its def's name in the translated module. */
  readonly selected: readonly (Selected & { readonly def: string })[];
  /** The files that hold a target or a helper, in first-seen order. */
  readonly sources: readonly string[];
};

/** The ids of the functions a law is about: those it calls. */
export const lawTargets = (l: HostLaw): Set<string> => new Set(callsIn(l.lhs, l.rhs));

/** A function the app selected, and where it is. */
export type Selected = { readonly fn: HostFn; readonly target: Target };

/** The functions the app selected, each with where it is. A helper is translated with them, and has no law, binding or comparison of its own: the app may not export it. */
export const selectedFns = ({ targets, fns }: Pick<Frontend, "targets" | "fns">): readonly Selected[] =>
  fns.flatMap((fn) => {
    const target = targets.find((t) => t.id === fn.id);
    return target ? [{ fn, target }] : [];
  });

/**
 * Each function's def name in the translated module, by its id: its own name, or for an instance of a generic function its name made a
 * plain one no other def has, `first_string` for `first<string>`.
 */
const defNames = (translated: readonly Target[]): ReadonlyMap<string, string> => {
  const isInstance = (t: Target): boolean => t.name !== t.declared;
  const taken = new Set(translated.flatMap((t) => (isInstance(t) ? [] : [t.name])));
  return new Map(translated.map((t) => {
    if (!isInstance(t)) return [t.id, t.name];
    const plain = t.name.replaceAll("[]", "_array").replace(/\W+/g, "_").replace(/_$/, "");
    let name = plain;
    for (let i = 2; taken.has(name); i++) name = `${plain}${i}`;
    taken.add(name);
    return [t.id, name];
  }));
};

/** Lower the frontend's functions and laws over `types`; a target with no law is a problem, and so are two translated functions with one name. */
export function translate(frontend: Frontend, types: TypeSet): { readonly ok: true; readonly translation: Translation } | { readonly ok: false; readonly problems: readonly Problem[] } {
  const decls = declsByName(types);
  const problems: Problem[] = [];
  const byName = new Map<string, Target>();
  const translated = [...frontend.targets, ...frontend.helpers];
  for (const t of translated) {
    const where = `${t.id}`;
    const other = byName.get(t.name);
    if (other) problems.push({ where, problem: `${other.id} is translated too, and also named ${t.name}`, fix: "give translated functions distinct names (they share one Bend module)" });
    byName.set(t.name, t);
  }
  const covered = new Set(frontend.laws.flatMap((l) => [...lawTargets(l)]));
  // A law's condition only says when its claim holds: a function called there alone has nothing claimed of it.
  const conditions = new Set(frontend.laws.flatMap((l) => callsIn(...l.given)));
  for (const t of frontend.targets) {
    if (covered.has(t.id)) continue;
    const problem = conditions.has(t.id) ? `${t.name} is only in the conditions of laws, and no law claims anything of it` : `${t.name} has no law, so nothing about it would be proven`;
    problems.push({ where: t.id, problem, fix: `write one in a laws file: \`export const ${t.name}_law = law((...) => eq(${t.name}(...), ...))\`` });
  }
  const ids = defNames(translated);
  const defName = (id: string) => ids.get(id);
  const lowered = lowerFunctions(frontend.fns, decls, defName);
  const sigs = new Map(frontend.fns.map((f) => [f.id, { params: f.params.map((p) => p.k), ret: f.ret }]));
  const lawsOut = lowerLaws(frontend.laws, sigs, decls, defName);
  problems.push(...lowered.problems, ...lawsOut.problems);
  if (problems.length) return { ok: false, problems };

  const lawText = new Map(lawsOut.laws.map((l) => [l.name, printLaw(l).join("\n")]));
  const lawsAbout = (id: string): string[] => frontend.laws.filter((l) => lawTargets(l).has(id)).flatMap((l) => lawText.get(l.name) ?? []);
  const defs = new Map(lowered.defs.map((d) => [d.name, d]));
  const selected = selectedFns(frontend).flatMap((s) => {
    const def = defs.get(defName(s.fn.id) ?? "");
    return def ? [{ ...s, def }] : [];
  });
  const bindings = selected.map(({ fn: f, def: d }): Binding => ({ def: d.name, params: f.params, ret: f.ret, laws: lawsAbout(f.id), header: printDef(d).find((l) => l.startsWith("def ")) ?? "" }));
  const sources = [...new Set(translated.map((t) => t.file))];
  return { ok: true, translation: { defs: [...lowered.defs, ...lawsOut.defs], laws: lawsOut.laws, bindings, selected: selected.map((s) => ({ ...s, def: s.def.name })), sources } };
}
