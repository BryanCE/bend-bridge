/**
 * The proof search: candidate proofs of a law, in a fixed order, until Bend accepts one. Nothing
 * here is trusted: every candidate is a Bend def, and Bend's checker decides.
 *
 * Pure: the caller runs Bend (`accepts`) and writes the files.
 *
 * @module
 */
import { neverEqual, readBendOutcome, type BendOutcome, type Refusal } from "./bend-failure.ts";
import { childrenOf, printedLemma, readTerm, replaceTerm, rewriteWith, showTerm, substitute, type Goal, type Lemma, type Side, type Term } from "./bend-read.ts";
import { hypothesesOf, printExpr, printLaw, printTail, type BendLaw, type Expr, type Param, type Tail } from "./bend-term.ts";
import { bendTypeOf } from "./emit-bend.ts";
import { TRANSLATION_ALIASES } from "./emit-translation.ts";
import type { Decl, K } from "./ir.ts";
import { casesOf, ctorOf, freshName } from "./lower-host.ts";

/**
 * How a proof goes. `method` is induction when an arm calls the law on a smaller value, cases when it splits and no arm does, else
 * computation. `on` has the law's parameters it splits, in the order the law declares them, each before the fields of it that are
 * split because a goal or a condition waited on them (`account`, `account.suspended`). `uses` has the lemmas and laws it rewrites with, as the proof
 * names them (`N.<lemma>`, `L.<law>`), in the order it first does.
 */
export type How = { readonly method: "computation" | "cases" | "induction"; readonly on: readonly string[]; readonly uses: readonly string[] };

/**
 * A proof bend-bridge found: the law, how the proof goes, and its body as Bend lines indented under the def. The
 * body calls every law, its own included, as `L.<law>`: every file a proof is checked in names them so.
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
 * What a search returns: the proofs found, each after the laws it uses, how many of the laws it was given have the proof from an
 * earlier search, the laws that are false, each with a case that shows it, and the laws still open, each with Bend's output for its
 * last attempt.
 */
export type Search = {
  readonly found: readonly FoundProof[];
  readonly reused: number;
  readonly refuted: readonly ({ readonly law: BendLaw } & Disproof)[];
  readonly open: readonly { readonly law: BendLaw; readonly output: string }[];
};

/** The name a law goes by in a proof, its own included. */
const provenName = (law: BendLaw): string => `${TRANSLATION_ALIASES.laws}.${law.name}`;

/** The most arms a candidate may have; a larger one is skipped. */
const MAX_ARMS = 64;

/** The most splits one arm may have below its shape's, each on a variable its goal or a condition waits on. */
const MAX_OPENINGS = 3;

/** One field a constructor binds: its Bend name, how the developer writes it after the value it is read from (`.suspended`), and what the proof does with it. */
type Slot = { readonly name: string; readonly read: string } & (
  | { readonly use: "bound" }
  /** A smaller value of the type being matched: the law is called on it. */
  | { readonly use: "smaller" }
  /** Matched in turn, right inside the arm. */
  | { readonly use: "opened"; readonly patterns: readonly Pattern[] }
);

/** One constructor a variable is split into: its Bend name, and its fields. */
type Pattern = { readonly ctor: string; readonly fields: readonly Slot[] };

/** A variable to match on, and the constructors of its type. */
type Split = { readonly on: string; readonly patterns: readonly Pattern[] };

/** The constructors to split a type into, by the type's Bend text; undefined when it can't be split this way. */
type PatternsOf = (type: string) => readonly Pattern[] | undefined;

/** The ways to split a parameter: into its cases, or for induction, most direct first. `choices` splits only a type a def picks its result by: a Bool, a union or a set of string literals. */
type Ways = { readonly cases: PatternsOf; readonly choices: PatternsOf; readonly inductions: readonly PatternsOf[] };

/** The parameters a proof matches on, in order; none for a proof with no match. */
type Shape = readonly Split[];

/** Where a variable comes from: the law's parameter it is or is read from, and how the developer writes it (`account.suspended`). */
type Origin = { readonly param: string; readonly written: string };

/** A split of a variable a refused goal waits on, below a shape's own. `under` has what each variable matched in that goal's arm is: the split is made only in arms that agree with it. */
type Opening = Split & Origin & { readonly under: ReadonlyMap<string, Term> };

/** Every match a proof makes. */
type Matches = { readonly shape: Shape; readonly openings: readonly Opening[] };

/** A `%` line that rewrites a goal, and what it rewrites with: a lemma or a law, by the name a proof has for it, or one of the law's own hypotheses. */
type Step = { readonly line: string } & ({ readonly fact: string } | { readonly hypothesis: string });

/** How one arm is proven: by the law on the smaller value, or by computation, after rewriting its goal with each of `steps`. */
type Ending = { readonly by: "smaller" } | { readonly by: "computation"; readonly steps: readonly Step[] };

/** A proof body as Bend lines, and the arm each line belongs to (undefined for a line above the arms it opens). */
type Body = { readonly lines: readonly string[]; readonly arms: readonly (number | undefined)[] };

/** A proof: how it goes, and its body. */
type Proof = { readonly how: How; readonly body: Body };

/** The proofs to try, in order. Each `yield` hands one over, and resumes with Bend's output when Bend refuses it. A refusal that shows the law is false ends them, with the case. */
type Attempts = Generator<Proof, Disproof | undefined, string>;

