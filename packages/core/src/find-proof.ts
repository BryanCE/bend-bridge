/**
 * The proof search: candidate proofs of a law, in a fixed order, until Bend accepts one. Nothing
 * here is trusted: every candidate is a Bend def, and Bend's checker decides.
 *
 * Pure: the caller runs Bend (`accepts`) and writes the files.
 *
 * @module
 */
import { neverEqual, readBendOutcome, type BendOutcome, type Refusal } from "./bend-failure.ts";
import { childrenOf, printedLemma, readTerm, replaceTerm, rewriteWith, showTerm, substitute, type Lemma, type Side, type Term } from "./bend-read.ts";
import { hypothesesOf, printExpr, printTail, type BendLaw, type Expr, type Param, type Tail } from "./bend-term.ts";
import { bendTypeOf } from "./emit-bend.ts";
import { TRANSLATION_ALIASES } from "./emit-translation.ts";
import type { Decl, K } from "./ir.ts";
import { casesOf, ctorOf, freshName } from "./lower-host.ts";

/**
 * How a proof goes. `method` is induction when an arm calls the law on a smaller value, cases when it splits and no arm does, else
 * computation. `on` has the law's parameters it splits, in the order the law declares them. `uses` has the lemmas and laws it
 * rewrites with, as the proof names them (`N.<lemma>`, `L.<law>`), in the order it first does.
 */
export type How = { readonly method: "computation" | "cases" | "induction"; readonly on: readonly string[]; readonly uses: readonly string[] };

/**
 * A proof bend-bridge found: the law, how the proof goes, and its body as Bend lines indented under the def. The
 * body is the one for the found proofs file, so it calls every law, its own included, as `L.<law>`.
 * `helps` is there when the search stated the law itself, and is the law it was stated for: such a
 * helper isn't one of the developer's laws, and the statements file needs it too.
 */
export type FoundProof = { readonly law: BendLaw; readonly body: readonly string[]; readonly how: How; readonly helps?: BendLaw };

/**
 * A case that makes a law false: what each parameter the search split is there, in the order the law declares them, and the two
 * sides, which are unequal for every value of the variables left. All as Bend prints them. `when` is empty for a law whose sides
 * are unequal with no split.
 */
export type Disproof = { readonly when: readonly { readonly param: string; readonly value: string }[]; readonly left: string; readonly right: string };

/**
 * What a search returns: the proofs found, each after the laws it uses, the laws that are false, each with a case that shows it,
 * and the laws still open, each with Bend's output for its last attempt.
 */
export type Search = {
  readonly found: readonly FoundProof[];
  readonly refuted: readonly ({ readonly law: BendLaw } & Disproof)[];
  readonly open: readonly { readonly law: BendLaw; readonly output: string }[];
};

/** The name a found proof goes by, in the found proofs file and in a file that checks a candidate using it. */
const provenName = (law: BendLaw): string => `${TRANSLATION_ALIASES.laws}.${law.name}`;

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

/** The parameters a proof matches on, in order; none for a proof with no match. */
type Shape = readonly Split[];

/** A `%` line that rewrites a goal, and the lemma or law it rewrites with; `uses` is undefined for one of the law's own hypotheses. */
type Step = { readonly line: string; readonly uses: string | undefined };

/** How one arm is proven: by the law on the smaller value, or by computation, after rewriting its goal with each of `steps`. */
type Ending = { readonly by: "smaller" } | { readonly by: "computation"; readonly steps: readonly Step[] };

/** A proof body as Bend lines, and the arm each line belongs to (undefined for a line above the arms it opens). */
type Body = { readonly lines: readonly string[]; readonly arms: readonly (number | undefined)[] };

/** A proof: how it goes, and its body, given the name the law goes by in the file it is written to. */
type Proof = { readonly how: How; readonly bodyAs: (self: string) => Body };

/** The proofs to try, in order. Each `yield` hands one over, and resumes with Bend's output when Bend refuses it. A refusal that shows the law is false ends them, with the case. */
type Attempts = Generator<Proof, Disproof | undefined, string>;

/** The steps that rewrite the goal of an arm whose `{==}` Bend refused, first the one to prefer; none when there is nothing to try. */
type Rewrites = (refused: Refusal) => Iterable<Step>;

