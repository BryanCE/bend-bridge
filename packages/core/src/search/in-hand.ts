/**
 * Facts in hand: what an arm knows where Bend refused its goal, and which of that a proof may still use.
 *
 * @module
 */
import type { Refusal } from "../bend-failure.ts";
import { childrenOf, printedLemma, readTerm, replaceTerm, sameHead, sameTerm, showTerm, substitute, type Lemma, type Term } from "../bend-read.ts";
import type { BendLaw, Param } from "../bend-term.ts";
import { freshName } from "../bend-names.ts";
import { toldTo, type Arm, type Computed } from "./candidate.ts";
import { isTranslated, namesIn, readSignature, termsIn, type Call } from "./terms.ts";

/** What using a fact takes: the law's hypotheses, by name, each of which Bend lets a proof use once, and the smaller values the law under proof is called on. */
export type Uses = { readonly hypotheses: readonly string[]; readonly smaller: readonly string[] };

/** What a step that rewrites with a lemma or a found law alone takes. */
export const NO_USES: Uses = { hypotheses: [], smaller: [] };

/** A fact an arm knows: an equality with no parameters, whose `name` is the term that proves it, and the lemmas and laws that term is by, by name. */
export type Known = Lemma & Uses & { readonly facts: readonly string[] };

/** `known` read right to left. */
export const flipped = (known: Known): Known => ({ ...known, name: `Equal.sym(${known.type}, ${showTerm(known.lhs)}, ${showTerm(known.rhs)}, ${known.name})`, lhs: known.rhs, rhs: known.lhs });

/** `known` with the right side of `by`, an equality with no parameters, at every place its left side is; undefined where it is nowhere. */
export function rewritten(known: Known, by: Lemma & Pick<Known, "facts">): Known | undefined {
  const hole = freshName("x", new Set([known.lhs, known.rhs, by.lhs, by.rhs].flatMap((side) => [...namesIn(side)])));
  const trans = (from: Term, through: Term, to: Term, first: string, then: string): string => `Equal.trans(${known.type}, ${[from, through, to].map(showTerm).join(", ")}, ${first}, ${then})`;
  let made = known;
  for (const side of ["lhs", "rhs"] as const) {
    const before = made[side];
    const after = replaceTerm(before, by.lhs, by.rhs);
    if (sameTerm(after, before)) continue;
    const same = `Equal.cong(${by.type}, ${known.type}, ${hole} => ${showTerm(replaceTerm(before, by.lhs, { t: "var", name: hole }))}, ${showTerm(by.lhs)}, ${showTerm(by.rhs)}, ${by.name})`;
    const name = side === "lhs"
      ? trans(after, before, made.rhs, `Equal.sym(${known.type}, ${showTerm(before)}, ${showTerm(after)}, ${same})`, made.name)
      : trans(made.lhs, before, after, made.name, same);
    made = { ...made, name, [side]: after };
  }
  return made === known ? undefined : { ...made, facts: [...known.facts, ...by.facts] };
}

/**
 * A fact an arm knows for every value of the variables `over`: what the law says of a smaller value whatever its other parameters are, or what a helper law is told of that.
 * `at` is the fact for some values of those, and `by` the call in it of a translated def that takes each of them as it is: a loop, on what it carries.
 */
export type Open = Uses & { readonly over: readonly Param[]; readonly by: Call; readonly at: (values: ReadonlyMap<string, Term>) => Known };

/** A goal Bend refused, and the facts its arm may still use there, those about smaller values first. `open` has those it knows for every value of some variables: `inHand` has each for the values the goal has. `fields` are the arm's, as {@link Arm} has them. */
export type Stuck = Refusal & Pick<Arm, "fields"> & { readonly inHand: readonly Known[]; readonly open: readonly Open[] };

/** What using all of `uses` takes. */
export const usesOf = (uses: readonly Uses[]): Uses => ({ hypotheses: uses.flatMap((u) => u.hypotheses), smaller: uses.flatMap((u) => u.smaller) });

/** Whether one proof may use all of `uses`: no two take the same hypothesis. */
export function fitTogether(uses: readonly Uses[]): boolean {
  const { hypotheses } = usesOf(uses);
  return new Set(hypotheses).size === hypotheses.length;
}

/** Those of `known` that one proof may use together, the first ones first. */
export const together = <Used extends Uses>(known: readonly Used[]): readonly Used[] =>
  known.reduce<readonly Used[]>((kept, next) => (fitTogether([...kept, next]) ? [...kept, next] : kept), []);

/** Each variable of `names` that `pattern` holds as it is, itself or through any number of constructors, with what `x` has there. A place `x` has another constructor at gives none. */
function heldIn(pattern: Term, x: Term, names: ReadonlySet<string>): readonly (readonly [string, Term])[] {
  if (pattern.t === "var") return names.has(pattern.name) ? [[pattern.name, x]] : [];
  if (pattern.t === "call" || !sameHead(pattern, x)) return [];
  const children = childrenOf(x);
  return childrenOf(pattern).flatMap((child, i) => heldIn(child, children[i] ?? child, names));
}

