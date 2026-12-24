/**
 * One candidate proof of a law: the matches it makes, the arm each leads to, and its body as Bend lines.
 *
 * @module
 */
import { showTerm, substitute, type Term } from "../bend-read.ts";
import { hypothesesOf, printTail, type BendLaw, type Expr, type Param, type Tail } from "../bend-term.ts";
import { TRANSLATION_ALIASES } from "../bend-libraries.ts";
import type { How } from "../proof.ts";
import { freshName } from "../bend-names.ts";
import type { Known, Open, Uses } from "./facts.ts";
import type { Shape, Split } from "./shapes.ts";
import { EMPTY_STRING } from "./terms.ts";

/** The name a law goes by in a proof, its own included. */
export const provenName = (law: BendLaw): string => `${TRANSLATION_ALIASES.laws}.${law.name}`;

/** Where a variable comes from: the law's parameter it is or is read from, and how the developer writes it (`account.suspended`). */
type Origin = { readonly param: string; readonly written: string };

/** A split of a variable a refused goal waits on, below a shape's own. `under` has what each variable matched in that goal's arm is: the split is made only in arms that agree with it. */
export type Opening = Split & Origin & { readonly under: ReadonlyMap<string, Term> };

/** Every match a proof makes. */
export type Matches = { readonly shape: Shape; readonly openings: readonly Opening[] };

/** A `%` line that rewrites a goal, and what it rewrites with: the lemmas or laws `facts`, by the name a proof has for each, or a fact in hand alone. A lemma or a helper law may take facts in hand too. */
export type Step = Uses & { readonly line: string; readonly facts?: readonly string[] };

/**
 * How one arm is proven: by the law on the smaller value `value`, or by computation, after rewriting its goal with each of `steps`.
 * `given` has what the law is called with for its other parameters; one it lacks is what the arm knows of it. `smaller` has what the law
 * says of the arm's smaller values, whichever of it the steps use, and `open` the same for any values of the law's other parameters.
 */
export type Ending = { readonly by: "smaller"; readonly value: string; readonly given: ReadonlyMap<string, Term> } | Computed;

/** An ending by computation. */
export type Computed = { readonly by: "computation"; readonly steps: readonly Step[]; readonly smaller: readonly Known[]; readonly open: readonly Open[] };

/** A proof body as Bend lines, and the arm each line belongs to (undefined for a line above the arms it opens). */
export type Body = { readonly lines: readonly string[]; readonly arms: readonly (number | undefined)[] };

/** A proof: how it goes, and its body. */
export type Proof = { readonly how: How; readonly body: Body };

/** Proof by computation: both sides reduce to the same value. */
export const COMPUTE = { t: "lit", text: "{==}" } satisfies Expr;

/** An arm left open: Bend accepts it, and says what is left to prove there. */
const HOLE = { t: "lit", text: "?TODO" } satisfies Expr;

/**
 * Where an arm is. `matched` has the constructor each matched variable is there, over the names the arm binds, in the order they are
 * matched. `smaller` is the parameter under induction and its smaller values, which the law may be called on: a list's tail, a `Nat`'s
 * predecessor, or each field of a declared type that is of that type, less those the arm splits further. `scope` has the variables
 * Bend still lets the arm match, in binder order, `fields` those that are a field of a type with one constructor, such as a record, and `origins` every variable bound so far. `openings` counts the splits below the shape's, but for
 * those of a type with one constructor, such as a record: they add no arm.
 */
export type Arm = {
  readonly matched: ReadonlyMap<string, Term>;
  readonly smaller: { readonly param: string; readonly values: readonly string[] } | undefined;
  readonly scope: readonly string[];
  readonly fields: readonly string[];
  readonly origins: ReadonlyMap<string, Origin>;
  readonly openings: number;
};

/** What each variable matched in `arm` is there, with no matched variable left in it: a match uses up the variable it opens. */
export function valuesIn({ matched }: Arm): ReadonlyMap<string, Term> {
  const values = new Map<string, Term>();
  // A field is matched after the value it is read from.
  for (const [name, x] of [...matched].toReversed()) values.set(name, substitute(x, values));
  return values;
}

