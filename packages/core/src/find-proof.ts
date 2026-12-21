/**
 * The proof search: candidate proofs of a law, in a fixed order, until Bend accepts one. Nothing
 * here is trusted: every candidate is a Bend def, and Bend's checker decides.
 *
 * Pure: the caller runs Bend (`accepts`) and writes the files.
 *
 * @module
 */
import { readBendOutcome } from "./bend-failure.ts";
import { printTail, type BendLaw, type Expr, type Tail } from "./bend-term.ts";
import { bendTypeOf } from "./emit-bend.ts";
import { TRANSLATION_ALIASES } from "./emit-translation.ts";
import type { Decl, K } from "./ir.ts";
import { casesOf, ctorOf, freshName } from "./lower-host.ts";

/**
 * A proof bend-bridge found: the law, and the proof body as Bend lines indented under the def. The
 * body is the one for the found proofs file, so a proof by induction calls the law as `L.<law>`.
 */
export type FoundProof = { readonly law: BendLaw; readonly body: readonly string[] };

/** What a search returns: the proofs found, and the laws still open, each with Bend's output for its last attempt. */
export type Search = { readonly found: readonly FoundProof[]; readonly open: readonly { readonly law: BendLaw; readonly output: string }[] };

/** The most arms a candidate may have; a larger one is skipped. */
const MAX_ARMS = 64;

/** One field a constructor binds, and what the proof does with it. */
type Slot =
  | { readonly name: string; readonly use: "bound" }
  /** A smaller value of the type being matched: the law is called on it. */
  | { readonly name: string; readonly use: "smaller" }
  /** Matched in turn, right inside the arm. */
  | { readonly name: string; readonly use: "opened"; readonly patterns: readonly Pattern[] };

/** One constructor a variable is split into: its Bend name, and its fields. */
type Pattern = { readonly ctor: string; readonly fields: readonly Slot[] };

/** A variable to match on, and the constructors of its type. */
type Split = { readonly on: string; readonly patterns: readonly Pattern[] };

/** The constructors to split a type into, by the type's Bend text; undefined when it can't be split this way. */
type PatternsOf = (type: string) => readonly Pattern[] | undefined;

/** The ways to split a parameter: into its cases, or for induction, most direct first. */
type Ways = { readonly cases: PatternsOf; readonly inductions: readonly PatternsOf[] };

/** A proof body, given the name the law goes by in the file it is written to. */
type Proof = (self: string) => readonly string[];

/** The proofs to try, in order. Each `yield` hands one over, and resumes with Bend's output when Bend refuses it. */
type Attempts = Generator<Proof, void, string>;

/** Proof by computation: both sides reduce to the same value. */
const COMPUTE: Expr = { t: "lit", text: "{==}" };

const NAT: K = { k: "num", bend: "Nat" };

/** How a parameter of each type can be split, over the types in `decls`. */
function waysToSplit(decls: ReadonlyMap<string, Decl>): Ways {
  const types = `${TRANSLATION_ALIASES.types}.`;
  const byType = new Map<string, readonly Pattern[]>([[bendTypeOf({ k: "bool" }, decls), [{ ctor: "True", fields: [] }, { ctor: "False", fields: [] }]]]);
  for (const [name, decl] of decls) {
    byType.set(bendTypeOf({ k: "ref", name }, decls, types), casesOf(decl).map((c) => ({ ctor: ctorOf(types, c), fields: c.fields.map((f) => ({ name: f.bend, use: "bound" })) })));
  }
  const nat = bendTypeOf(NAT, decls);
  const [open = "", close = ""] = bendTypeOf({ k: "array", item: NAT }, decls).split(nat);
  const itemOf = (type: string): string | undefined => (type.startsWith(open) && type.endsWith(close) ? type.slice(open.length, -close.length) : undefined);
  const list = (head: Slot): readonly Pattern[] => [{ ctor: "Nil", fields: [] }, { ctor: "Con", fields: [head, { name: "tail", use: "smaller" }] }];
  return {
    cases: (type) => byType.get(type),
    inductions: [
      (type) => (type === nat ? [{ ctor: "Zero", fields: [] }, { ctor: "Succ", fields: [{ name: "pred", use: "smaller" }] }] : undefined),
      (type) => (itemOf(type) === undefined ? undefined : list({ name: "head", use: "bound" })),
      (type) => {
        const patterns = byType.get(itemOf(type) ?? "");
        return patterns && list({ name: "head", use: "opened", patterns });
      },
    ],
  };
}

/** How many arms matching on every one of `splits` gives. */
const armsOf = (splits: readonly Split[]): number =>
  splits.reduce((n, s) => n * s.patterns.reduce((sum, p) => sum + armsOf(p.fields.flatMap((f) => (f.use === "opened" ? [{ on: f.name, patterns: f.patterns }] : []))), 0), 1);

/** Where an arm is: what each split parameter is there (the smaller value, under induction), and whether the law may be called. */
type Arm = { readonly values: ReadonlyMap<string, Expr>; readonly smaller: boolean };

