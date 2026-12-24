/**
 * Sums, products, minimums and maximums whose terms are in another order: the steps that sort them, found by a procedure instead of a search.
 *
 * @module
 */
import { natOf, showTerm, type Goal, type Lemma, type Term } from "../bend-read.ts";
import { INT_ALIAS } from "../bend-libraries.ts";
import { OPS } from "../ops.ts";
import { oncePer } from "../remember.ts";
import type { Fact } from "./context.ts";
import { differencesBetween, NAT_LAWS, termsIn } from "./terms.ts";

/** An operator whose terms may be grouped and ordered in any way: its def, the Bend type it is over, and the facts that say so, as a proof names them. */
type Operator = {
  readonly def: string;
  readonly type: string;
  /** `(a . b) . c == a . (b . c)`. */
  readonly assoc: string;
  /** `a . b == b . a`. */
  readonly comm: string;
  /** `a . (b . c) == b . (a . c)`. */
  readonly leftComm: string;
  /** Whether `1n+x` is this operator on `1n` and `x`, so that its literals add up as Bend computes. */
  readonly counts: boolean;
};

const INT = `${INT_ALIAS}.Int`;

/** The operator `def` over `type`, whose laws are named under `laws`, each after what it calls the operator, `short`. */
const operatorOf = (def: string, type: string, laws: string, short: string, counts = false): Operator =>
  ({ def, type, assoc: `${laws}.lemma.${short}_assoc`, comm: `${laws}.lemma.${short}_comm`, leftComm: `${laws}.fact.${short}_left_comm`, counts });

const OPERATORS: readonly Operator[] = [
  operatorOf(OPS["nat.add"].bend, "Nat", NAT_LAWS, "add", true),
  operatorOf(OPS["nat.mul"].bend, "Nat", NAT_LAWS, "mul"),
  operatorOf(OPS["nat.min"].bend, "Nat", NAT_LAWS, "min"),
  operatorOf(OPS["nat.max"].bend, "Nat", NAT_LAWS, "max"),
  operatorOf(OPS["int.add"].bend, INT, INT, "add"),
];

/** Whether `def` is an operator whose terms are sorted here. */
export const isSummed = (def: string): boolean => OPERATORS.some((operator) => operator.def === def);

/** Whether a side of `goal` has one of those operators in it. */
export const hasSum = ({ lhs, rhs }: Goal): boolean => [lhs, rhs].some((side) => termsIn(side).some((at) => at.t === "call" && isSummed(at.fn)));

/** What the operator is on in `x`; undefined where `x` is one term of it. */
function operandsOf({ def, counts }: Operator, x: Term): readonly [Term, Term] | undefined {
  if (x.t === "succ" && counts) return [{ t: "lit", text: `${x.n}n` }, x.rest];
  const [left, right] = x.t === "call" && x.fn === def ? x.args : [];
  return left && right && [left, right];
}

/** The terms the operator puts together in `x`, left to right. */
const termsOf = (operator: Operator, x: Term): readonly Term[] => operandsOf(operator, x)?.flatMap((side) => termsOf(operator, side)) ?? [x];

/** The terms of `x` counted with repeats, as text that is equal for two trees with the same terms in any order. */
function tallyOf(operator: Operator, x: Term): string {
  const terms = termsOf(operator, x);
  const literals = operator.counts ? terms.flatMap((term) => natOf(term) ?? []) : [];
  const others = operator.counts ? terms.filter((term) => natOf(term) === undefined) : terms;
  return [literals.reduce((sum, n) => sum + n, 0), ...others.map(showTerm).toSorted()].join("\n");
}

/** A rewrite with one of an operator's facts: its name, and the fact for the terms it is used on. */
export type Sorting = { readonly fact: string; readonly known: Lemma };

/**
 * The next rewrite that brings `x` nearer to its terms nested to the right, in the order of their text, those in `last` after the others; undefined when they are. A
 * literal's text comes before a name's, so `Nat` literals end up first, where Bend adds them up.
 */
