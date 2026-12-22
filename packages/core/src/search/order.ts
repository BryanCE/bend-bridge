/**
 * Order: what each comparison of two Nats in a goal computes to, by a fact an arm knows, or by a lemma, from as many facts as it needs, as `a <= b` gives `a <= 1n+b`.
 * A rewrite can't use a lemma that needs facts: its left side says nothing of them.
 *
 * @module
 */
import { childrenOf, printedLemma, rewriteWith, showTerm, type Goal, type Lemma, type Term } from "../bend-read.ts";
import { isEquation } from "./candidate.ts";
import { fitTogether, NO_USES, together, usesOf, type Known, type Uses } from "./in-hand.ts";
import { NAT_LAWS, readSignature, termsIn, type PrintedType } from "./terms.ts";

/** An equality to rewrite a goal with, the lemma or law it is by, by name, where there is one, and what it takes. */
export type Rewrite = Known & { readonly fact: string | undefined };

/** A comparison of two Nats as Bend prints it, and whether it holds. */
type Comparison = { readonly def: string; readonly a: Term; readonly b: Term; readonly holds: boolean };

const call = (fn: string, ...args: Term[]): Term => ({ t: "call", fn, args });
const compare = (def: string, a: Term, b: Term): Term => call(def, call("Nat.cmp", a, b));
const not = (x: Term): Term => call("Bool.not", x);
const TRUE: Term = { t: "ctor", ctor: "True", args: [] };
const bool = (holds: boolean): Term => (holds ? TRUE : { ...TRUE, ctor: "False" });

/** The comparisons the lemmas are about. Each says something only where it holds. */
const PLAIN: ReadonlySet<string> = new Set(["Cmp.is_le", "Cmp.is_lt", "Cmp.is_eq"]);

/**
 * Every other way to say one of those of `a` and `b`, by the comparison and whether it holds: the law that says the two are equal, what it
 * is said as, over `b` and `a` where `flipped`. One that doesn't hold is `!` of that.
 */
const SPELLINGS: ReadonlyMap<string, { readonly law: string; readonly as: string; readonly flipped: boolean }> = new Map([
  ["Cmp.is_ge true", { law: `${NAT_LAWS}.lemma.ge_flip`, as: "Cmp.is_le", flipped: true }],
  ["Cmp.is_gt true", { law: `${NAT_LAWS}.lemma.gt_flip`, as: "Cmp.is_lt", flipped: true }],
  ["Cmp.is_lt false", { law: `${NAT_LAWS}.fact.lt_not_le`, as: "Cmp.is_le", flipped: true }],
  ["Cmp.is_gt false", { law: `${NAT_LAWS}.fact.gt_not_le`, as: "Cmp.is_le", flipped: false }],
  ["Cmp.is_le false", { law: `${NAT_LAWS}.fact.le_not_lt`, as: "Cmp.is_lt", flipped: true }],
  ["Cmp.is_ge false", { law: `${NAT_LAWS}.lemma.ge_not_lt`, as: "Cmp.is_lt", flipped: false }],
]);

/** The comparison `x` is, under any number of `!`, where `x` is `holds`; undefined for any other term. */
function readComparison(x: Term, holds: boolean): Comparison | undefined {
  const [inner, ...others] = x.t === "call" ? x.args : [];
  if (x.t !== "call" || !inner || others.length > 0) return undefined;
  if (x.fn === "Bool.not") return readComparison(inner, !holds);
  const [a, b] = inner.t === "call" && inner.fn === "Nat.cmp" ? inner.args : [];
  return a && b && { def: x.fn, a, b, holds };
}

/** A comparison that holds, as the lemmas say it, and the equality that says so of how Bend prints it, with the `law` that gives it; no equality where that is the same. */
type Plain = { readonly says: Term; readonly spelling: (Lemma & { readonly law: string }) | undefined };

/** `comparison` as the lemmas say it; undefined where no lemma is about it, such as two numbers that aren't equal. */
function plainOf({ def, a, b, holds }: Comparison): Plain | undefined {
  if (holds && PLAIN.has(def)) return { says: compare(def, a, b), spelling: undefined };
  const spelling = SPELLINGS.get(`${def} ${holds}`);
  if (!spelling) return undefined;
  const says = spelling.flipped ? compare(spelling.as, b, a) : compare(spelling.as, a, b);
  return { says, spelling: { law: spelling.law, name: `${spelling.law}(${showTerm(a)}, ${showTerm(b)})`, params: [], lhs: compare(def, a, b), rhs: holds ? says : not(says), type: "Bool" } };
}