/** A match on each split in turn, nested, with `leaf` in every arm. `visible` holds the names an arm's binders can't take. */
function matchOn(splits: readonly Split[], visible: ReadonlySet<string>, leaf: (arm: Arm) => Expr, at: Arm = { values: new Map(), smaller: false }): Tail {
  const [split, ...rest] = splits;
  if (!split) return leaf(at);
  const arms = split.patterns.map((p) => {
    const names = new Set(visible);
    const slots = p.fields.map((field) => {
      const bind = freshName(`${split.on}_${field.name}`, names);
      names.add(bind);
      return { field, bind };
    });
    const binds = slots.map((s) => s.bind);
    const opened = slots.flatMap(({ field, bind }): Split[] => (field.use === "opened" ? [{ on: bind, patterns: field.patterns }] : []));
    const smaller = slots.find((s) => s.field.use === "smaller")?.bind;
    const value: Expr = smaller === undefined ? { t: "ctor", ctor: p.ctor, args: binds.map((name) => ({ t: "var", name })) } : { t: "var", name: smaller };
    const arm: Arm = { values: new Map([...at.values, [split.on, value]]), smaller: at.smaller || smaller !== undefined };
    return { ctor: p.ctor, binds, body: matchOn([...opened, ...rest], names, leaf, arm) };
  });
  return { t: "match", on: split.on, arms };
}

/**
 * Proofs by induction with one shape. First, every arm with a smaller value calls the law on it.
 * When Bend refuses that, each arm settles alone: it starts as `{==}`, and calls the law once Bend
 * refuses its `{==}`. `start` is the line of the checked file a body starts at.
 */
function* induct(law: BendLaw, splits: readonly Split[], visible: ReadonlySet<string>, start: number | undefined): Attempts {
  const calling: Proof = (self) =>
    printTail(matchOn(splits, visible, (arm) => (arm.smaller ? { t: "call", fn: self, args: law.params.map((p) => arm.values.get(p.name) ?? { t: "var", name: p.name }) } : COMPUTE)), "  ");
  // Every `{==}` of `calling` is in an arm with no smaller value, so a refused one ends this shape.
  if (readBendOutcome(yield calling).kind === "mismatch" || start === undefined) return;
  // Line for line the same as `calling`, but for the arms that call.
  const computing = printTail(matchOn(splits, visible, () => COMPUTE), "  ");
  const isCall = (line: string, i: number): boolean => !line.endsWith(":") && line !== computing[i];
  const undecided = new Set(calling(law.name).flatMap((line, i) => (isCall(line, i) ? [i] : [])));
  // With no arm left undecided, every arm calls: that is `calling` again.
  while (undecided.size > 0) {
    const computed = new Set(undecided);
    const outcome = readBendOutcome(yield (self) => calling(self).map((line, i) => (computed.has(i) ? computing[i] ?? line : line)));
    if (outcome.kind !== "mismatch" || !undecided.delete(outcome.line - start)) return;
  }
}

/** The proofs of `law` to try, in order. */
function* attempts(law: BendLaw, ways: Ways): Attempts {
  // This body is one line, so where Bend refuses it is where every body starts.
  const computed = readBendOutcome(yield () => printTail(COMPUTE, "  "));
  const start = computed.kind === "mismatch" ? computed.line : undefined;
  const visible = new Set([law.name, ...law.params.map((p) => p.name)]);
  const splitsBy = (way: PatternsOf): readonly Split[] =>
    law.params.flatMap((p) => {
      const patterns = way(p.type);
      return patterns ? [{ on: p.name, patterns }] : [];
    });
  const fits = (splits: readonly Split[]): boolean => armsOf(splits) <= MAX_ARMS;

  const cases = splitsBy(ways.cases);
  const split = [...cases.map((s) => [s]), ...cases.flatMap((a, i) => cases.slice(i + 1).map((b) => [a, b]))];
  for (const on of split.filter(fits)) yield () => printTail(matchOn(on, visible, () => COMPUTE), "  ");

  const inductions = ways.inductions.flatMap(splitsBy);
  // Bend matches parameters only in the order they are declared.
  const inOrder = (splits: readonly Split[]): readonly Split[] => law.params.flatMap((p) => splits.filter((s) => s.on === p.name));
  const shapes = [...inductions.map((s) => [s]), ...inductions.flatMap((s) => cases.filter((c) => c.on !== s.on).map((c) => inOrder([c, s])))];
  for (const on of shapes.filter(fits)) yield* induct(law, on, visible, start);
}

/**
 * Try to prove each law. `accepts` checks one candidate body with Bend and returns undefined when Bend accepts it, else Bend's output.
 * It must put every body of a law at the same line of the file it checks.
 *
 * Candidates, in order, at most `limit` per law:
 * 1. `{==}`
 * 2. a split on one parameter, then on two, every arm `{==}`
 * 3. induction on a `Nat` parameter, then on a list, then on a list with its head split into its cases
 * 4. each of those inductions with one other parameter split too
 *
 * An induction arm calls the law on the smaller value, or is `{==}` when that is what holds there.
 */
export function findProofs(laws: readonly BendLaw[], decls: ReadonlyMap<string, Decl>, accepts: (law: BendLaw, body: readonly string[]) => string | undefined, limit: number): Search {
  const ways = waysToSplit(decls);
  const found: FoundProof[] = [];
  const open: { law: BendLaw; output: string }[] = [];
  const prove = (law: BendLaw): void => {
    const search = attempts(law, ways);
    let output = "";
    let next = search.next();
    for (let tried = 0; !next.done && tried < limit; tried++) {
      const refused = accepts(law, next.value(law.name));
      if (refused === undefined) {
        found.push({ law, body: next.value(`${TRANSLATION_ALIASES.laws}.${law.name}`) });
        return;
      }
      output = refused;
      next = search.next(refused);
    }
    open.push({ law, output });
  };
  laws.forEach(prove);
  return { found, open };
}
