/**
 * Order: what each comparison of two Nats in a goal computes to, by a fact an arm knows, or by a lemma, from as many facts as it needs, as `a <= b` gives `a <= 1n+b`.
 * A rewrite can't use a lemma that needs facts: its left side says nothing of them.
 *
 * @module
 */
import { fitted, printedLemma, replaceTerm, sameTerm, showTerm, substitute, type Goal, type Lemma, type Term } from "../bend-read.ts";
import { TRANSLATION_ALIASES } from "../bend-libraries.ts";
import type { Param } from "../bend-term.ts";
import { oncePerText } from "../remember.ts";
import { isEquation } from "./candidate.ts";
import type { Known, Uses } from "./facts.ts";
import { fitTogether, NO_USES, together, usesOf } from "./in-hand.ts";
import { NAT_LAWS, readSignature, termsIn, type PrintedType } from "./terms.ts";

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

/** The term that proves a comparison the lemmas are about, the lemmas and laws it is by, by name, and what it takes. */
type Proof = Uses & { readonly proof: string; readonly facts: readonly string[] };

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
  const { hypotheses, smaller, facts } = known;
  const printed = unwrapped(known.lhs, holds, known.name);
  if (!spelling) return { says, proof: printed, facts, hypotheses, smaller };
  const [from, to, value] = [spelling.lhs, spelling.rhs, bool(comparison.holds)].map(showTerm);
  const proof = `Equal.trans(Bool, ${to}, ${from}, ${value}, Equal.sym(Bool, ${from}, ${to}, ${spelling.name}), ${printed})`;
  return { says, proof: unwrapped(spelling.rhs, comparison.holds, proof), facts: [...facts, spelling.law], hypotheses, smaller };
}

/** A lemma as an order step uses it, from its statement as Bend prints it: that `claim` is `holds` for every value of `names`, given that each of `needs` is true. */
type Rule = { readonly params: readonly Param[]; readonly names: ReadonlySet<string>; readonly claim: Term; readonly holds: boolean; readonly needs: readonly Lemma[] };

/** The rule a statement is; undefined for one that doesn't say whether something holds, or needs another kind of fact. */
const ruleOf = oncePerText((statement): Rule | undefined => {
  const { params, ret } = readSignature(statement) ?? { params: [], ret: "" };
  const claim = printedLemma("claim", ret);
  if (!claim) return undefined;
  const holds = boolOf(claim.rhs);
  const needs = params.filter(isEquation).flatMap((p) => printedLemma(p.name, p.type) ?? []);
  if (holds === undefined || needs.some(({ rhs }) => boolOf(rhs) !== true)) return undefined;
  return { params, names: new Set(params.filter((p) => !isEquation(p)).map((p) => p.name)), claim: claim.lhs, holds, needs };
});

/** Facts that are what some needs of a rule say, one for each in order, and the values its names have there. */
type Taken = { readonly facts: readonly Given[]; readonly values: ReadonlyMap<string, Term> };

/** Every way to go on from `taken` with a fact of `given`, each used once, for each of `needs`. */
function* takes(needs: readonly Lemma[], given: readonly Given[], names: Rule["names"], taken: Taken): Generator<Taken> {
  const [need, ...others] = needs;
  if (!need) {
    yield taken;
    return;
  }
  for (const [i, fact] of given.entries()) {
    const facts = [...taken.facts, fact];
    const values = fitTogether(facts) ? fitted(need.lhs, fact.says, names, taken.values) : undefined;
    if (values) yield* takes(others, given.toSpliced(i, 1), names, { facts, values });
  }
}

