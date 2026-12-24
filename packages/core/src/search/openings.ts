/**
 * Splits on stuck variables: what a refused goal waits on, and the split that lets it compute further.
 *
 * @module
 */
import type { Refusal } from "../bend-failure.ts";
import { natOf, printedLemma, readTerm, type Term } from "../bend-read.ts";
import type { DefRole } from "../bend-term.ts";
import type { Arm, Opening } from "./candidate.ts";
import type { Roles } from "./input.ts";
import { ofList, ofString, type Pattern, type PatternsOf, type Ways } from "./shapes.ts";
import { BOOL_DEFS, EMPTY_STRING, isTranslated, namesIn, termsIn, type Call } from "./terms.ts";

/** The most splits one arm may have below its shape's, each on a variable its goal or a condition waits on. Opening a type with one constructor isn't counted. */
const MAX_OPENINGS = 3;

/** The roles of the defs that match their first argument. */
const MATCHES_FIRST: ReadonlySet<DefRole | undefined> = new Set(["if", "pick", "is", "on", "when", "cases"]);

/** Base's defs on an optional, or on a list it reads by position, that a translated value calls. Each takes a quantity and a type, then the value it matches. */
const MATCHES_THIRD: ReadonlySet<string> = new Set(["Maybe.default", "Maybe.or", "List.get", "List.drop", "List.take"]);

/** The list `x` is the length of; undefined for any other term. */
const measured = (x: Term): Term | undefined => (x.t === "call" && x.fn === "List.length" ? x.args[2] : undefined);

/** Whether `x` is the empty string, written out. */
const isEmptyString = (x: Term): boolean => x.t === "lit" && x.text === EMPTY_STRING;

/**
 * The arguments a call Bend can't compute may be waiting on. Nothing printed says which one any other translated def matches, so each of its may be.
 * A length waits on its list only where a number written out is compared with it, as in `xs.length === 0`: an item more says nothing of it elsewhere. Nor does a string wait on its first character but where it is compared with the empty one.
 */
export function awaited(call: Call, roles: Roles): readonly Term[] {
  const { fn, args } = call;
  if (MATCHES_FIRST.has(roles.get(fn)) || BOOL_DEFS.has(fn)) return args.slice(0, 1);
  if (MATCHES_THIRD.has(fn)) return args.slice(2, 3);
  if (fn === "Nat.cmp") return args.some((arg) => natOf(arg) !== undefined) ? args.flatMap((arg) => measured(arg) ?? []) : [];
  if (fn === "String.eq") return args.some(isEmptyString) ? args : [];
  return isTranslated(call) ? args : [];
}

/**
 * Whether `by`, which waits on a value, computes further once that is split into `patterns`. A translated def that matches a list goes over all of it, so a
 * split leaves it waiting on the rest: only induction gets anywhere there. A string is split only for whether it is empty.
 */
export const getsFurther = (by: Call, patterns: readonly Pattern[]): boolean => (ofString(patterns) ? by.fn === "String.eq" : !(ofList(patterns) && isTranslated(by)));

/** The value inside a present optional, which a def that matches the optional matches next; any other term is itself. */
const present = (x: Term): Term => (x.t === "ctor" && x.ctor === "Some" ? x.args[0] ?? x : x);

/** A variable a refused goal may be waiting on, and the call that waits. */
type Waited = { readonly name: string; readonly by: Call };

/** The variables that `terms` may be waiting on, in the order they appear. */
function* waitsOn(terms: readonly (Term | undefined)[], roles: Roles): Generator<Waited> {
  for (const term of terms) {
    for (const at of term ? termsIn(term) : []) {
      if (at.t !== "call") continue;
      for (const arg of awaited(at, roles).map(present)) if (arg.t === "var") yield { name: arg.name, by: at };
    }
  }
}

/** The two sides of a refused goal. */
const sidesIn = ({ expected, observed }: Refusal): readonly (Term | undefined)[] => [readTerm(expected), readTerm(observed)];

/** What the type of each variable is split into where a goal was refused, by the variable's name. */
function patternsIn({ context }: Refusal, choices: PatternsOf): (name: string) => readonly Pattern[] | undefined {
  const types = new Map(context.map((c) => [c.name, c.type]));
  return (name) => choices(types.get(name) ?? "");
}

/**
 * The split of the first variable that one of `goals`, those refused in `arm` in the order they were, waits on, where `choices` splits its type; undefined when there is none, or the arm has no more.
 * A goal waits on what its expected side does, then its observed, then each of the law's conditions: `{account_suspended == False{}}` computes no further, but a condition may, and be false or say what the goal needs.
 */
export function openingFor(arm: Arm, goals: readonly Refusal[], choices: PatternsOf, roles: Roles): Opening | undefined {
  if (arm.openings === MAX_OPENINGS) return undefined;
  for (const goal of goals) {
    const patternsOf = patternsIn(goal, choices);
    const conditions = goal.context.map(({ name, type }) => printedLemma(name, type)?.lhs);
    for (const { name, by } of waitsOn([...sidesIn(goal), ...conditions], roles)) {
      const patterns = patternsOf(name);
      const origin = arm.origins.get(name);
      // A goal about any string holds whether or not it is empty: only what a condition says of the same string may not.
      if (patterns && ofString(patterns) && !conditions.some((x) => x && namesIn(x).has(name))) continue;
      if (patterns && getsFurther(by, patterns) && origin && !arm.matched.has(name)) return { on: name, patterns, ...origin, under: arm.matched };
    }
  }
  return undefined;
}

/** The variables `goal` waits on that a translated def goes over all of, by name: a list, the rounds of a counted loop, a `Nat` it takes first, or a declared type that has fields of its own type. Only induction gets it further there. */
export function goneOver(goal: Refusal, { inductions, number }: Pick<Ways, "inductions" | "number">, roles: Roles): ReadonlySet<string> {
  const types = new Map(goal.context.map((c) => [c.name, c.type]));
  return new Set([...waitsOn(sidesIn(goal), roles)].flatMap(({ name, by }) => {
    const type = types.get(name) ?? "";
    const [first] = by.args;
    const goes = type === number ? roles.get(by.fn) === "times" && first?.t === "var" && first.name === name : isTranslated(by);
    return goes && inductions.some((way) => way(type)) ? [name] : [];
  }));
}