/** Whether `x` is `True{}` or `False{}`, and which; undefined for any other term. */
const boolOf = (x: Term): boolean | undefined => (x.t === "ctor" && (x.ctor === "True" || x.ctor === "False") ? x.ctor === "True" : undefined);

/** The comparison an equality says holds, or doesn't, whichever side has it. */
function comparisonIn({ lhs, rhs }: Pick<Goal, "lhs" | "rhs">): Comparison | undefined {
  const [left, right] = [boolOf(lhs), boolOf(rhs)];
  return right !== undefined ? readComparison(lhs, right) : left !== undefined ? readComparison(rhs, left) : undefined;
}

/** The term that proves a comparison the lemmas are about, the lemma or law it is by, by name, where there is one, and what it takes. */
type Proof = Uses & { readonly proof: string; readonly fact: string | undefined };

/** A fact as the lemmas say it: what it says holds, and the proof of that. */
type Given = Proof & { readonly says: Term };

/** The proof that `x` is `holds`, from `proof`, which says so of `x` under each `!` there is around it. */
function unwrapped(x: Term, holds: boolean, proof: string): string {
  const [inner] = x.t === "call" && x.fn === "Bool.not" ? x.args : [];
  return inner ? unwrapped(inner, !holds, `${NAT_LAWS}.fact.${holds ? "false_of_not" : "true_of_not"}(${showTerm(inner)}, ${proof})`) : proof;
}

/** `known` as the lemmas say it; undefined where it is no comparison they are about. */
function givenBy(known: Known): Given | undefined {
  const holds = boolOf(known.rhs);
  const comparison = holds === undefined ? undefined : readComparison(known.lhs, holds);
  const plain = comparison && plainOf(comparison);
  if (holds === undefined || !comparison || !plain) return undefined;
  const { says, spelling } = plain;
  const { hypotheses, smaller } = known;
  const printed = unwrapped(known.lhs, holds, known.name);
  if (!spelling) return { says, proof: printed, fact: undefined, hypotheses, smaller };
  const [from, to, value] = [spelling.lhs, spelling.rhs, bool(comparison.holds)].map(showTerm);
  const proof = `Equal.trans(Bool, ${to}, ${from}, ${value}, Equal.sym(Bool, ${from}, ${to}, ${spelling.name}), ${printed})`;
  return { says, proof: unwrapped(spelling.rhs, comparison.holds, proof), fact: spelling.law, hypotheses, smaller };
}

/** Every way to take `n` of `items`, in every order. */
const takes = <Item>(items: readonly Item[], n: number): readonly (readonly Item[])[] =>
  n === 0 ? [[]] : items.flatMap((item, i) => takes(items.toSpliced(i, 1), n - 1).map((others) => [item, ...others]));

/** Several terms as one, so that they are matched together. */
const all = (args: readonly Term[]): Term => ({ t: "ctor", ctor: "All", args });

/** The calls of `lemma` that prove `says`, from as many of `given` as it needs facts, where `statement` is the lemma's as Bend prints it. */
function* callsOf(lemma: string, statement: string, says: Term, given: readonly Given[]): Generator<Proof> {
  const { params, ret } = readSignature(statement) ?? { params: [], ret: "" };
  const claim = printedLemma(lemma, ret);
  const needs = params.filter(isEquation).flatMap((p) => printedLemma(p.name, p.type) ?? []);
  if (!claim || [claim, ...needs].some(({ rhs }) => boolOf(rhs) !== true)) return;
  const values = params.filter((p) => !isEquation(p)).map((p) => p.name);
  // Read as a rewrite, the lemma takes what it claims and needs to the values it is about there.
  const about: Lemma = { name: lemma, params: values, lhs: all([claim, ...needs].map((x) => x.lhs)), rhs: all(values.map((name) => ({ t: "var", name }))), type: "Bool" };
  for (const facts of takes(given, needs.length)) {
    const found = fitTogether(facts) ? rewriteWith(about, { lhs: all([says, ...facts.map((f) => f.says)]), rhs: TRUE, type: "Bool" }, "lhs") : undefined;
    if (!found) continue;
    const args = new Map([...values.map((name, i) => [name, childrenOf(found.goal.lhs).map(showTerm)[i] ?? name] as const), ...needs.map(({ name }, i) => [name, facts[i]?.proof ?? name] as const)]);
    yield { proof: `${lemma}(${params.map((p) => args.get(p.name) ?? p.name).join(", ")})`, fact: lemma, ...usesOf(facts) };
  }
}