/** The most rewrites in one arm. */
const MAX_REWRITES = 3;

/** Proof by computation: both sides reduce to the same value. */
const COMPUTE = { t: "lit", text: "{==}" } satisfies Expr;

/** How Bend prints a hypothesis whose condition is false: no value makes it hold, so the arm can't happen. */
const CLASH = "{False{} == True{} : Bool}";

/** How Bend prints a hypothesis whose condition is true. */
const HOLDS = "{True{} == True{} : Bool}";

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
const armsOf = (splits: Shape): number =>
  splits.reduce((n, s) => n * s.patterns.reduce((sum, p) => sum + armsOf(p.fields.flatMap((f) => (f.use === "opened" ? [{ on: f.name, patterns: f.patterns }] : []))), 0), 1);

/**
 * Where an arm is: what each split parameter is there (the smaller value, under induction), whether the law may be called, and the
 * constructor each matched variable is there, over the names the arm binds.
 */
type Arm = { readonly values: ReadonlyMap<string, Expr>; readonly smaller: boolean; readonly matched: ReadonlyMap<string, Term> };

/** The value of constructor `ctor` with its fields bound to `binds`, in the form Bend prints it. */
function printedForm(ctor: string, binds: readonly string[]): Term {
  const args = binds.map((name): Term => ({ t: "var", name }));
  const [first, second] = args;
  if (ctor === "Zero") return { t: "lit", text: "0n" };
  if (ctor === "Succ" && first) return { t: "succ", n: 1, rest: first };
  return ctor === "Con" && first && second ? { t: "cons", head: first, tail: second } : { t: "ctor", ctor, args };
}

/** A match on each split in turn, nested, with `leaf` in every arm. `visible` holds the names an arm's binders can't take, `reused` those an arm uses more than once. */
function matchOn(splits: Shape, visible: ReadonlySet<string>, reused: ReadonlySet<string>, leaf: (arm: Arm) => Expr, at: Arm = { values: new Map(), smaller: false, matched: new Map() }): Tail {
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
    const arm: Arm = { values: new Map([...at.values, [split.on, value]]), smaller: at.smaller || smaller !== undefined, matched: new Map([...at.matched, [split.on, printedForm(p.ctor, binds)]]) };
    return { ctor: p.ctor, binds: binds.map((name) => (reused.has(name) ? `+${name}` : name)), body: matchOn([...opened, ...rest], names, reused, leaf, arm) };
  });
  return { t: "match", on: split.on, arms };
}

/** The names bound outside a proof's own matches. */
const namesOf = (law: BendLaw): ReadonlySet<string> => new Set([law.name, ...law.params.map((p) => p.name), ...hypothesesOf(law.given)]);

/** The arms of `shape`, in order. */
function armsIn(law: BendLaw, shape: Shape): readonly Arm[] {
  const arms: Arm[] = [];
  matchOn(shape, namesOf(law), new Set(), (arm) => {
    arms.push(arm);
    return COMPUTE;
  });
  return arms;
}

/**
 * The case that makes `law` false, when Bend's refusal in `arm` shows one: the sides can never be equal there, and each of the
 * law's conditions is true. The steps before a refused `{==}` rewrite with proven equalities, so its sides are as good as the law's.
 */
function disproofOf(law: BendLaw, { matched }: Arm, outcome: BendOutcome): Disproof | undefined {
  if (outcome.kind !== "mismatch" || !neverEqual(outcome.expected, outcome.observed)) return undefined;
  const holds = (name: string): boolean => outcome.context.some((c) => c.name === name && c.type === HOLDS);
  if (!hypothesesOf(law.given).every(holds)) return undefined;
  const when = law.params.flatMap(({ name }) => {
    const value = matched.get(name);
    return value ? [{ param: name, value: showTerm(substitute(value, matched)) }] : [];
  });
  return { when, left: outcome.expected, right: outcome.observed };
}

/** The rewrites of an arm. */
const stepsOf = (ending: Ending | undefined): readonly Step[] => (ending?.by === "computation" ? ending.steps : []);

