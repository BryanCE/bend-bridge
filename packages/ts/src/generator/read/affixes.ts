/**
 * What is known of a variable until it is set again: the text at one end of a string, which a test by `startsWith` or `endsWith` says, and the variable that holds an array's first item.
 *
 * @module
 */
import type { OpName, Stmt, Value } from "@bend-bridge/core";
import type { Affix, First, Scope } from "./context.ts";

/** Half of a character past U+FFFF on its own, which a cut after it would leave the other half of. */
const HALF_CHARACTER = /\p{Surrogate}/u;

/** What the test `cond` is, `args` of it tested at one `end`, says of a variable where it is true. */
const affixIn = ([of, sought]: readonly Value[], end: Affix["end"]): readonly Affix[] =>
  of?.v === "var" && sought?.v === "lit" && typeof sought.value === "string" && !HALF_CHARACTER.test(sought.value) ? [{ of: of.name, end, text: sought.value }] : [];

/** The end of a string that each test of one is about, by its operation. */
const ENDS: ReadonlyMap<OpName, Affix["end"]> = new Map([
  ["string.starts_with", "start"],
  ["string.ends_with", "end"],
]);

/** What `cond` says of the ends of string variables where it is true, or, where `holds` is false, where it is false. */
const affixesTold = (cond: Value, holds: boolean): readonly Affix[] => {
  if (cond.v !== "op") return [];
  const { op, args } = cond;
  if (op === "bool.not") return args.flatMap((arg) => affixesTold(arg, !holds));
  // Every part of an `&&` that is true is true, and every part of an `||` that is false is false.
  if (op === (holds ? "bool.and" : "bool.or")) return args.flatMap((arg) => affixesTold(arg, holds));
  const end = ENDS.get(op);
  return holds && end ? affixIn(args, end) : [];
};

/** `scope` where `cond` is true, or, where `holds` is false, where it is false. */
export const whereTold = (scope: Scope, cond: Value, holds: boolean): Scope => {
  const told = affixesTold(cond, holds);
  return told.length ? { ...scope, affixes: [...scope.affixes, ...told] } : scope;
};

/** What is known of the variable `of`, until that is set again. */
type Known = { readonly of: string };

/** How one kind of thing known of a variable is told: what a condition says, true or false by `holds`, and whether two say the same. */
type Telling<Fact extends Known> = { readonly told: (cond: Value, holds: boolean) => readonly Fact[]; readonly isSame: (a: Fact, b: Fact) => boolean };

/** Whether `stmts` set the variable `name` anywhere. */
const isSetIn = (stmts: readonly Stmt[], name: string): boolean =>
  stmts.some((st) => {
    switch (st.s) {
      case "set": return st.name === name;
      case "if": return isSetIn(st.yes, name) || isSetIn(st.no, name);
      case "branch": return st.arms.some(({ body }) => isSetIn(body, name)) || isSetIn(st.otherwise, name);
      case "each":
      case "count": return isSetIn(st.body, name);
      case "let":
      case "return":
      case "continue":
      case "break": return false;
    }
  });

/** Those of the facts that hold after a branch, given what holds after each side of it: undefined for a side that nothing goes on from. */
const afterEither = <Fact extends Known>({ isSame }: Telling<Fact>, sides: readonly (readonly Fact[] | undefined)[]): readonly Fact[] | undefined => {
  const [first, ...rest] = sides.filter((side) => side !== undefined);
  return first?.filter((a) => rest.every((side) => side.some((b) => isSame(a, b))));
};

/** Those of `facts`, known before `st`, that hold after it, with what it tests; undefined where nothing goes on from it. */
const afterOne = <Fact extends Known>(telling: Telling<Fact>, st: Stmt, facts: readonly Fact[], locals: Scope["locals"]): readonly Fact[] | undefined => {
  switch (st.s) {
    case "return":
    case "continue":
    case "break": return undefined;
    case "let": return facts;
    case "set": return facts.filter(({ of }) => of !== st.name);
    // Its rounds can set any `let` local, and a `const` one that is a fresh copy, and leave it at any statement.
    case "each":
    case "count": return facts.filter(({ of }) => locals.get(of)?.by !== "let" && !isSetIn(st.body, of));
    case "if": return afterEither(telling, [afterAll(telling, st.yes, [...facts, ...telling.told(st.cond, true)], locals), afterAll(telling, st.no, [...facts, ...telling.told(st.cond, false)], locals)]);
    case "branch": return afterEither(telling, [...st.arms.map((arm) => arm.body), st.otherwise].map((body) => afterAll(telling, body, facts, locals)));
  }
};

/** {@link afterOne}, of statements in order. */
const afterAll = <Fact extends Known>(telling: Telling<Fact>, stmts: readonly Stmt[], facts: readonly Fact[], locals: Scope["locals"]): readonly Fact[] | undefined =>
  stmts.reduce<readonly Fact[] | undefined>((known, st) => known && afterOne(telling, st, known, locals), facts);

const AFFIXES: Telling<Affix> = { told: affixesTold, isSame: (a, b) => a.of === b.of && a.end === b.end && a.text === b.text };

/** A condition says nothing of which variable holds an item. */
const FIRSTS: Telling<First> = { told: () => [], isSame: (a, b) => a === b };

/** What is known of the ends of string variables once `stmts` have run from `before`. */
export const affixesAfter = (stmts: readonly Stmt[], before: Scope): readonly Affix[] => afterAll(AFFIXES, stmts, before.affixes, before.locals) ?? [];

/** Those of `held` that still hold an array's first item once `stmts` have run from `before`. */
export const firstsAfter = (stmts: readonly Stmt[], held: readonly First[], before: Scope): readonly First[] => afterAll(FIRSTS, stmts, held, before.locals) ?? [];
