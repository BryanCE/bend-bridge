/**
 * The cases a type has: what a Bend `match` on a value of it opens, and what a branch in the host tells apart.
 *
 * @module
 */
import type { HeldCase } from "./host-ir.ts";
import { declOf, tagName, type Decl, type Field, type K } from "./ir.ts";

/** One way a type is built: its constructor, the host tag that picks it (none for a record or tuple) and its fields; one that `holds` a value has that as its only field. `base` marks a constructor of Bend's own Base. */
export type Case = HeldCase & { readonly ctor: string; readonly fields: readonly Field[]; readonly base?: true };

const BOOL_CASES: readonly Case[] = [{ ctor: "True", tag: "true", fields: [], base: true }, { ctor: "False", tag: "false", fields: [], base: true }];

/** The constructors of Bend's own Maybe: an absent value, and a present one. */
export const MAYBE = { none: "None", some: "Some" } as const;

/** The case `tag`, built by `ctor`, which the host holds as the value of type `k` inside it. */
const holding = (ctor: string, tag: string, k: K): Case => ({ ctor, tag, fields: [{ ts: "value", bend: "value", type: k }], holds: k });

/** The cases a declared type is matched by, in declared order; a record is its one case. */
export const casesOf = (d: Decl): readonly Case[] =>
  d.kind === "union" ? d.cases.map((c) => ({ ctor: c.ctor, tag: tagName(c), fields: c.fields }))
  : d.kind === "enum" ? d.values.map((v) => ({ ctor: v.ctor, tag: v.value, fields: [] }))
  : d.kind === "record" ? [{ ctor: d.ctor, tag: undefined, fields: d.fields }]
  : d.kind === "either" ? d.cases.map((c) => holding(c.ctor, c.is, c.type))
  : [{ ctor: d.ctor, tag: undefined, fields: d.items.map((k, i) => ({ ts: String(i), bend: `v${i}`, type: k })) }];

/** The cases a value of type `k` can be, in declared order; none for one that isn't a bool, an optional or a declared type. */
export const casesOfType = (k: K | undefined, decls: ReadonlyMap<string, Decl>): readonly Case[] => {
  if (k?.k === "bool") return BOOL_CASES;
  if (k?.k === "maybe") return [{ ctor: MAYBE.none, tag: "none", fields: [], base: true }, { ...holding(MAYBE.some, "some", k.inner), base: true }];
  const decl = declOf(k, decls);
  return decl ? casesOf(decl) : [];
};

/** The tags a branch on a value of type `k` can pick an arm by; none for a type that has no tag. */
export const tagsOf = (k: K | undefined, decls: ReadonlyMap<string, Decl>): readonly string[] => casesOfType(k, decls).flatMap((c) => c.tag ?? []);

/** A case's constructor as Bend code names it; `types` qualifies the types file, e.g. `T.`. */
export const ctorOf = (types: string, c: Case): string => (c.base ? c.ctor : `${types}${c.ctor}`);