/** The variables of `names` that the call `x` takes as they are: what a loop carries, loose or inside a record. */
export const takenBy = (x: Call, names: ReadonlySet<string>): ReadonlySet<string> => new Set(x.args.flatMap((arg) => heldIn(arg, arg, names)).map(([name]) => name));

/** The fact `at`, of what `uses` takes, for every value of `over`; undefined where it has no call that takes each of those as it is. */
export function openFact(over: readonly Param[], at: Open["at"]): Open | undefined {
  const { lhs, rhs, hypotheses, smaller } = at(new Map());
  const names = new Set(over.map((p) => p.name));
  const by = [lhs, rhs].flatMap((side) => termsIn(side)).find((x): x is Call => x.t === "call" && isTranslated(x) && takenBy(x, names).size === names.size);
  return by && over.length > 0 ? { over, by, at, hypotheses, smaller } : undefined;
}

/** What `x` gives each variable of `names` that `by` takes as it is, where `x` is a call of the same def; undefined for any other term. */
export function givenTo(by: Call, x: Term, names: ReadonlySet<string>): ReadonlyMap<string, Term> | undefined {
  if (x.t !== "call" || x.fn !== by.fn) return undefined;
  return new Map(by.args.flatMap((arg, i) => {
    const given = x.args[i];
    return given ? heldIn(arg, given, names) : [];
  }));
}

/** Every term in the two sides of a refused goal. */
const termsOf = ({ expected, observed }: Refusal): readonly Term[] => [expected, observed].flatMap((side) => termsIn(readTerm(side) ?? { t: "lit", text: side }));

/** `open` for the values each call in `goal` gives what it is about, such as the tail and what the next round of a loop carries. */
const instancesOf = ({ over, by, at }: Open, goal: Refusal): readonly Known[] =>
  termsOf(goal).flatMap((x) => {
    const values = givenTo(by, x, new Set(over.map((p) => p.name)));
    return values && sameTerm(substitute(by, values), x) ? [at(values)] : [];
  });

/** Those of the open facts whose call the goal has short of what it carries, as `loop(rest)` handed to the loop's body: the values come only when Bend computes further. */
export const awaitingValues = (stuck: Stuck): readonly Open[] => {
  const calls = termsOf(stuck);
  return stuck.open.filter(({ by }) => calls.some((x) => x.t === "call" && x.fn === by.fn && x.args.length < by.args.length && x.args.every((arg, i) => sameTerm(arg, by.args[i] ?? arg))));
};

/** What each open fact a proof is told says, by the name and the type of it, as Bend prints that. */
function toldOpen({ name, type }: Param): Open | undefined {
  const { params, ret } = readSignature(type) ?? { params: [], ret: "" };
  const known = printedLemma(name, ret);
  return known && openFact(params, (values) => ({
    ...known, name: `${name}(${params.map((p) => showTerm(values.get(p.name) ?? { t: "var", name: p.name })).join(", ")})`,
    lhs: substitute(known.lhs, values), rhs: substitute(known.rhs, values), hypotheses: [name], smaller: [], facts: [],
  }));
}

/** The refused goal of an arm of `law`, with `fields`, that ends as `ending` says, with the facts it hasn't used up: what the law says of smaller values, for the values the goal has too, and each hypothesis that says what a condition computes to. */
export function stuckOf(law: BendLaw, refused: Refusal, { steps, smaller, open: assumed }: Computed, { fields }: Pick<Arm, "fields">): Stuck {
  const names = new Set(toldTo(law));
  const told = refused.context.filter(({ name }) => names.has(name));
  const hypotheses = told.flatMap(({ name, type }): Known[] => {
    const known = printedLemma(name, type);
    // A condition that is a variable is split instead: each side then says more than this one value of it.
    return known?.params.length === 0 && known.lhs.t === "call" ? [{ ...known, hypotheses: [name], smaller: [], facts: [] }] : [];
  });
  const isLeft = (uses: Uses): boolean => fitTogether([usesOf(steps), uses]);
  const open = [...assumed, ...told.flatMap((p) => toldOpen(p) ?? [])].filter(isLeft);
  const known = [...smaller, ...open.flatMap((fact) => instancesOf(fact, refused)), ...hypotheses].filter(isLeft);
  const sayTheSame = (a: Known, b: Known): boolean => sameTerm(a.lhs, b.lhs) && sameTerm(a.rhs, b.rhs);
  return { ...refused, fields, inHand: known.filter((fact, i) => known.findIndex((other) => sayTheSame(other, fact)) === i), open };
}