/**
 * The ways to rewrite the goal of an arm whose `{==}` Bend refused, first the one to prefer; none when there is nothing to try. Each is
 * one step, or several made at once. `spent` has the hypotheses the arm's steps used: Bend lets a proof use one once.
 */
type Rewrites = (refused: Refusal, spent: ReadonlySet<string>) => Iterable<readonly Step[]>;

/** The most rewrites in one arm. Steps made at once to reach a hypothesis count as one. */
const MAX_REWRITES = 3;

/** The most lemmas that bring a goal into a hypothesis's form. Two take any comparison of numbers to any other that says the same: `a <= b` to `!(a > b)` to `!(b < a)`. */
const MAX_BRIDGE = 2;

/** Proof by computation: both sides reduce to the same value. */
const COMPUTE = { t: "lit", text: "{==}" } satisfies Expr;

/** How Bend prints a hypothesis that is false: no value makes it hold, so the arm can't happen. */
const CLASH = /^\{(True|False)\{\} == (?!\1)(?:True|False)\{\} : Bool\}$/;

/** How Bend prints a hypothesis that is true. */
const HOLDS = /^\{(True|False)\{\} == \1\{\} : Bool\}$/;

const NAT: K = { k: "num", bend: "Nat" };

/** How a parameter of each type can be split, over the types in `decls`. */
function waysToSplit(decls: ReadonlyMap<string, Decl>): Ways {
  const types = `${TRANSLATION_ALIASES.types}.`;
  const bool = bendTypeOf({ k: "bool" }, decls);
  const byType = new Map<string, readonly Pattern[]>([[bool, [{ ctor: "True", fields: [] }, { ctor: "False", fields: [] }]]]);
  const choices = new Set([bool]);
  for (const [name, decl] of decls) {
    const type = bendTypeOf({ k: "ref", name }, decls, types);
    const read = (field: string): string => (decl.kind === "tuple" ? `[${field}]` : `.${field}`);
    byType.set(type, casesOf(decl).map((c) => ({ ctor: ctorOf(types, c), fields: c.fields.map((f) => ({ name: f.bend, read: read(f.ts), use: "bound" })) })));
    if (decl.kind === "union" || decl.kind === "enum") choices.add(type);
  }
  const nat = bendTypeOf(NAT, decls);
  const [open = "", close = ""] = bendTypeOf({ k: "array", item: NAT }, decls).split(nat);
  const itemOf = (type: string): string | undefined => (type.startsWith(open) && type.endsWith(close) ? type.slice(open.length, -close.length) : undefined);
  const list = (head: Slot): readonly Pattern[] => [{ ctor: "Nil", fields: [] }, { ctor: "Con", fields: [head, { name: "tail", read: ".slice(1)", use: "smaller" }] }];
  return {
    cases: (type) => byType.get(type),
    choices: (type) => (choices.has(type) ? byType.get(type) : undefined),
    inductions: [
      (type) => (type === nat ? [{ ctor: "Zero", fields: [] }, { ctor: "Succ", fields: [{ name: "pred", read: " - 1", use: "smaller" }] }] : undefined),
      (type) => (itemOf(type) === undefined ? undefined : list({ name: "head", read: "[0]", use: "bound" })),
      (type) => {
        const patterns = byType.get(itemOf(type) ?? "");
        return patterns && list({ name: "head", read: "[0]", use: "opened", patterns });
      },
    ],
  };
}

/** How many arms matching on every one of `splits` gives. */
const armsOf = (splits: Shape): number =>
  splits.reduce((n, s) => n * s.patterns.reduce((sum, p) => sum + armsOf(p.fields.flatMap((f) => (f.use === "opened" ? [{ on: f.name, patterns: f.patterns }] : []))), 0), 1);

/**
 * Where an arm is. `matched` has the constructor each matched variable is there, over the names the arm binds, in the order they are
 * matched. `smaller` is the parameter under induction and its smaller value, which the law may be called on. `scope` has the variables
 * Bend still lets the arm match, in binder order, and `origins` every variable bound so far. `openings` counts the splits below the shape's.
 */
type Arm = {
  readonly matched: ReadonlyMap<string, Term>;
  readonly smaller: { readonly param: string; readonly value: string } | undefined;
  readonly scope: readonly string[];
  readonly origins: ReadonlyMap<string, Origin>;
  readonly openings: number;
};

/** What each variable matched in `arm` is there, with no matched variable left in it: a match uses up the variable it opens. */
function valuesIn({ matched }: Arm): ReadonlyMap<string, Term> {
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
  return ctor === "Con" && first && second ? { t: "cons", head: first, tail: second } : { t: "ctor", ctor, args };
}

/** Whether a parameter is a proof of an equality, as a helper law about a condition takes one. */
const isEquation = ({ type }: Param): boolean => type.startsWith("{");