/** The value of constructor `ctor` with its fields bound to `binds`, in the form Bend prints it. */
function printedForm(ctor: string, binds: readonly string[]): Term {
  const args = binds.map((name): Term => ({ t: "var", name }));
  const [first, second] = args;
  if (ctor === "Zero") return { t: "lit", text: "0n" };
  if (ctor === "Succ" && first) return { t: "succ", n: 1, rest: first };
  if (ctor === "SNil") return { t: "lit", text: EMPTY_STRING };
  return ctor === "Con" && first && second ? { t: "cons", head: first, tail: second } : { t: "ctor", ctor, args };
}

/** Whether a parameter is a proof of an equality, as a helper law about a condition takes one, or of one for every value of some variables, `@+at:Nat -> {...}`. */
export const isEquation = ({ type }: Param): boolean => /^(?:@[^{}@]* -> )*\{/.test(type);

/** Whether `law` is a helper law about a condition or another call's result: it alone is told, as a parameter, what that equals. */
export const isAboutCondition = ({ params }: BendLaw): boolean => params.some(isEquation);

/** The names of everything a proof of `law` is told: its conditions, and its parameters that are equalities. */
export const toldTo = (law: BendLaw): readonly string[] => [...hypothesesOf(law.given), ...law.params.filter(isEquation).map((p) => p.name)];

/** The names bound outside a proof's own matches. */
const namesOf = (law: BendLaw): readonly string[] => [...law.params.map((p) => p.name), ...hypothesesOf(law.given)];

/**
 * The split to make at `at`, and the shape's splits left after it; undefined in an arm with none left. Bend matches variables only in
 * binder order, so an opening comes before the shape's next split when its variable is bound before that one's.
 */
function nextSplit({ shape, openings }: Matches, at: Arm): { readonly split: Split; readonly opening: boolean; readonly left: Shape } | undefined {
  const [planned, ...rest] = shape;
  const until = planned ? at.scope.indexOf(planned.on) : at.scope.length;
  const agrees = ({ under }: Opening): boolean => [...at.matched].every(([name, x]) => {
    const there = under.get(name);
    return !there || showTerm(there) === showTerm(x);
  });
  const here = openings.filter(agrees);
  for (const name of at.scope.slice(0, until)) {
    const opening = here.find((o) => o.on === name);
    if (opening) return { split: opening, opening: true, left: shape };
  }
  return planned && { split: planned, opening: false, left: rest };
}

/** The matches of a proof of `law`, nested, with `leaf` in every arm. `reused` holds the names an arm uses more than once. */
function matchOn(law: BendLaw, { shape, openings }: Matches, reused: ReadonlySet<string>, leaf: (arm: Arm) => Expr): Tail {
  const inside = (splits: Shape, at: Arm): Tail => {
    const next = nextSplit({ shape: splits, openings }, at);
    if (!next) return leaf(at);
    const { split: { on, patterns }, left } = next;
    const { param, written } = at.origins.get(on) ?? { param: on, written: on };
    const arms = patterns.map((p) => {
      const names = new Set([...namesOf(law), ...at.origins.keys()]);
      const slots = p.fields.map((field) => {
        const bind = freshName(`${on}_${field.name}`, names);
        names.add(bind);
        return { field, bind };
      });
      const binds = slots.map((s) => s.bind);
      const opened = slots.flatMap(({ field, bind }): Split[] => (field.use === "opened" ? [{ on: bind, patterns: field.patterns }] : []));
      const smaller = slots.flatMap((s) => (s.field.use === "smaller" ? [s.bind] : []));
      const arm: Arm = {
        matched: new Map([...at.matched, [on, printedForm(p.ctor, binds)]]),
        // A match uses up the variable it opens, so the law can't be called on it below.
        smaller: smaller.length ? { param: on, values: smaller } : at.smaller && { ...at.smaller, values: at.smaller.values.filter((name) => name !== on) },
        scope: [...binds, ...at.scope.slice(at.scope.indexOf(on) + 1)],
        fields: patterns.length === 1 ? [...at.fields, ...binds] : at.fields,
        origins: new Map([...at.origins, ...slots.map(({ field, bind }) => [bind, { param, written: written + field.read }] as const)]),
        openings: at.openings + (next.opening && patterns.length > 1 ? 1 : 0),
      };
      return { ctor: p.ctor, binds: binds.map((name) => (reused.has(name) ? `+${name}` : name)), body: inside([...opened, ...left], arm) };
    });
    return { t: "match", on, arms };
  };
  const params = law.params.map((p) => p.name);
  return inside(shape, { matched: new Map(), smaller: undefined, scope: params, fields: [], origins: new Map(params.map((name) => [name, { param: name, written: name }])), openings: 0 });
}

/** The arms of a proof of `law` with these matches, in order. */
export function armsIn(law: BendLaw, matches: Matches): readonly Arm[] {
  const arms: Arm[] = [];
  matchOn(law, matches, new Set(), (arm) => {
    arms.push(arm);
    return COMPUTE;
  });
  return arms;
}

/** The rewrites of an arm. */
const stepsOf = (ending: Ending | undefined): readonly Step[] => (ending?.by === "computation" ? ending.steps : []);

/** Whether an arm rewrites its goal with the law on a smaller value. */
export const usesSmaller = (ending: Ending): boolean => stepsOf(ending).some((step) => step.smaller.length > 0);

/** How the proof of `law` with these matches and endings goes. */
function howOf(law: BendLaw, { shape, openings }: Matches, endings: readonly Ending[]): How {
  const split = [...shape.map(({ on }): Origin => ({ param: on, written: on })), ...openings];
  return {
    method: endings.some((e) => e.by === "smaller" || usesSmaller(e)) ? "induction" : split.length ? "cases" : "computation",
    on: [...new Set(law.params.flatMap((p) => split.filter((s) => s.param === p.name).map((s) => s.written)))],
    uses: [...new Set(endings.flatMap(stepsOf).flatMap((step) => step.facts ?? []))],
  };
}

/** The Bend text an ending writes for the names its arm binds. */
const writtenIn = (ending: Ending): readonly string[] => (ending.by === "smaller" ? [...ending.given.values()].map(showTerm) : ending.steps.map((step) => step.line));

/** `law` in `arm` on the smaller value `value`, and on `given`, else what the arm knows, for the other parameters: `given` has values for those, or for the variables in what the arm knows of one. It is passed the law's hypotheses on. */
export function onSmaller(law: BendLaw, arm: Arm, value: string, given: ReadonlyMap<string, Term>): Expr {
  const values = valuesIn(arm);
  const args = law.params.map(({ name }): Expr => {
    if (name === arm.smaller?.param) return { t: "var", name: value };
    const matched = values.get(name);
    const known = given.get(name) ?? (matched && substitute(matched, given));
    return known ? { t: "lit", text: showTerm(known) } : { t: "var", name };
  });
  return { t: "call", fn: provenName(law), args: [...args, ...hypothesesOf(law.given).map((name): Expr => ({ t: "var", name }))] };
}

/** The body of the proof with these matches, each arm ending as `endings` says, by its place among the arms: one with no ending there is left open. */
export function bodyWith(law: BendLaw, matches: Matches, endings: ReadonlyMap<number, Ending>): Body {
  // A rewrite, or what the law is called with, may name a variable several times, and Bend wants such a binder marked.
  const reused = new Set([...endings.values()].flatMap(writtenIn).flatMap((text) => text.match(/[A-Za-z_]\w*/g) ?? []));
  let leaf = 0;
  const tail = matchOn(law, matches, reused, (arm) => {
    const ending = endings.get(leaf++);
    if (!ending) return HOLE;
    return ending.by === "smaller" ? onSmaller(law, arm, ending.value, ending.given) : COMPUTE;
  });
  const lines: string[] = [];
  const arms: (number | undefined)[] = [];
  let arm = 0;
  for (const line of printTail(tail, "  ")) {
    const own = line.endsWith(":") ? undefined : arm++;
    const steps = own === undefined ? [] : stepsOf(endings.get(own)).map((step) => step.line);
    // An arm is one line, `case X: {==}`; with steps, they and the `{==}` go on lines of their own under it.
    const [indent = ""] = /^ */.exec(line) ?? [];
    const head = line.slice(indent.length, -COMPUTE.text.length).trimEnd();
    const inside = head ? `${indent}  ` : indent;
    const written = steps.length ? [...(head ? [indent + head] : []), ...[...steps, COMPUTE.text].map((step) => inside + step)] : [line];
    lines.push(...written);
    arms.push(...written.map(() => own));
  }
  return { lines, arms };
}

/** The proof with these matches, each arm ending as `endings` says. */
export const proofWith = (law: BendLaw, matches: Matches, endings: readonly Ending[]): Proof => ({ how: howOf(law, matches, endings), body: bodyWith(law, matches, new Map(endings.entries())) });