function sortingOf(operator: Operator, x: Term, last: ReadonlySet<string> = new Set()): Sorting | undefined {
  const operands = operandsOf(operator, x);
  if (!operands) return undefined;
  const [left, right] = operands;
  const on = (a: Term, b: Term): Term => ({ t: "call", fn: operator.def, args: [a, b] });
  const by = (fact: string, args: readonly Term[], rhs: Term): Sorting => ({ fact, known: { name: `${fact}(${args.map(showTerm).join(", ")})`, params: [], lhs: x, rhs, type: operator.type } });
  const grouped = operandsOf(operator, left);
  if (grouped) {
    const [a, b] = grouped;
    return by(operator.assoc, [a, b, right], on(a, on(b, right)));
  }
  const inside = sortingOf(operator, right, last);
  if (inside) return inside;
  const [next, rest] = operandsOf(operator, right) ?? [right];
  const place = (term: Term): string => `${last.has(showTerm(term)) ? 1 : 0} ${showTerm(term)}`;
  if (place(left) <= place(next)) return undefined;
  return rest ? by(operator.leftComm, [left, next, rest], on(next, on(left, rest))) : by(operator.comm, [left, right], on(right, left));
}

/** The operators whose lemmas are in `facts`: only those are sorted. */
const operatorsBy = oncePer((facts: readonly Fact[]): readonly Operator[] => {
  const names = new Set(facts.flatMap((fact) => (fact.kind === "lemma" ? [fact.lemma.name] : [])));
  return OPERATORS.filter(({ assoc, comm }) => names.has(assoc) && names.has(comm));
});

/** The next rewrite that sorts the terms of `x`, one operator put together; undefined when they are sorted, or it is no such operator. */
export function nextSorted(x: Term, facts: readonly Fact[]): Sorting | undefined {
  const operator = operatorsBy(facts).find((o) => operandsOf(o, x));
  return operator && sortingOf(operator, x);
}

/**
 * The next rewrite that brings the terms of `part`, sorted, together in a sum of `goal` that has them all, whatever else it has: nested to the right, the terms put last are a sum of their own.
 * `1n+(b+a)` has `a+b` once it is `1n+(a+b)`. Undefined when they are together, or no sum has them.
 */
export function nextGathered({ lhs, rhs }: Goal, part: Term, facts: readonly Fact[]): Sorting | undefined {
  const operator = operatorsBy(facts).find((o) => operandsOf(o, part));
  if (!operator) return undefined;
  const wanted = termsOf(operator, part).map(showTerm);
  for (const x of [lhs, rhs].flatMap((side) => termsIn(side))) {
    if (!operandsOf(operator, x)) continue;
    const others = termsOf(operator, x).map(showTerm);
    const hasAll = wanted.every((term) => {
      const at = others.indexOf(term);
      if (at >= 0) others.splice(at, 1);
      return at >= 0;
    });
    const next = hasAll ? sortingOf(operator, x, new Set(wanted)) : undefined;
    if (next) return next;
  }
  return undefined;
}

/**
 * The next rewrite that sorts the terms of a goal whose sides are the same but for the order and the grouping of the terms of some
 * operators; undefined when they are sorted, or the sides differ in any other way. Only an operator whose lemmas are in `facts` is sorted.
 */
export function nextSorting({ lhs, rhs }: Goal, facts: readonly Fact[]): Sorting | undefined {
  const operators = operatorsBy(facts);
  const trees = differencesBetween(lhs, rhs, (a, b) => {
    const operator = operators.find((o) => (operandsOf(o, a) ?? operandsOf(o, b)) && tallyOf(o, a) === tallyOf(o, b));
    return operator && { operator, sides: [a, b] };
  });
  for (const { operator, sides } of trees ?? []) {
    for (const side of sides) {
      const next = sortingOf(operator, side);
      if (next) return next;
    }
  }
  return undefined;
}
