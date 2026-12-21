/**
 * The proof search: candidate proofs of a law, in a fixed order, until Bend accepts one. Nothing
 * here is trusted: every candidate is a Bend def, and Bend's checker decides.
 *
 * Pure: the caller runs Bend (`accepts`) and writes the files.
 *
 * @module
 */
import { printTail, type BendLaw, type Tail } from "./bend-term.ts";
import { bendTypeOf } from "./emit-bend.ts";
import { TRANSLATION_ALIASES } from "./emit-translation.ts";
import type { Decl } from "./ir.ts";
import { casesOf, ctorOf, freshName } from "./lower-host.ts";

/** A proof bend-bridge found: the law, and the proof body as Bend lines indented under the def. */
export type FoundProof = { readonly law: BendLaw; readonly body: readonly string[] };

/** What a search returns: the proofs found, and the laws still open, each with Bend's output for its last attempt. */
export type Search = { readonly found: readonly FoundProof[]; readonly open: readonly { readonly law: BendLaw; readonly output: string }[] };

/** The most arms a split may have; a larger one is skipped. */
const MAX_ARMS = 64;

/** One constructor a parameter is split into: its Bend name, and its fields' names. */
type Pattern = { readonly ctor: string; readonly fields: readonly string[] };

/** A parameter to match on, and the constructors of its type. */
type Split = { readonly on: string; readonly patterns: readonly Pattern[] };

/** Proof by computation: both sides reduce to the same value. */
const COMPUTE: Tail = { t: "lit", text: "{==}" };

/** The constructors of every type a parameter can be split on, by the type's Bend text. */
function patternsByType(decls: ReadonlyMap<string, Decl>): ReadonlyMap<string, readonly Pattern[]> {
  const types = `${TRANSLATION_ALIASES.types}.`;
  const byType = new Map<string, readonly Pattern[]>([[bendTypeOf({ k: "bool" }, decls), [{ ctor: "True", fields: [] }, { ctor: "False", fields: [] }]]]);
  for (const [name, decl] of decls) {
    byType.set(bendTypeOf({ k: "ref", name }, decls, types), casesOf(decl).map((c) => ({ ctor: ctorOf(types, c), fields: c.fields.map((f) => f.bend) })));
  }
  return byType;
}

/** A match on each split in turn, nested, with every arm proven by computation. `visible` holds the names an arm's binders can't take. */
function matchOn(splits: readonly Split[], visible: ReadonlySet<string>): Tail {
  const [split, ...rest] = splits;
  if (!split) return COMPUTE;
  const arms = split.patterns.map((p) => {
    const names = new Set(visible);
    const binds = p.fields.map((field) => {
      const name = freshName(`${split.on}_${field}`, names);
      names.add(name);
      return name;
    });
    return { ctor: p.ctor, binds, body: matchOn(rest, names) };
  });
  return { t: "match", on: split.on, arms };
}

/** The candidate proofs of `law`, in the order they are tried. */
function* candidates(law: BendLaw, byType: ReadonlyMap<string, readonly Pattern[]>): Generator<Tail> {
  yield COMPUTE;
  const visible = new Set([law.name, ...law.params.map((p) => p.name)]);
  const splits = law.params.flatMap((p): Split[] => {
    const patterns = byType.get(p.type);
    return patterns ? [{ on: p.name, patterns }] : [];
  });
  const tried = [...splits.map((s) => [s]), ...splits.flatMap((a, i) => splits.slice(i + 1).map((b) => [a, b]))];
  for (const on of tried) if (on.reduce((n, s) => n * s.patterns.length, 1) <= MAX_ARMS) yield matchOn(on, visible);
}

/**
 * Try to prove each law. `accepts` checks one candidate body with Bend and returns undefined when Bend accepts it, else Bend's output.
 * Candidates, in order, at most `limit` per law: `{==}`; a split on one parameter, every arm `{==}`; a split on two parameters, every arm `{==}`.
 */
export function findProofs(laws: readonly BendLaw[], decls: ReadonlyMap<string, Decl>, accepts: (law: BendLaw, body: readonly string[]) => string | undefined, limit: number): Search {
  const byType = patternsByType(decls);
  const found: FoundProof[] = [];
  const open: { law: BendLaw; output: string }[] = [];
  const prove = (law: BendLaw): void => {
    let output = "";
    let attempts = 0;
    for (const candidate of candidates(law, byType)) {
      if (attempts++ >= limit) break;
      const body = printTail(candidate, "  ");
      const refused = accepts(law, body);
      if (refused === undefined) {
        found.push({ law, body });
        return;
      }
      output = refused;
    }
    open.push({ law, output });
  };
  laws.forEach(prove);
  return { found, open };
}