/** The names of everything a proof of `law` is told: its conditions, and its parameters that are equalities. */
const toldTo = (law: BendLaw): readonly string[] => [...hypothesesOf(law.given), ...law.params.filter(isEquation).map((p) => p.name)];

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
      const smaller = slots.find((s) => s.field.use === "smaller")?.bind;
      const arm: Arm = {
        matched: new Map([...at.matched, [on, printedForm(p.ctor, binds)]]),
        smaller: smaller === undefined ? at.smaller : { param: on, value: smaller },
        scope: [...binds, ...at.scope.slice(at.scope.indexOf(on) + 1)],
        origins: new Map([...at.origins, ...slots.map(({ field, bind }) => [bind, { param, written: written + field.read }] as const)]),
        openings: at.openings + (next.opening ? 1 : 0),
      };
      return { ctor: p.ctor, binds: binds.map((name) => (reused.has(name) ? `+${name}` : name)), body: inside([...opened, ...left], arm) };
    });
    return { t: "match", on, arms };
  };
  const params = law.params.map((p) => p.name);
  return inside(shape, { matched: new Map(), smaller: undefined, scope: params, origins: new Map(params.map((name) => [name, { param: name, written: name }])), openings: 0 });
}

/** The arms of a proof of `law` with these matches, in order. */
function armsIn(law: BendLaw, matches: Matches): readonly Arm[] {
  const arms: Arm[] = [];
  matchOn(law, matches, new Set(), (arm) => {
    arms.push(arm);
    return COMPUTE;
  });
  return arms;
}

/**
 * The case that makes `law` false, when Bend's refusal in `arm` shows one: the sides can never be equal there, and each of the
 * law's conditions is true. The steps before a refused `{==}` rewrite with proven equalities, so its sides are as good as the law's.
 */
function disproofOf(law: BendLaw, arm: Arm, outcome: BendOutcome): Disproof | undefined {
  if (outcome.kind !== "mismatch" || !neverEqual(outcome.expected, outcome.observed)) return undefined;
  const holds = (name: string): boolean => outcome.context.some((c) => c.name === name && HOLDS.test(c.type));
  if (!toldTo(law).every(holds)) return undefined;
  const values = valuesIn(arm);
  const when = law.params.flatMap(({ name }) => {
    const value = values.get(name);
    return value ? [{ param: name, value: showTerm(value) }] : [];
  });
  return { when, left: outcome.expected, right: outcome.observed };
}

/** The rewrites of an arm. */
const stepsOf = (ending: Ending | undefined): readonly Step[] => (ending?.by === "computation" ? ending.steps : []);

/** How the proof of `law` with these matches and endings goes. */
function howOf(law: BendLaw, { shape, openings }: Matches, endings: readonly Ending[]): How {
  const split = [...shape.map(({ on }): Origin => ({ param: on, written: on })), ...openings];
  return {
    method: endings.some((e) => e.by === "smaller") ? "induction" : split.length ? "cases" : "computation",
    on: [...new Set(law.params.flatMap((p) => split.filter((s) => s.param === p.name).map((s) => s.written)))],
    uses: [...new Set(endings.flatMap(stepsOf).flatMap((step) => ("fact" in step ? [step.fact] : [])))],
  };
}