/** Whether `lemma` says that something holds, as every lemma an order step uses does. */
export const saysHolds = ({ rhs }: Lemma): boolean => boolOf(rhs) === true;

/** What an order step may use: the facts in hand, those of them the goal isn't rewritten with already, and the lemmas that say something holds, by name. */
export type Order = { readonly inHand: readonly Known[]; readonly unreached: readonly Known[]; readonly lemmas: readonly string[] };

/** The ways to prove `says`, first the one to prefer, up to one Bend can't refuse: what the law says of a smaller value may need a condition that isn't known to hold there. */
function proofsOf(says: Term, { inHand, unreached, lemmas }: Order, printedType: PrintedType): readonly Proof[] {
  const givenIn = (known: readonly Known[]): readonly Given[] => known.flatMap((fact) => givenBy(fact) ?? []);
  const given = givenIn(inHand);
  const ways = function* (): Generator<Proof> {
    yield* givenIn(unreached).filter((fact) => showTerm(fact.says) === showTerm(says));
    for (const lemma of lemmas) yield* callsOf(lemma, printedType(lemma) ?? "", says, given);
  };
  const proofs: Proof[] = [];
  for (const proof of ways()) {
    proofs.push(proof);
    if (proof.smaller.length === 0) break;
  }
  return proofs;
}

/** What each comparison in `goal` may be, the outermost first: that it holds, then that it doesn't, but only what the goal says of one that is all of a side. */
function claimsIn(goal: Goal): readonly Plain[] {
  const whole = comparisonIn(goal);
  const comparisons = new Map([goal.lhs, goal.rhs].flatMap((side) => [...termsIn(side)]).map((x) => [showTerm(x), x]));
  return [...comparisons].flatMap(([text, x]) => [true, false].flatMap((holds): Plain[] => {
    const comparison = x.t === "call" && x.fn !== "Bool.not" ? readComparison(x, holds) : undefined;
    const isDenied = whole !== undefined && whole.holds !== holds && showTerm(compare(whole.def, whole.a, whole.b)) === text;
    const plain = comparison && !isDenied ? plainOf(comparison) : undefined;
    return plain ? [plain] : [];
  }));
}

/**
 * The ways to compute the comparisons of two Nats in `goal`, whether one is all of a side or a part of it: each that a fact in hand or a lemma settles is said as the lemmas say it,
 * then put as true, all in one way. `a > b` is false where `a <= b` is a fact, and `min(a, b) <= a` is true whatever they are. What several of them say is proven once, as Bend lets a proof use a hypothesis once.
 */
export function* settlingsOf(goal: Goal, order: Order, printedType: PrintedType): Generator<readonly Rewrite[]> {
  const claims = claimsIn(goal);
  const settled = [...new Map(claims.map(({ says }) => [showTerm(says), says]))].flatMap(([text, says]) => {
    const proofs = proofsOf(says, order, printedType);
    return proofs.length > 0 ? [{ says, spellings: claims.flatMap((claim) => (showTerm(claim.says) === text ? claim.spelling ?? [] : [])), proofs }] : [];
  });
  const most = Math.max(0, ...settled.map(({ proofs }) => proofs.length));
  for (let nth = 0; nth < most; nth++) {
    const ways = settled.flatMap(({ proofs, ...claim }) => {
      const proof = proofs[nth] ?? proofs[0];
      return proof ? [{ ...claim, ...proof }] : [];
    });
    yield together(ways).flatMap(({ says, spellings, proof, ...by }): Rewrite[] => [
      ...spellings.map(({ law, ...known }) => ({ ...known, fact: law, ...NO_USES })),
      { name: proof, params: [], lhs: says, rhs: TRUE, type: "Bool", ...by },
    ]);
  }
}