/** How the proof with this shape and these endings goes. */
const howOf = (shape: Shape, endings: readonly Ending[]): How => ({
  method: endings.some((e) => e.by === "smaller") ? "induction" : shape.length ? "cases" : "computation",
  on: shape.map((split) => split.on),
  uses: [...new Set(endings.flatMap(stepsOf).flatMap((step) => step.uses ?? []))],
});

/** The body of the proof with this shape, each arm ending as `endings` says, where the law goes by `self`. */
function bodyWith(law: BendLaw, shape: Shape, endings: readonly Ending[], self: string): Body {
  // A rewrite names a variable several times, and Bend wants such a binder marked.
  const reused = new Set(endings.flatMap(stepsOf).flatMap((step) => step.line.match(/[A-Za-z_]\w*/g) ?? []));
  const hypotheses = hypothesesOf(law.given).map((name): Expr => ({ t: "var", name }));
  let leaf = 0;
  const tail = matchOn(shape, namesOf(law), reused, (arm) =>
    endings[leaf++]?.by === "smaller" ? { t: "call", fn: self, args: [...law.params.map((p): Expr => arm.values.get(p.name) ?? { t: "var", name: p.name }), ...hypotheses] } : COMPUTE);
  const lines: string[] = [];
  const arms: (number | undefined)[] = [];
  let arm = 0;
  for (const line of printTail(tail, "  ")) {
    const own = line.endsWith(":") ? undefined : arm++;
    const steps = own === undefined ? [] : stepsOf(endings[own]).map((step) => step.line);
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

/** The proof with this shape, each arm ending as `endings` says now. */
function proofWith(law: BendLaw, shape: Shape, endings: readonly Ending[]): Proof {
  const settled = [...endings];
  return { how: howOf(shape, settled), bodyAs: (self) => bodyWith(law, shape, settled, self) };
}

/**
 * The step that closes an arm of `law` where one of its conditions is false. It rewrites `False{}` to `True{}` with that
 * hypothesis, through a goal that is the law's own for `True{}` and `rhs == rhs` for `False{}`: `{==}` then proves it.
 */
function refutationOf(law: BendLaw): Rewrites {
  const hypotheses = new Set(hypothesesOf(law.given));
  const rhs = printExpr(law.rhs);
  const goal = `{Bool.pick(${law.type}, _, ${printExpr(law.lhs)}, ${rhs}) == ${rhs} : ${law.type}}`;
  return ({ context }) => {
    const clash = context.find((c) => hypotheses.has(c.name) && c.type === CLASH);
    return clash ? [{ line: `%${clash.name} : ${goal}`, uses: undefined }] : [];
  };
}

/** The two sides of a refused goal, as one text. */
const goalOf = ({ expected, observed }: Refusal): string => `${expected} == ${observed}`;

/**
 * The endings to try for an arm, in order: the law on the smaller value where there is one, computation, then computation after
 * rewrites. Each `yield` hands one over, and resumes with why Bend refused it.
 *
 * Every step that rewrites a goal is tried on it before any goal gets a second one. When none closes the arm, the search goes deeper
 * from the goal the first of them left, and only from that: a branch per step would use up the law's attempts in one arm. A goal
 * refused before isn't gone back to.
 */
function* endingsOf(arm: Arm, rewrites: Rewrites): Generator<Ending, undefined, BendOutcome> {
  if (arm.smaller && (yield { by: "smaller" }).kind !== "wrong-proof") return undefined;
  const refused = new Set<string>();
  let steps: readonly Step[] = [];
  let goal: BendOutcome = yield { by: "computation", steps };
  while (goal.kind === "mismatch" && steps.length < MAX_REWRITES) {
    refused.add(goalOf(goal));
    let deeper: { readonly steps: readonly Step[]; readonly goal: BendOutcome } | undefined;
    for (const step of rewrites(goal)) {
      const longer = [...steps, step];
      const left: BendOutcome = yield { by: "computation", steps: longer };
      if (left.kind === "mismatch" && !refused.has(goalOf(left))) deeper ??= { steps: longer, goal: left };
    }
    if (!deeper) return undefined;
    ({ steps, goal } = deeper);
  }
  return undefined;
}

/** The shapes of a proof of `law`, simplest first. */
function shapesOf(law: BendLaw, ways: Ways): readonly Shape[] {
  const splitsBy = (way: PatternsOf): Shape =>
    law.params.flatMap((p) => {
      const patterns = way(p.type);
      return patterns ? [{ on: p.name, patterns }] : [];
    });
  const cases = splitsBy(ways.cases);
  const inductions = ways.inductions.flatMap(splitsBy);
  // Bend matches parameters only in the order they are declared.
  const inOrder = (splits: Shape): Shape => law.params.flatMap((p) => splits.filter((s) => s.on === p.name));
  return [
    [],
    ...cases.map((s) => [s]),
    ...cases.flatMap((a, i) => cases.slice(i + 1).map((b) => [a, b])),
    ...inductions.map((s) => [s]),
    ...inductions.flatMap((s) => cases.filter((c) => c.on !== s.on).map((c) => inOrder([c, s]))),
  ].filter((shape) => armsOf(shape) <= MAX_ARMS);
}

/** Why Bend refused a candidate: its output, what that says, the arm it points at, and where the candidate's shape is among the law's, simplest first. */
type Answer = { readonly output: string; readonly outcome: BendOutcome; readonly arm: number | undefined; readonly shape: number };

/**
 * The proofs of `law` to try in one turn, in order: for each of `passes`, every shape by computation and induction, where that
 * pass rewrites the arms Bend refuses. A candidate in `answers` was refused in an earlier turn, and isn't handed over again: a law found
 * since then doesn't change what Bend says of a proof that doesn't name it. The first refusal that shows `law` is false ends them.
 */
function* attempts(law: BendLaw, shapes: readonly Shape[], passes: readonly Rewrites[], answers: Map<string, Answer>): Attempts {
  // `{==}` alone is one line, so where Bend refuses it is where every body of this turn starts.
  const bare = proofWith(law, [], [{ by: "computation", steps: [] }]);
  const refusal = yield bare;
  const computed = readBendOutcome(refusal);
  const start = computed.kind === "mismatch" ? computed.line : 0;
  /** Keep Bend's `output` for `proof`, which has the law's shape number `shape`. */
  const answered = (proof: Proof, output: string, shape: number): Answer => {
    const { lines, arms } = proof.bodyAs(law.name);
    const outcome = readBendOutcome(output);
    const answer: Answer = { output, outcome, arm: "line" in outcome ? arms[outcome.line - start] : undefined, shape };
    answers.set(lines.join("\n"), answer);
    return answer;
  };
  answered(bare, refusal, 0);
  /** Proofs of one shape: each arm Bend refuses changes its ending, until none is refused, one has nothing left, or one shows the law is false. */
  const settle = function* (shape: Shape, nth: number, rewrites: Rewrites): Attempts {
    const arms = armsIn(law, shape).map((arm) => ({ arm, left: endingsOf(arm, rewrites) }));
    const endings = arms.flatMap(({ left }) => left.next().value ?? []);
    for (;;) {
      const proof = proofWith(law, shape, endings);
      const { outcome, arm: at } = answers.get(proof.bodyAs(law.name).lines.join("\n")) ?? answered(proof, yield proof, nth);
      const refused = at === undefined ? undefined : arms[at];
      if (at === undefined || !refused) return undefined;
      const disproof = disproofOf(law, refused.arm, outcome);
      if (disproof) return disproof;
      const next = refused.left.next(outcome);
      if (next.done) return undefined;
      endings[at] = next.value;
    }
  };
  for (const rewrites of passes) {
    for (const [nth, shape] of shapes.entries()) {
      const disproof = yield* settle(shape, nth, rewrites);
      if (disproof) return disproof;
    }
  }
  return undefined;
}

/** What a search is given. */
export type SearchInput = {
  readonly laws: readonly BendLaw[];
  readonly decls: ReadonlyMap<string, Decl>;
  /** Facts the search may rewrite with, as `lemmasOf` reads them, each named the way an attempt file refers to it. */
  readonly lemmas: readonly Lemma[];
  /**
   * Checks one candidate body for a law: undefined when Bend accepts it, else Bend's output. The body may use the laws in `proven`
   * as `L.<law>`, so the file it checks holds each with its proof, in order, above the law. It must put every body of a law at the
   * same line of that file for the same `proven`. The search also uses it to have Bend print a lemma.
   */
  readonly accepts: (law: BendLaw, body: readonly string[], proven: readonly FoundProof[]) => string | undefined;
  /** The most candidates tried for one law in one turn. */
  readonly limit: number;
};

/** Facts to rewrite a goal with, first the one to prefer, and the sides of the goal to rewrite, in order. */
type Rewriting = { readonly facts: readonly Lemma[]; readonly sides: readonly Side[] };

/** The type of a def or a law as Bend prints it, asked for in a file about `law`; undefined when Bend prints none. */
type TypeOf = (name: string, law: BendLaw) => string | undefined;

/** Has Bend print types: a name alone as a proof is refused with its type. Each is printed once. `found` holds the proofs found so far. */
function printerOf({ accepts }: SearchInput, found: readonly FoundProof[]): TypeOf {
  const printed = new Map<string, string | undefined>();
  return (name, law) => {
    if (!printed.has(name)) {
      const outcome = readBendOutcome(accepts(law, [`  ${name}`], found) ?? "");
      printed.set(name, outcome.kind === "wrong-proof" ? outcome.observed : undefined);
    }
    return printed.get(name);
  };
}

/**
 * The steps that rewrite a refused goal of `law`, one for each fact that applies and each side it applies to. Bend prints a goal with
 * its defs unfolded, so a fact is matched in the form Bend prints it, asked for when a goal first gets to it.
 */
function rewriterOf(typeOf: TypeOf): (law: BendLaw, by: Rewriting) => Rewrites {
  const inPrintedForm = (fact: Lemma, law: BendLaw): Lemma | undefined => {
    const statement = typeOf(fact.name, law);
    return statement === undefined ? undefined : printedLemma(fact.name, statement);
  };
  return (law, { facts, sides }) => function* ({ expected, observed }) {
    const lhs = readTerm(expected);
    const rhs = readTerm(observed);
    if (!lhs || !rhs) return;
    for (const fact of facts) {
      const known = inPrintedForm(fact, law);
      if (!known) continue;
      for (const side of sides) {
        const step = rewriteWith(known, { lhs, rhs, type: law.type }, side);
        if (step) yield { line: step.line, uses: fact.name };
      }
    }
  };
}

/** `law` as a fact later laws may rewrite with; none for a law with conditions, which holds only where they do. */
function factOf(law: BendLaw): readonly Lemma[] {
  const lhs = readTerm(printExpr(law.lhs));
  const rhs = readTerm(printExpr(law.rhs));
  return lhs && rhs && law.given.length === 0 ? [{ name: provenName(law), params: law.params.map((p) => p.name), lhs, rhs, type: law.type }] : [];
}

// --- helper laws ---------------------------------------------------------------

/** The most helper laws tried for one law. */
const MAX_HELPERS = 3;

/** The def a function calls to start a loop, as `lowerFunctions` names it. It takes the list first, then what the loop carries. */
const LOOP = new RegExp(`^${TRANSLATION_ALIASES.module}\\.\\w+(?:\\.\\w+)*\\.for_\\w+$`);

/** A def's parameters and result type. */
type Signature = { readonly params: readonly Param[]; readonly ret: string };

/** One parameter of a printed type: `@events:List<&2, T.Event>`. */
const PRINTED_PARAM = /^@[+-]?(\w+):(.*)$/s;

/** A def's signature from its type as Bend prints it, `@a:A -> @f:(@_:B -> C) -> D`; undefined for any other text. */
function readSignature(type: string): Signature | undefined {
  const parts = [""];
  let depth = 0;
  for (const piece of type.split(/( -> |[()])/)) {
    depth += piece === "(" ? 1 : piece === ")" ? -1 : 0;
    if (piece === " -> " && depth === 0) parts.push("");
    else parts.push(parts.pop() + piece);
  }
  const ret = parts.pop() ?? "";
  const params = parts.flatMap((part): Param[] => {
    const [, name, of] = PRINTED_PARAM.exec(part) ?? [];
    return name !== undefined && of !== undefined ? [{ name, type: of }] : [];
  });
  return params.length === parts.length ? { params, ret } : undefined;
}

/** `x` and every term in it, outermost first and left to right. */
function* termsIn(x: Term): Generator<Term> {
  yield x;
  for (const term of childrenOf(x)) yield* termsIn(term);
}

type Call = Extract<Term, { t: "call" }>;

/** A loop's def, and the value each of its parameters has where a goal is stuck on it, by parameter name. */
type StuckLoop = { readonly fn: string; readonly signature: Signature; readonly values: ReadonlyMap<string, Term> };

/**
 * The loops a refused goal is stuck on. A loop whose body has defs of its own is passed to them as `f.for_x(rest)`, short of what
 * it carries: those values are the arguments beside it, under the same parameter names.
 */
function* stuckLoops({ expected, observed }: Refusal, signatureOf: (fn: string) => Signature | undefined): Generator<StuckLoop> {
  const named = ({ fn, args }: Call): (readonly [string, Term])[] =>
    signatureOf(fn)?.params.flatMap((p, i) => {
      const arg = args[i];
      return arg ? [[p.name, arg] as const] : [];
    }) ?? [];
  const terms = [expected, observed].flatMap((side) => [...termsIn(readTerm(side) ?? { t: "lit", text: side })]);
  for (const at of terms) {
    if (at.t !== "call") continue;
    for (const loop of [at, ...at.args]) {
      const signature = loop.t === "call" && LOOP.test(loop.fn) ? signatureOf(loop.fn) : undefined;
      if (loop.t !== "call" || !signature) continue;
      const beside = loop !== at && loop.args.length < signature.params.length ? named(at) : [];
      yield { fn: loop.fn, signature, values: new Map([...beside, ...named(loop)]) };
    }
  }
}

/** A helper law without its name: what it says, and the parameter every proof of it splits. */
type Helper = { readonly law: Omit<BendLaw, "name">; readonly splits: string };

/** The names of the variables in `x`. */
const variablesOf = (x: Term): Set<string> => new Set([...termsIn(x)].flatMap((at) => (at.t === "var" ? [at.name] : [])));

/** `names` as parameters, with the types they have where a goal was refused; undefined when one has none there. */
function typedIn({ context }: Refusal, names: ReadonlySet<string>): readonly Param[] | undefined {
  const types = new Map(context.map((c) => [c.name, c.type]));
  const params = [...names].flatMap((name): Param[] => {
    const type = types.get(name);
    return type === undefined ? [] : [{ name, type }];
  });
  return params.length === names.size ? params : undefined;
}

/**
 * The helper laws about loops for a refused goal: for each loop it is stuck on that carries a constructor value or literal `c` of the
 * type the loop returns, "the loop from `c` gives `c`", for every value of the loop's other parameters and of the variables in `c`.
 */
function* loopHelpers(refused: Refusal, signatureOf: (fn: string) => Signature | undefined): Generator<Helper> {
  for (const { fn, signature, values } of stuckLoops(refused, signatureOf)) {
    for (const carried of signature.params.slice(1)) {
      const c = values.get(carried.name);
      if (!c || c.t === "var" || c.t === "call" || carried.type !== signature.ret) continue;
      const names = variablesOf(c);
      const free = typedIn(refused, names);
      if (!free) continue;
      const from: Expr = { t: "lit", text: showTerm(c) };
      const others: Param[] = [];
      const args = signature.params.map((p): Expr => {
        if (p === carried) return from;
        const name = freshName(p.name, names);
        names.add(name);
        others.push({ name, type: p.type });
        return { t: "var", name };
      });
      const [list] = others;
      if (list) yield { law: { doc: [], params: [...others, ...free], given: [], lhs: { t: "call", fn, args }, rhs: from, type: signature.ret }, splits: list.name };
    }
  }
}

/** The def an `if` or a `pick` calls, as `lowerFunctions` names it. It takes the condition first, a Bool. */
const CHOICE = new RegExp(`^${TRANSLATION_ALIASES.module}\\.\\w+(?:\\.\\w+)*\\.(?:if|pick)_\\w+$`);

/**
 * The helper laws about conditions for a refused goal of Bend type `type`: for each `if` or `pick` in it whose condition `c` Bend
 * can't compute, the goal with a Bool variable in place of `c`, for every value of that and of the goal's other variables. The goal is
 * the helper law at `c`.
 *
 * The helper law forgets what `c` says, so both sides of the split must be provable without it, also the one the law's own conditions
 * rule out. Where one needs it (`a > b ? a : b` is at least `b` only because `a > b`), the helper law is false and the law stays open.
 */
function* choiceHelpers(refused: Refusal, type: string): Generator<Helper> {
  const [expected, observed] = [readTerm(refused.expected), readTerm(refused.observed)];
  if (!expected || !observed) return;
  for (const at of [...termsIn(expected), ...termsIn(observed)]) {
    const c = at.t === "call" && CHOICE.test(at.fn) ? at.args[0] : undefined;
    // A condition that is a variable is a parameter of the law or a field of one, which the law's own proofs split.
    if (c?.t !== "call") continue;
    const splits = freshName("b", new Set([...variablesOf(expected), ...variablesOf(observed)]));
    const goal = [expected, observed].map((side) => replaceTerm(side, c, { t: "var", name: splits }));
    const names = new Set(goal.flatMap((side) => [...variablesOf(side)]));
    names.delete(splits);
    const free = typedIn(refused, names);
    // A rewrite with the helper law reads each parameter off its left side, so that is the side that has them all.
    const lhs = goal.find((side) => variablesOf(side).size === names.size + 1);
    const rhs = goal.find((side) => side !== lhs);
    if (!free || !lhs || !rhs) continue;
    yield { law: { doc: [], params: [{ name: splits, type: "Bool" }, ...free], given: [], lhs: { t: "lit", text: showTerm(lhs) }, rhs: { t: "lit", text: showTerm(rhs) }, type }, splits };
  }
}

/** `proofs` without the helper laws that no proof after them uses. */
const withoutUnused = (proofs: readonly FoundProof[]): readonly FoundProof[] =>
  proofs.reduceRight<readonly FoundProof[]>((later, p) => (p.helps && !later.some((q) => q.how.uses.includes(provenName(p.law))) ? later : [p, ...later]), []);

// --- the search ----------------------------------------------------------------

/**
 * A law not found yet: the shapes its proof may have, Bend's answers so far, in the order they came, how many found laws its last
 * turn could rewrite with (undefined before its first), and how many helper laws were tried for it. `helps` is as in {@link FoundProof}.
 */
type Unproven = { readonly law: BendLaw; readonly helps?: BendLaw; readonly shapes: readonly Shape[]; readonly answers: Map<string, Answer>; facts: number | undefined; helpers: number };

/** Bend's last answer about a law; undefined before its first. */
const lastAnswer = ({ answers }: Unproven): Answer | undefined => [...answers.values()].at(-1);

/**
 * Try to prove each law.
 *
 * Candidates, in order, at most `limit` per law and turn:
 * 1. `{==}`
 * 2. a split on one parameter, then on two, every arm `{==}`
 * 3. induction on a `Nat` parameter, then on a list, then on a list with its head split into its cases
 * 4. each of those inductions with one other parameter split too
 * 5. all of these again, where an arm whose `{==}` is refused rewrites its goal's left side with a lemma first, up to three times
 * 6. all of these again, where the rewrite is with a law found before this one, else a lemma, on either side
 *
 * Where several lemmas or laws apply to a goal, each is tried on it before a rewrite is added after the first.
 *
 * An induction arm calls the law on the smaller value, passing the law's hypotheses on, or is `{==}` when Bend refuses that.
 * An arm whose `{==}` is refused where one of the law's conditions is false is closed by refuting that hypothesis. A condition
 * that is neither true nor false in an arm doesn't help there.
 *
 * An arm whose `{==}` is refused with two sides that can never be equal, where every condition is true, shows the law is false:
 * the law is refuted, and has no more candidates or turns.
 *
 * Every law has a turn, in order. While a turn finds a law, those left open before it have another, which is step 6 alone.
 *
 * When no turn finds a law any more, one still open whose last goal is stuck on a loop gets helper laws, "the loop from `c` gives
 * `c`", each proven by induction on the loop's list. After those come helper laws for each goal Bend refused, simplest shape first, that is stuck
 * on a condition it can't compute: the goal for either value of the condition, proven by a split on it. A law gets at most three helper
 * laws, and each has a turn of its own. One that is found is a law like the others, and the open laws have their turns again; one that
 * isn't is dropped.
 */
export function findProofs(input: SearchInput): Search {
  const { laws, decls, lemmas, accepts, limit } = input;
  const ways = waysToSplit(decls);
  const found: FoundProof[] = [];
  const refuted: ({ readonly law: BendLaw } & Disproof)[] = [];
  const facts: Lemma[] = [];
  const typeOf = printerOf(input, found);
  const rewriter = rewriterOf(typeOf);
  /** Give `open` a turn: whether a proof was found, or the case that makes the law false. */
  const prove = (open: Unproven): boolean | Disproof => {
    const { law, answers } = open;
    if (open.facts === facts.length) return false;
    const refute = refutationOf(law);
    const refuteOr = (by: Rewriting): Rewrites => {
      const rewrites = rewriter(law, by);
      return (refused) => {
        const refutation = [...refute(refused)];
        return refutation.length ? refutation : rewrites(refused);
      };
    };
    const withFound = refuteOr({ facts: [...facts, ...lemmas], sides: ["lhs", "rhs"] });
    const passes = open.facts === undefined ? [refute, refuteOr({ facts: lemmas, sides: ["lhs"] }), withFound] : [withFound];
    open.facts = facts.length;
    const search = attempts(law, open.shapes, passes, answers);
    let next = search.next();
    for (let tried = 0; !next.done && tried < limit; tried++) {
      const refused = accepts(law, next.value.bodyAs(law.name).lines, found);
      if (refused === undefined) {
        found.push({ law, body: next.value.bodyAs(provenName(law)).lines, how: next.value.how, ...(open.helps && { helps: open.helps }) });
        facts.push(...factOf(law));
        return true;
      }
      next = search.next(refused);
    }
    return next.done ? (next.value ?? false) : false;
  };
  /** Give a law of the developer's a turn; whether it is still open. */
  const isOpen = (o: Unproven): boolean => {
    const proved = prove(o);
    if (typeof proved === "object") refuted.push({ law: o.law, ...proved });
    return proved === false;
  };
  /** The helper laws tried so far, for any law. */
  const stated = new Set<string>();
  /** The helper laws for the goals `open` is stuck on, first the one to try. */
  const helpersFor = function* (open: Unproven): Generator<Helper> {
    const { law, answers } = open;
    const last = lastAnswer(open)?.outcome;
    if (last?.kind === "mismatch") yield* loopHelpers(last, (fn) => readSignature(typeOf(fn, law) ?? ""));
    // A simpler shape splits fewer parameters, so its goals say more: a helper law from an induction arm would be about zero alone.
    for (const { outcome } of [...answers.values()].toSorted((a, b) => a.shape - b.shape)) if (outcome.kind === "mismatch") yield* choiceHelpers(outcome, law.type);
  };
  /** Try the helper laws for `open`; whether one was found. */
  const help = (open: Unproven): boolean => {
    const { law } = open;
    for (const helper of helpersFor(open)) {
      if (open.helpers === MAX_HELPERS) return false;
      const statement = `${printExpr(helper.law.lhs)} == ${printExpr(helper.law.rhs)}`;
      if (stated.has(statement)) continue;
      stated.add(statement);
      open.helpers++;
      const named: BendLaw = { ...helper.law, name: `${law.name}.helper${found.filter((p) => p.helps === law).length + 1}` };
      const shapes = shapesOf(named, ways).filter((shape) => shape.some((split) => split.on === helper.splits));
      if (prove({ law: named, helps: law, shapes, answers: new Map(), facts: undefined, helpers: 0 }) === true) return true;
    }
    return false;
  };
  let open = laws.map((law): Unproven => ({ law, shapes: shapesOf(law, ways), answers: new Map(), facts: undefined, helpers: 0 }));
  do {
    for (let before = -1; before < found.length; ) {
      before = found.length;
      open = open.filter(isOpen);
    }
  } while (open.some(help));
  return { found: withoutUnused(found), refuted, open: open.map((o) => ({ law: o.law, output: lastAnswer(o)?.output ?? "" })) };
}