/** The calls of `lemma` that prove `says` is what `rule`, the lemma's, says it is, from as many of `given` as it needs facts. */
function* callsOf(lemma: string, { params, names, claim, needs }: Rule, says: Term, given: readonly Given[]): Generator<Proof> {
  const values = fitted(claim, says, names, new Map());
  if (!values) return;
  for (const taken of takes(needs, given, names, { facts: [], values })) {
    if (taken.values.size < names.size) continue;
    const args = new Map([...[...taken.values].map(([name, x]) => [name, showTerm(x)] as const), ...needs.map(({ name }, i) => [name, taken.facts[i]!.proof] as const)]);
    yield { proof: `${lemma}(${params.map((p) => args.get(p.name) ?? p.name).join(", ")})`, facts: [lemma, ...taken.facts.flatMap((f) => f.facts)], ...usesOf(taken.facts) };
  }
}

/** Whether `lemma` says that something holds, or doesn't, as every lemma an order step uses does. */
export const saysWhether = ({ rhs }: Lemma): boolean => boolOf(rhs) !== undefined;

/** The lemma that takes a bound to a larger one, by the comparison it is about. */
const LARGER_BOUND: ReadonlyMap<string, string> = new Map([["Cmp.is_le", `${NAT_LAWS}.lemma.le_trans`], ["Cmp.is_lt", `${NAT_LAWS}.lemma.lt_of_lt_of_le`]]);

/** A comparison that gives another, `a <= n+c` for `a <= n+b` where `c <= b` is a fact: what each says, the proof of the other from one of it, the rewrite that says a goal as the lemmas do, where it isn't, and what the fact takes. */
export type Tighter = Uses & { readonly says: Term; readonly gives: Term; readonly proofFrom: (proof: string) => string; readonly spelling: Known | undefined };

/** The two numbers a comparison the lemmas are about is of. */
const numbersIn = (says: Term): readonly [Term, Term] | undefined => comparedIn({ lhs: says, rhs: TRUE, type: "Bool" });

/** The two numbers a goal's comparison is of; undefined for any other goal. */
export function comparedIn(goal: Goal): readonly [Term, Term] | undefined {
  const comparison = comparisonIn(goal);
  return comparison && [comparison.a, comparison.b];
}

/** The comparisons that give the one `goal` is, by a fact in hand about its larger number: that number less what the fact has it over. */
export function* tighterThan(goal: Goal, inHand: readonly Known[]): Generator<Tighter> {
  const comparison = comparisonIn(goal);
  const plain = comparison && plainOf(comparison);
  const compared = plain && numbersIn(plain.says);
  const def = plain?.says.t === "call" ? plain.says.fn : "";
  const lemma = LARGER_BOUND.get(def);
  if (!plain || !compared || lemma === undefined) return;
  const [a, b] = compared;
  const larger = b.t === "succ" ? b.rest : b;
  for (const fact of inHand.flatMap((known) => givenBy(known) ?? [])) {
    const [least, most] = numbersIn(fact.says) ?? [];
    if (!least || !most || fact.says.t !== "call" || fact.says.fn !== "Cmp.is_le" || !sameTerm(most, larger)) continue;
    const nearer = replaceTerm(b, most, least);
    yield {
      says: compare(def, a, nearer), gives: plain.says, proofFrom: (proof) => `${lemma}(${[a, nearer, b].map(showTerm).join(", ")}, ${proof}, ${fact.proof})`,
      spelling: plain.spelling && { ...plain.spelling, facts: [plain.spelling.law], ...NO_USES }, hypotheses: fact.hypotheses, smaller: fact.smaller,
    };
  }
}

/** What an order step may use: the facts in hand, those of them the goal isn't rewritten with already, and the lemmas that say something holds, or doesn't, by name. */
export type Order = { readonly inHand: readonly Known[]; readonly unreached: readonly Known[]; readonly lemmas: readonly string[] };

/** Whether `x` holds by the first of `lemmas` that says one of `wanted` of it as it is, from no fact, and the proof of that; undefined where none does. */
async function saidOf(x: Term, wanted: readonly boolean[], lemmas: readonly string[], printedType: PrintedType): Promise<(Proof & { readonly holds: boolean }) | undefined> {
  for (const lemma of lemmas) {
    const rule = ruleOf((await printedType(lemma)) ?? "");
    if (rule && wanted.includes(rule.holds)) for (const proof of callsOf(lemma, rule, x, [])) return { ...proof, holds: rule.holds };
  }
  return undefined;
}