/** The body of the proof with these matches, each arm ending as `endings` says. */
function bodyWith(law: BendLaw, matches: Matches, endings: readonly Ending[]): Body {
  // A rewrite names a variable several times, and Bend wants such a binder marked.
  const reused = new Set(endings.flatMap(stepsOf).flatMap((step) => step.line.match(/[A-Za-z_]\w*/g) ?? []));
  const hypotheses = hypothesesOf(law.given).map((name): Expr => ({ t: "var", name }));
  /** The law on the smaller value, and on what the arm knows of the other parameters. */
  const onSmaller = (arm: Arm): Expr => {
    const values = valuesIn(arm);
    const args = law.params.map(({ name }): Expr => {
      if (name === arm.smaller?.param) return { t: "var", name: arm.smaller.value };
      const value = values.get(name);
      return value ? { t: "lit", text: showTerm(value) } : { t: "var", name };
    });
    return { t: "call", fn: provenName(law), args: [...args, ...hypotheses] };
  };
  let leaf = 0;
  const tail = matchOn(law, matches, reused, (arm) => (endings[leaf++]?.by === "smaller" ? onSmaller(arm) : COMPUTE));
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

/** The proof with these matches, each arm ending as `endings` says. */
const proofWith = (law: BendLaw, matches: Matches, endings: readonly Ending[]): Proof => ({ how: howOf(law, matches, endings), body: bodyWith(law, matches, endings) });

/**
 * The step that closes an arm of `law` where one of its hypotheses is false, as `False{} == True{}` is. It rewrites the left side to
 * the right with that hypothesis, through a goal that is the law's own for the right one and `rhs == rhs` for the left: `{==}` then proves it.
 */
function refutationOf(law: BendLaw): (refused: Refusal) => Step | undefined {
  const hypotheses = new Set(toldTo(law));
  const [lhs, rhs] = [printExpr(law.lhs), printExpr(law.rhs)];
  return ({ context }) => {
    for (const { name, type } of context) {
      const left = hypotheses.has(name) ? CLASH.exec(type)?.[1] : undefined;
      if (left === undefined) continue;
      const picked = left === "False" ? `${lhs}, ${rhs}` : `${rhs}, ${lhs}`;
      return { line: `%${name} : {Bool.pick(${law.type}, _, ${picked}) == ${rhs} : ${law.type}}`, hypothesis: name };
    }
    return undefined;
  };
}

/** The two sides of a refused goal, as one text. */
const goalOf = ({ expected, observed }: Refusal): string => `${expected} == ${observed}`;

/**
 * The endings to try for an arm, in order: the law on the smaller value where there is one, computation, then computation after
 * rewrites. Each `yield` hands one over, and resumes with why Bend refused it.
 *
 * Every way to rewrite a goal is tried on it before any goal gets a second one. When none closes the arm, the search goes deeper
 * from the goal the first of them left, and only from that: a branch per way would use up the law's attempts in one arm. A goal
 * refused before isn't gone back to.
 */
function* endingsOf(arm: Arm, rewrites: Rewrites): Generator<Ending, undefined, BendOutcome> {
  if (arm.smaller && (yield { by: "smaller" }).kind !== "wrong-proof") return undefined;
  const refused = new Set<string>();
  let steps: readonly Step[] = [];
  let goal: BendOutcome = yield { by: "computation", steps };
  for (let made = 0; goal.kind === "mismatch" && made < MAX_REWRITES; made++) {
    refused.add(goalOf(goal));
    const spent = new Set(steps.flatMap((step) => ("hypothesis" in step ? [step.hypothesis] : [])));
    let deeper: { readonly steps: readonly Step[]; readonly goal: BendOutcome } | undefined;
    for (const more of rewrites(goal, spent)) {
      const longer: readonly Step[] = [...steps, ...more];
      const left: BendOutcome = yield { by: "computation", steps: longer };
      if (left.kind === "mismatch" && !refused.has(goalOf(left))) deeper ??= { steps: longer, goal: left };
    }
    if (!deeper) return undefined;
    ({ steps, goal } = deeper);
  }
  return undefined;
}

// --- what a goal waits on ------------------------------------------------------

/** `x` and every term in it, outermost first and left to right. */
function* termsIn(x: Term): Generator<Term> {
  yield x;
  for (const term of childrenOf(x)) yield* termsIn(term);
}

/** The name of a def lifted out of a translated function for one of `roles`, as `lowerFunctions` names it: `P.f.<role>_x`. */
function helperDef(...roles: readonly string[]): RegExp {
  return new RegExp(`^${TRANSLATION_ALIASES.module}\\.\\w+(?:\\.\\w+)*\\.(?:${roles.join("|")})_\\w+$`);
}

/** The lifted defs that match their first argument. */
const MATCHES_FIRST = helperDef("if", "pick", "is", "on", "or");

/** Base's defs on a Bool that match their first argument. */
const BOOL_DEFS: ReadonlySet<string> = new Set(["Bool.and", "Bool.or", "Bool.not"]);

/** The arguments a call Bend can't compute may be waiting on. Nothing printed says which one any other translated def matches, so each of its may be. */
function awaited({ fn, args }: Call): readonly Term[] {
  if (MATCHES_FIRST.test(fn) || BOOL_DEFS.has(fn)) return args.slice(0, 1);
  return fn.startsWith(`${TRANSLATION_ALIASES.module}.`) ? args : [];
}

/**
 * The variables a refused goal may be waiting on, in the order they appear in the expected side, then the observed, then in each of the
 * law's conditions: `{account_suspended == False{}}` computes no further, but a condition may, and be false or say what the goal needs.
 */
function* waitsOn({ expected, observed, context }: Refusal): Generator<string> {
  const conditions = context.map(({ name, type }) => printedLemma(name, type)?.lhs);
  for (const side of [readTerm(expected), readTerm(observed), ...conditions]) {
    for (const at of side ? termsIn(side) : []) {
      if (at.t !== "call") continue;
      for (const arg of awaited(at)) if (arg.t === "var") yield arg.name;
    }
  }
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

/** An arm being settled: how it ends now, the endings left to try, and Bend's refusal of its goal before any rewrite, once there is one. */
type Unsettled = { readonly arm: Arm; readonly left: ReturnType<typeof endingsOf>; ending: Ending; goal: Refusal | undefined };

/** What an arm is told apart by: the constructor each variable matched there is. */
const keyOf = ({ matched }: Arm): string => [...matched].map(([name, x]) => `${name} = ${showTerm(x)}`).join("\n");

/** `arm`, with its first ending. */
function unsettled(arm: Arm, rewrites: Rewrites): Unsettled {
  const left = endingsOf(arm, rewrites);
  return { arm, left, ending: left.next().value ?? { by: "computation", steps: [] }, goal: undefined };
}

/** The split of the first variable `goal`, refused in `arm`, waits on, where `choices` splits its type; undefined when there is none, or the arm has no more. */
function openingFor({ arm, goal }: Unsettled, choices: PatternsOf): Opening | undefined {
  if (!goal || arm.openings === MAX_OPENINGS) return undefined;
  const types = new Map(goal.context.map((c) => [c.name, c.type]));
  for (const name of waitsOn(goal)) {
    const patterns = choices(types.get(name) ?? "");
    const origin = arm.origins.get(name);
    if (patterns && origin && !arm.matched.has(name)) return { on: name, patterns, ...origin, under: arm.matched };
  }
  return undefined;
}

/** One go over every shape: the rewrites for the arms Bend refuses, and how to split a variable that an arm with no ending left waits on; no `choices` for a pass that splits none. */
type Pass = { readonly rewrites: Rewrites; readonly choices?: PatternsOf };

/** Why Bend refused a candidate: its output, what that says, the arm it points at, and where the candidate's shape is among the law's, simplest first. */
type Answer = { readonly output: string; readonly outcome: BendOutcome; readonly arm: number | undefined; readonly shape: number };

/**
 * The proofs of `law` to try in one turn, in order: for each of `passes`, every shape by computation and induction, where that
 * pass rewrites the arms Bend refuses, and may split them further. A candidate in `answers` was refused in an earlier turn, and isn't handed over again: a law found
 * since then doesn't change what Bend says of a proof that doesn't name it. `moved` is whether it moved the line proofs start at. The first refusal that shows `law` is false ends them.
 */
function* attempts(law: BendLaw, shapes: readonly Shape[], passes: readonly Pass[], answers: Map<string, Answer>, moved: boolean): Attempts {
  // `{==}` alone is one line, so where Bend refuses it is where every body of this turn starts.
  const bare = proofWith(law, { shape: [], openings: [] }, [{ by: "computation", steps: [] }]);
  const known = moved ? undefined : answers.get(bare.body.lines.join("\n"));
  const refusal = known?.output ?? (yield bare);
  const computed = readBendOutcome(refusal);
  const start = computed.kind === "mismatch" ? computed.line : 0;
  /** Keep Bend's `output` for `proof`, which has the law's shape number `shape`. */
  const answered = ({ body: { lines, arms } }: Proof, output: string, shape: number): Answer => {
    const outcome = readBendOutcome(output);
    const answer: Answer = { output, outcome, arm: "line" in outcome ? arms[outcome.line - start] : undefined, shape };
    answers.set(lines.join("\n"), answer);
    return answer;
  };
  answered(bare, refusal, 0);
  /** Proofs of one shape: each arm Bend refuses changes its ending, or is split when it has none left, until none is refused, one has nothing left, or one shows the law is false. */
  const settle = function* (shape: Shape, nth: number, { rewrites, choices }: Pass): Attempts {
    let matches: Matches = { shape, openings: [] };
    let arms = armsIn(law, matches).map((arm) => unsettled(arm, rewrites));
    while (arms.length <= MAX_ARMS) {
      const proof = proofWith(law, matches, arms.map((a) => a.ending));
      const { outcome, arm: at } = answers.get(proof.body.lines.join("\n")) ?? answered(proof, yield proof, nth);
      const refused = at === undefined ? undefined : arms[at];
      if (!refused) return undefined;
      const disproof = disproofOf(law, refused.arm, outcome);
      if (disproof) return disproof;
      if (outcome.kind === "mismatch") refused.goal ??= outcome;
      const next = refused.left.next(outcome);
      if (!next.done) {
        refused.ending = next.value;
        continue;
      }
      const opening = choices && openingFor(refused, choices);
      if (!opening) return undefined;
      matches = { shape, openings: [...matches.openings, opening] };
      const kept = new Map(arms.map((a) => [keyOf(a.arm), a]));
      arms = armsIn(law, matches).map((arm) => kept.get(keyOf(arm)) ?? unsettled(arm, rewrites));
    }
    return undefined;
  };
  for (const pass of passes) {
    for (const [nth, shape] of shapes.entries()) {
      const disproof = yield* settle(shape, nth, pass);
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
   * The proofs an earlier search found, by law name, each after the laws it uses; empty when there are none. One is only a first
   * candidate: Bend checks it like any other.
   */
  readonly earlier: ReadonlyMap<string, FoundProof>;
  /**
   * Checks one candidate body for a law: undefined when Bend accepts it, else Bend's output. The body may use the laws in `proven`
   * and the law itself as `L.<law>`, so the file it checks holds each of those with its proof, in order, above the law. It must put
   * every body of a law at the same line of that file for the same `proven`. The search also uses it to have Bend print a lemma.
   */
  readonly accepts: (law: BendLaw, body: readonly string[], proven: readonly FoundProof[]) => string | undefined;
  /** The most candidates tried for one law in one turn, the one from `earlier` not counted. */
  readonly limit: number;
};

/**
 * What a goal may be rewritten with: a lemma or a found law, at any place its left side is, or a found helper law about a condition, which
 * is the whole goal at that condition. `claim` is that law's {@link claimOf}.
 */
type Fact = { readonly kind: "lemma"; readonly lemma: Lemma } | { readonly kind: "choice"; readonly name: string; readonly claim: string };

/** Facts to rewrite a goal with, first the one to prefer, and the sides of the goal to rewrite, in order. */
type Rewriting = { readonly facts: readonly Fact[]; readonly sides: readonly Side[] };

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

/** The step that puts the right side of hypothesis `known` at every place in `goal` its left side is; undefined when it is nowhere. */
function assume({ name, lhs, rhs, type }: Lemma, goal: Goal): Step | undefined {
  const [left, right] = [goal.lhs, goal.rhs].map((side) => showTerm(replaceTerm(side, lhs, { t: "var", name: "_" })));
  if (left === showTerm(goal.lhs) && right === showTerm(goal.rhs)) return undefined;
  return { line: `%Equal.sym(${type}, ${showTerm(lhs)}, ${showTerm(rhs)}, ${name}) : {${left} == ${right} : ${goal.type}}`, hypothesis: name };
}

/** The step that proves `goal` whole with the found helper law `name`, called with `args`: what is left of it is its right side, twice. */
function settleWith(name: string, args: readonly string[], goal: Goal): Step {
  const [lhs, rhs] = [showTerm(goal.lhs), showTerm(goal.rhs)];
  return { line: `%Equal.sym(${goal.type}, ${lhs}, ${rhs}, ${name}(${args.join(", ")})) : {_ == ${rhs} : ${goal.type}}`, fact: name };
}

/** A goal after one rewrite, and the step that made it. */
type Rewritten = { readonly step: Step; readonly goal: Goal };

/**
 * For each of `hypotheses`, the fewest steps that end in a rewrite of `goal` with it: that one alone where the goal has the
 * hypothesis's left side, else after the rewrites in `onward` that bring the goal into its form. Bend isn't asked about the goals between.
 */
function* bridges(goal: Goal, hypotheses: readonly Lemma[], onward: (goal: Goal) => Iterable<Rewritten>): Generator<readonly Step[]> {
  const left = new Set(hypotheses);
  const textOf = ({ lhs, rhs }: Goal): string => `${showTerm(lhs)} == ${showTerm(rhs)}`;
  const seen = new Set([textOf(goal)]);
  let reached: readonly { readonly steps: readonly Step[]; readonly goal: Goal }[] = [{ steps: [], goal }];
  for (let lemmas = 0; left.size > 0 && reached.length > 0; lemmas++) {
    for (const at of reached) {
      for (const known of left) {
        const step = assume(known, at.goal);
        if (!step) continue;
        left.delete(known);
        yield [...at.steps, step];
      }
    }
    if (lemmas === MAX_BRIDGE) return;
    reached = reached.flatMap((at) => [...onward(at.goal)].flatMap(({ step, goal: next }) => {
      if (seen.has(textOf(next))) return [];
      seen.add(textOf(next));
      return [{ steps: [...at.steps, step], goal: next }];
    }));
  }
}

/**
 * The ways to rewrite a refused goal of `law`: with each of its hypotheses that says what a condition computes to, then one for each fact
 * that applies and each side it applies to. Bend prints a goal with its defs unfolded, so a fact is matched in the form Bend prints it,
 * asked for when a goal first gets to it.
 */
function rewriterOf(typeOf: TypeOf): (law: BendLaw, by: Rewriting) => Rewrites {
  const inPrintedForm = (fact: Lemma, law: BendLaw): Lemma | undefined => {
    const statement = typeOf(fact.name, law);
    return statement === undefined ? undefined : printedLemma(fact.name, statement);
  };
  return (law, { facts, sides }) => {
    const told = new Set(toldTo(law));
    const withLemma = function* (lemma: Lemma, goal: Goal): Generator<Rewritten> {
      const known = inPrintedForm(lemma, law);
      if (!known) return;
      for (const side of sides) {
        const next = rewriteWith(known, goal, side);
        if (next) yield { step: { line: next.line, fact: lemma.name }, goal: next.goal };
      }
    };
    const onward = function* (goal: Goal): Generator<Rewritten> {
      for (const fact of facts) if (fact.kind === "lemma") yield* withLemma(fact.lemma, goal);
    };
    return function* (refused, spent) {
      const lhs = readTerm(refused.expected);
      const rhs = readTerm(refused.observed);
      if (!lhs || !rhs) return;
      const goal: Goal = { lhs, rhs, type: law.type };
      const hypotheses = refused.context.flatMap(({ name, type }): Lemma[] => {
        const known = told.has(name) && !spent.has(name) ? printedLemma(name, type) : undefined;
        // A condition that is a variable is split instead: each side then says more than this one value of it.
        return known?.lhs.t === "call" ? [known] : [];
      });
      yield* bridges(goal, hypotheses, onward);
      for (const fact of facts) {
        if (fact.kind === "lemma") for (const { step } of withLemma(fact.lemma, goal)) yield [step];
        else for (const { law: helper, args } of choiceHelpers(refused, law.type)) if (claimOf(helper) === fact.claim) yield [settleWith(fact.name, args, goal)];
      }
    };
  };
}

/** `law` as a fact later laws may rewrite with; none for a law with conditions, which holds only where they do. */
function factOf(law: BendLaw): readonly Fact[] {
  if (law.given.length > 0) return [];
  const name = provenName(law);
  if (law.params.some(isEquation)) return [{ kind: "choice", name, claim: claimOf(law) }];
  const lhs = readTerm(printExpr(law.lhs));
  const rhs = readTerm(printExpr(law.rhs));
  return lhs && rhs ? [{ kind: "lemma", lemma: { name, params: law.params.map((p) => p.name), lhs, rhs, type: law.type } }] : [];
}

// --- helper laws ---------------------------------------------------------------

/** The most helper laws tried for one law. */
const MAX_HELPERS = 3;

/** The def a function calls to start a loop. It takes the list first, then what the loop carries. */
const LOOP = helperDef("for");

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

/** The def an `if` or a `pick` calls. It takes the condition first, a Bool. */
const CHOICE = helperDef("if", "pick");

/** A helper law about a condition, and what to call it with to prove the goal it was stated for. */
type ChoiceHelper = Helper & { readonly args: readonly string[] };

/**
 * The helper laws about conditions for a refused goal of Bend type `type`: for each `if` or `pick` in it whose condition `c` Bend
 * can't compute, the goal with a Bool variable `b` in place of `c`, for every value of that and of the goal's other variables, given
 * that `c` equals `b`. The goal is the helper law at `c`, which equals itself.
 *
 * So each side of a split on `b` knows what `c` computes to: `a > b ? 0 : a` is at most `b` only because `a > b` is false there.
 */
function* choiceHelpers(refused: Refusal, type: string): Generator<ChoiceHelper> {
  const [expected, observed] = [readTerm(refused.expected), readTerm(refused.observed)];
  if (!expected || !observed) return;
  const names = new Set([...variablesOf(expected), ...variablesOf(observed)]);
  for (const at of [...termsIn(expected), ...termsIn(observed)]) {
    const c = at.t === "call" && CHOICE.test(at.fn) ? at.args[0] : undefined;
    // A condition that is a variable is a parameter of the law or a field of one, which the law's own proofs split.
    if (c?.t !== "call") continue;
    const free = typedIn(refused, names);
    if (!free) return;
    const splits = freshName("b", names);
    const told = freshName("e", new Set([...names, splits]));
    const [lhs, rhs] = [expected, observed].map((side): Expr => ({ t: "lit", text: showTerm(replaceTerm(side, c, { t: "var", name: splits })) }));
    if (!lhs || !rhs) return;
    const params: Param[] = [{ name: splits, type: "Bool" }, ...free, { name: told, type: `{${showTerm(c)} == ${splits} : Bool}` }];
    yield { law: { doc: [], params, given: [], lhs, rhs, type }, splits, args: [showTerm(c), ...free.map((p) => p.name), COMPUTE.text] };
  }
}

/** `proofs` without the helper laws that no proof after them uses. */
const withoutUnused = (proofs: readonly FoundProof[]): readonly FoundProof[] =>
  proofs.reduceRight<readonly FoundProof[]>((later, p) => (p.helps && !later.some((q) => q.how.uses.includes(provenName(p.law))) ? later : [p, ...later]), []);

/** What a law says, as text: its name, parameters, conditions and claim, without its doc. */
const statementOf = (law: BendLaw): string => printLaw({ ...law, doc: [] }).join("\n");

/** What a helper law claims, as text, whatever its parameters are called: two with the same claim are the same helper. */
function claimOf({ params, lhs, rhs }: Helper["law"]): string {
  const places = new Map(params.map(({ name }, i): [string, Term] => [name, { t: "var", name: `v${i}` }]));
  const placed = (text: string): string => {
    const x = readTerm(text);
    return x ? showTerm(substitute(x, places)) : text;
  };
  const types = params.map((p) => {
    const told = isEquation(p) ? printedLemma(p.name, p.type) : undefined;
    return told ? `${showTerm(substitute(told.lhs, places))} == ${showTerm(substitute(told.rhs, places))}` : p.type;
  });
  return `${types.join(", ")} -> ${placed(printExpr(lhs))} == ${placed(printExpr(rhs))}`;
}

/** The first `<law>.helper<n>` that no proof in `found` has. */
function helperName(law: BendLaw, found: readonly FoundProof[]): string {
  const taken = new Set(found.map((p) => p.law.name));
  let n = 1;
  while (taken.has(`${law.name}.helper${n}`)) n++;
  return `${law.name}.helper${n}`;
}

/** The proofs of `earlier` to try for `laws`, in order: those of a law that still says the same, and of the helper laws stated for one. Each is about the law as it is in `laws`. */
function earlierFor({ laws, earlier }: SearchInput): readonly FoundProof[] {
  const same = new Map(laws.flatMap((law) => {
    const last = earlier.get(law.name);
    return last && statementOf(last.law) === statementOf(law) ? [[law.name, law] as const] : [];
  }));
  return [...earlier.values()].flatMap((proof): FoundProof[] => {
    const law = same.get((proof.helps ?? proof.law).name);
    if (!law) return [];
    return [proof.helps ? { ...proof, helps: law } : { ...proof, law }];
  });
}

// --- the search ----------------------------------------------------------------

/**
 * A law not found yet: the shapes its proof may have, Bend's answers so far, in the order they came, how many found laws its last
 * turn could rewrite with (undefined before its first), how many proofs had been found when that turn or a later one that splits
 * further began, how many attempts it has left, and how many helper laws were tried for it. `helps` is as in {@link FoundProof}.
 */
type Unproven = { readonly law: BendLaw; readonly helps?: BendLaw; readonly shapes: readonly Shape[]; readonly answers: Map<string, Answer>; facts: number | undefined; proven: number | undefined; left: number; helpers: number };

/** Bend's last answer about a law; undefined before its first. */
const lastAnswer = ({ answers }: Unproven): Answer | undefined => [...answers.values()].at(-1);

/**
 * Try to prove each law.
 *
 * First comes one attempt for each proof in `earlier` whose law still says the same, its helper laws before it. Bend accepts it, and the
 * law is found, or the law is searched for like the rest.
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
 * An arm whose `{==}` is refused where one of the law's conditions is false is closed by refuting that hypothesis. Where Bend can't
 * compute a condition, the arm's goal is rewritten with what the hypothesis says of it, at every place the goal has that condition; in
 * steps 5 and 6, also after up to two lemmas that bring the goal to have it.
 *
 * An arm whose `{==}` is refused with two sides that can never be equal, where every condition is true, shows the law is false:
 * the law is refuted, and has no more candidates or turns.
 *
 * Every law has a turn, in order. While a turn finds a law, those left open before it have another, which is step 6 alone.
 *
 * When no turn finds a law any more, one still open whose last goal is stuck on a loop gets helper laws, "the loop from `c` gives
 * `c`", each proven by induction on the loop's list. After those come helper laws for each goal Bend refused, simplest shape first, that is stuck
 * on a condition it can't compute: the goal for either value of the condition, given that the condition has that value, proven by a split on it. A law gets at most three helper
 * laws, and each has a turn of its own. One that is found is a law like the others, and the open laws have their turns again; one that
 * isn't is dropped.
 *
 * When no helper law is found either, each open law has a turn that splits further, with the attempts its last turn left: step 6 again, where an arm with nothing left to try
 * is split on the first variable its goal waits on, else one of its conditions, a Bool, a union or a set of string literals, and each side has all its endings again,
 * up to three such splits deep. While one of these turns finds a law, the open laws have all their turns again.
 */
export function findProofs(input: SearchInput): Search {
  const { laws, decls, lemmas, accepts, limit } = input;
  const ways = waysToSplit(decls);
  const found: FoundProof[] = [];
  const refuted: ({ readonly law: BendLaw } & Disproof)[] = [];
  const facts: Fact[] = [];
  const known = lemmas.map((lemma): Fact => ({ kind: "lemma", lemma }));
  const typeOf = printerOf(input, found);
  const rewriter = rewriterOf(typeOf);
  /** The claims of the helper laws tried so far, for any law. */
  const stated = new Set<string>();
  /** Add a proof Bend accepted. */
  const keep = (proof: FoundProof): void => {
    found.push(proof);
    facts.push(...factOf(proof.law));
  };
  for (const proof of earlierFor(input)) {
    if (accepts(proof.law, proof.body, found) !== undefined) continue;
    keep(proof);
    if (proof.helps) stated.add(claimOf(proof.law));
  }
  const reused = new Set(found.flatMap((p) => (p.helps ? [] : [p.law])));
  /** Give `open` a turn, one that splits further when `deeper`: whether a proof was found, or the case that makes the law false. */
  const prove = (open: Unproven, deeper = false): boolean | Disproof => {
    const { law, answers } = open;
    if (!deeper && open.facts === facts.length) return false;
    const refute = refutationOf(law);
    const refuteOr = (by: Rewriting): Rewrites => {
      const rewrites = rewriter(law, by);
      return (refused, spent) => {
        const refutation = refute(refused);
        return refutation ? [[refutation]] : rewrites(refused, spent);
      };
    };
    const withFound = refuteOr({ facts: [...facts, ...known], sides: ["lhs", "rhs"] });
    const first: readonly Pass[] = open.facts === undefined ? [{ rewrites: refuteOr({ facts: [], sides: [] }) }, { rewrites: refuteOr({ facts: known, sides: ["lhs"] }) }] : [];
    const passes: readonly Pass[] = deeper ? [{ rewrites: withFound, choices: ways.choices }] : [...first, { rewrites: withFound }];
    const moved = open.proven !== found.length;
    open.proven = found.length;
    if (!deeper) {
      open.facts = facts.length;
      open.left = limit;
    }
    const search = attempts(law, open.shapes, passes, answers, moved);
    let next = search.next();
    for (; !next.done && open.left > 0; open.left--) {
      const { how, body: { lines } } = next.value;
      const refused = accepts(law, lines, found);
      if (refused === undefined) {
        keep({ law, body: lines, how, ...(open.helps && { helps: open.helps }) });
        return true;
      }
      next = search.next(refused);
    }
    return next.done ? (next.value ?? false) : false;
  };
  /** Give a law of the developer's a turn, one that splits further when `deeper`; whether it is still open. */
  const isOpen = (o: Unproven, deeper: boolean): boolean => {
    const proved = prove(o, deeper);
    if (typeof proved === "object") refuted.push({ law: o.law, ...proved });
    return proved === false;
  };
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
      const claim = claimOf(helper.law);
      if (stated.has(claim)) continue;
      stated.add(claim);
      open.helpers++;
      const named: BendLaw = { ...helper.law, name: helperName(law, found) };
      const shapes = shapesOf(named, ways).filter((shape) => shape.some((split) => split.on === helper.splits));
      if (prove({ law: named, helps: law, shapes, answers: new Map(), facts: undefined, proven: undefined, left: limit, helpers: 0 }) === true) return true;
    }
    return false;
  };
  let open = laws.filter((law) => !reused.has(law)).map((law): Unproven => ({ law, shapes: shapesOf(law, ways), answers: new Map(), facts: undefined, proven: undefined, left: limit, helpers: 0 }));
  /** Give every open law a turn; whether one was found. */
  const turns = (deeper: boolean): boolean => {
    const before = found.length;
    open = open.filter((o) => isOpen(o, deeper));
    return found.length > before;
  };
  while (turns(false) || open.some(help) || turns(true));
  return { found: withoutUnused(found), reused: reused.size, refuted, open: open.map((o) => ({ law: o.law, output: lastAnswer(o)?.output ?? "" })) };
}
