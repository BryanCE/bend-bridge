/**
 * Splits on stuck variables: what a refused goal waits on, and the split that lets it compute further.
 *
 * @module
 */
import type { Refusal } from "../bend-failure.ts";
import { natOf, printedLemma, readTerm, type Term } from "../bend-read.ts";
import { TRANSLATION_ALIASES } from "../emit-translation.ts";
import type { Arm, Opening } from "./candidate.ts";
import { ofList, type Pattern, type PatternsOf } from "./shapes.ts";
import { BOOL_DEFS, helperDef, termsIn, type Call } from "./terms.ts";

/** The most splits one arm may have below its shape's, each on a variable its goal or a condition waits on. Opening a type with one constructor isn't counted. */
const MAX_OPENINGS = 3;

/** The lifted defs that match their first argument. */
const MATCHES_FIRST = helperDef("if", "pick", "is", "on", "when", "cases");

/** Base's defs on an optional, or on a list it reads by position, that a translated value calls. Each takes a quantity and a type, then the value it matches. */
const MATCHES_THIRD: ReadonlySet<string> = new Set(["Maybe.default", "Maybe.or", "List.get", "List.drop", "List.take"]);

/** Whether `x` calls a translated def. */
export const isTranslated = ({ fn }: Call): boolean => fn.startsWith(`${TRANSLATION_ALIASES.module}.`);

/** The list `x` is the length of; undefined for any other term. */
const measured = (x: Term): Term | undefined => (x.t === "call" && x.fn === "List.length" ? x.args[2] : undefined);

/**
 * The arguments a call Bend can't compute may be waiting on. Nothing printed says which one any other translated def matches, so each of its may be.
 * A length waits on its list only where a number written out is compared with it, as in `xs.length === 0`: an item more says nothing of it elsewhere.
 */
export function awaited(call: Call): readonly Term[] {
  const { fn, args } = call;
  if (MATCHES_FIRST.test(fn) || BOOL_DEFS.has(fn)) return args.slice(0, 1);
  if (MATCHES_THIRD.has(fn)) return args.slice(2, 3);
  if (fn === "Nat.cmp") return args.some((arg) => natOf(arg) !== undefined) ? args.flatMap((arg) => measured(arg) ?? []) : [];
  return isTranslated(call) ? args : [];
}

/**
 * Whether `by`, which waits on a value, computes further once that is split into `patterns`. A translated def that matches a list goes over all of it, so a
 * split leaves it waiting on the rest: only induction gets anywhere there.
 */
export const getsFurther = (by: Call, patterns: readonly Pattern[]): boolean => !(ofList(patterns) && isTranslated(by));

/** The value inside a present optional, which a def that matches the optional matches next; any other term is itself. */
const present = (x: Term): Term => (x.t === "ctor" && x.ctor === "Some" ? x.args[0] ?? x : x);

/** A variable a refused goal may be waiting on, and the call that waits. */
type Waited = { readonly name: string; readonly by: Call };

/**
 * The variables a refused goal may be waiting on, in the order they appear in the expected side, then the observed, then in each of the
 * law's conditions: `{account_suspended == False{}}` computes no further, but a condition may, and be false or say what the goal needs.
 */
function* waitsOn({ expected, observed, context }: Refusal): Generator<Waited> {
  const conditions = context.map(({ name, type }) => printedLemma(name, type)?.lhs);
  for (const side of [readTerm(expected), readTerm(observed), ...conditions]) {
    for (const at of side ? termsIn(side) : []) {
      if (at.t !== "call") continue;
      for (const arg of awaited(at).map(present)) if (arg.t === "var") yield { name: arg.name, by: at };
    }
  }
}

/** The split of the first variable `goal`, refused in `arm`, waits on, where `choices` splits its type; undefined when there is none, or the arm has no more. */
export function openingFor(arm: Arm, goal: Refusal | undefined, choices: PatternsOf): Opening | undefined {
  if (!goal || arm.openings === MAX_OPENINGS) return undefined;
  const types = new Map(goal.context.map((c) => [c.name, c.type]));
  for (const { name, by } of waitsOn(goal)) {
    const patterns = choices(types.get(name) ?? "");
    const origin = arm.origins.get(name);
    if (patterns && getsFurther(by, patterns) && origin && !arm.matched.has(name)) return { on: name, patterns, ...origin, under: arm.matched };
  }
  return undefined;
}