/** The calls of each of `lemmas` that prove `says` is true, from `given`. */
async function* provenBy(lemmas: readonly string[], says: Term, given: readonly Given[], printedType: PrintedType): AsyncGenerator<Proof> {
  for (const lemma of lemmas) {
    const rule = ruleOf((await printedType(lemma)) ?? "");
    if (rule?.holds) yield* callsOf(lemma, rule, says, given);
  }
}

/**
 * What lemmas say of the numbers between a fact of `given` and `says`, from no fact: for `a <= c`, that `a <= b` where `b <= c` is a fact, or that `b <= c` where `a <= b` is.
 * `at <= max(at, x)` takes `at <= next` from what a loop says of `next`, its value at `max(at, x)`.
 */
async function betweenOf(says: Term, given: readonly Given[], lemmas: readonly string[], printedType: PrintedType): Promise<readonly Given[]> {
  const numbers = numbersIn(says);
  if (!numbers) return [];
  const [a, c] = numbers;
  const steps = given.flatMap((fact): Term[] => {
    const [from, to] = numbersIn(fact.says) ?? [];
    if (!from || !to) return [];
    if (sameTerm(to, c) === sameTerm(from, a)) return [];
    return [sameTerm(to, c) ? compare("Cmp.is_le", a, from) : compare("Cmp.is_le", to, c)];
  });
  const between: Given[] = [];
  for (const step of steps) {
    const said = await saidOf(step, [true], lemmas, printedType);
    if (said) between.push({ ...said, says: step });
  }
  return between;
}

/** What each law among `lemmas` says is at most the larger number of `says`, or less: `best <= longest(rest, best)` where that is `longest(rest, units(word))` says so of `units(word)`. */
async function boundsOf(says: Term, lemmas: readonly string[], printedType: PrintedType): Promise<readonly Given[]> {
  const [, larger] = numbersIn(says) ?? [];
  const bounds: Given[] = [];
  if (!larger) return bounds;
  for (const lemma of lemmas.filter((name) => name.startsWith(`${TRANSLATION_ALIASES.laws}.`))) {
    const rule = ruleOf((await printedType(lemma)) ?? "");
    const comparison = rule?.needs.length === 0 ? readComparison(rule.claim, rule.holds) : undefined;
    const plain = comparison && plainOf(comparison);
    const [, most] = plain && !plain.spelling ? numbersIn(plain.says) ?? [] : [];
    const values = rule && most && fitted(most, larger, rule.names, new Map());
    if (!rule || !plain || !values || values.size < rule.names.size) continue;
    bounds.push({ says: substitute(plain.says, values), proof: `${lemma}(${rule.params.map((p) => showTerm(values.get(p.name) ?? { t: "var", name: p.name })).join(", ")})`, facts: [lemma], ...NO_USES });
  }
  return bounds;
}

/** The ways to prove `says`, first the one to prefer, up to one Bend can't refuse: what the law says of a smaller value may need a condition that isn't known to hold there. */
async function proofsOf(says: Term, { inHand, unreached, lemmas }: Order, printedType: PrintedType): Promise<readonly Proof[]> {
  const givenIn = (known: readonly Known[]): readonly Given[] => known.flatMap((fact) => givenBy(fact) ?? []);
  const given = [...givenIn(inHand), ...(await boundsOf(says, lemmas, printedType))];
  const ways = async function* (): AsyncGenerator<Proof> {
    yield* givenIn(unreached).filter((fact) => sameTerm(fact.says, says));
    yield* provenBy(lemmas, says, given, printedType);
    const between = await betweenOf(says, given, lemmas, printedType);
    if (between.length > 0) yield* provenBy(lemmas, says, [...given, ...between], printedType);
  };
  const proofs: Proof[] = [];
  for await (const proof of ways()) {
    proofs.push(proof);
    if (proof.smaller.length === 0) break;
  }
  return proofs;
}

