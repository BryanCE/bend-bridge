/**
 * What a test by `startsWith` or `endsWith` says of the string variable it tests, for what is read after it: the text at one of its ends, until the variable is set again.
 *
 * @module
 */
import type { OpName, Stmt, Value } from "@bend-bridge/core";
import type { Affix, Scope } from "./context.ts";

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

/** Those of `affixes` that hold after a branch, given what holds after each side of it: undefined for a side that nothing goes on from. */
const afterEither = (sides: readonly (readonly Affix[] | undefined)[]): readonly Affix[] | undefined => {
  const [first, ...rest] = sides.filter((side) => side !== undefined);
  return first?.filter((a) => rest.every((side) => side.some((b) => a.of === b.of && a.end === b.end && a.text === b.text)));
};

/** Those of `affixes`, known before `st`, that hold after it, with what it tests; undefined where nothing goes on from it. */
const afterOne = (st: Stmt, affixes: readonly Affix[], locals: Scope["locals"]): readonly Affix[] | undefined => {
  switch (st.s) {
    case "return":
    case "continue":
    case "break": return undefined;
    case "let": return affixes;
    case "set": return affixes.filter(({ of }) => of !== st.name);
    // Its rounds can set any `let` local, and leave it at any statement.
    case "each":
    case "count": return affixes.filter(({ of }) => locals.get(of)?.by !== "let");
    case "if": return afterEither([afterAll(st.yes, [...affixes, ...affixesTold(st.cond, true)], locals), afterAll(st.no, [...affixes, ...affixesTold(st.cond, false)], locals)]);
    case "branch": return afterEither([...st.arms.map((arm) => arm.body), st.otherwise].map((body) => afterAll(body, affixes, locals)));
  }
};

/** {@link afterOne}, of statements in order. */
const afterAll = (stmts: readonly Stmt[], affixes: readonly Affix[], locals: Scope["locals"]): readonly Affix[] | undefined =>
  stmts.reduce<readonly Affix[] | undefined>((known, st) => known && afterOne(st, known, locals), affixes);

/** What is known of the ends of string variables once `stmts` have run from `before`. */
export const affixesAfter = (stmts: readonly Stmt[], before: Scope): readonly Affix[] => afterAll(stmts, before.affixes, before.locals) ?? [];