/** The comparisons of two Nats in `goal`, each once, the outermost first. */
const comparisonsIn = ({ lhs, rhs }: Goal): readonly Term[] =>
  [...new Map([lhs, rhs].flatMap((side) => termsIn(side)).filter((x) => x.t === "call" && x.fn !== "Bool.not" && readComparison(x, true)).map((x) => [showTerm(x), x])).values()];

/** What `x`, a comparison in `goal`, computes to by a lemma that says so of it as it is, from no fact; undefined where none does. */
async function computedBy(x: Term, lemmas: readonly string[], printedType: PrintedType): Promise<Known | undefined> {
  const said = await saidOf(x, [true, false], lemmas, printedType);
  return said && { name: said.proof, params: [], lhs: x, rhs: bool(said.holds), type: "Bool", facts: said.facts, hypotheses: said.hypotheses, smaller: said.smaller };
}

/** What `x`, a comparison in `goal`, may be, as the lemmas say it: that it holds, then that it doesn't, but only what the goal says of one that is all of a side. */
function claimsOf(x: Term, goal: Goal): readonly Plain[] {
  const whole = comparisonIn(goal);
  const isWhole = whole !== undefined && sameTerm(compare(whole.def, whole.a, whole.b), x);
  return [true, false].flatMap((holds): Plain[] => {
    const comparison = isWhole && whole.holds !== holds ? undefined : readComparison(x, holds);
    const plain = comparison && plainOf(comparison);
    return plain ? [plain] : [];
  });
}

/**
 * The ways to compute the comparisons of two Nats in `goal`, whether one is all of a side or a part of it: each is put as a lemma says of it as it is, else, where a fact in hand or a lemma settles it in another spelling, is said as
 * the lemmas say it and put as true, all in one way. `a > b` is false where `a <= b` is a fact, and `min(a, b) <= a` is true whatever they are. What several of them say is proven once, as Bend lets a proof use a hypothesis once.
 */
export async function* settlingsOf(goal: Goal, order: Order, printedType: PrintedType): AsyncGenerator<readonly Known[]> {
  const comparisons: { readonly x: Term; readonly said: Known | undefined }[] = [];
  for (const x of comparisonsIn(goal)) comparisons.push({ x, said: await computedBy(x, order.lemmas, printedType) });
  const said = comparisons.flatMap((at) => at.said ?? []);
  const claims = comparisons.flatMap((at) => (at.said ? [] : claimsOf(at.x, goal)));
  const settled: { readonly says: Term; readonly spellings: readonly NonNullable<Plain["spelling"]>[]; readonly proofs: readonly Proof[] }[] = [];
  for (const [text, says] of new Map(claims.map((claim) => [showTerm(claim.says), claim.says]))) {
    const proofs = await proofsOf(says, order, printedType);
    if (proofs.length > 0) settled.push({ says, spellings: claims.flatMap((claim) => (showTerm(claim.says) === text ? claim.spelling ?? [] : [])), proofs });
  }
  const most = Math.max(said.length > 0 ? 1 : 0, ...settled.map(({ proofs }) => proofs.length));
  for (let nth = 0; nth < most; nth++) {
    const ways = settled.flatMap(({ proofs, ...claim }) => {
      const proof = proofs[nth] ?? proofs[0];
      return proof ? [{ ...claim, ...proof }] : [];
    });
    yield [...said, ...together(ways).flatMap(({ says, spellings, proof, ...by }): Known[] => [
      ...spellings.map(({ law, ...known }) => ({ ...known, facts: [law], ...NO_USES })),
      { name: proof, params: [], lhs: says, rhs: TRUE, type: "Bool", ...by },
    ])];
  }
}
