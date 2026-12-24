/**
 * What Bend prints is made of: a goal's terms, where its two sides differ, and a def's type.
 *
 * @module
 */
import { childrenOf, readTerm, sameHead, sameTerm, showTerm, withValues, type Term } from "../bend-read.ts";
import type { Param } from "../bend-term.ts";
import { TRANSLATION_ALIASES } from "../bend-libraries.ts";
import { oncePer, oncePerText } from "../remember.ts";

export type Call = Extract<Term, { t: "call" }>;

/** `x` and every term in it, outermost first and left to right. */
export const termsIn = oncePer((x: Term): readonly Term[] => {
  const terms: Term[] = [];
  const add = (at: Term): void => {
    terms.push(at);
    for (const child of childrenOf(at)) add(child);
  };
  add(x);
  return terms;
});

/** What the laws of nat.bend are named under, as a proof names them. */
export const NAT_LAWS = `${TRANSLATION_ALIASES.lemmas}.Nat`;

/** The names in `x` that stand alone: its variables, and the types it passes to a def, as in `List.append(&2, T.Card, xs, ys)`. */
export const namesIn = oncePer((x: Term): ReadonlySet<string> => new Set(termsIn(x).flatMap((at) => (at.t === "var" ? [at.name] : []))));

/** What `settle` says of each place `a` and `b` differ, outermost first; undefined when they differ at a place it says nothing of. */
export function differencesBetween<Said>(a: Term, b: Term, settle: (a: Term, b: Term) => Said | undefined): readonly Said[] | undefined {
  if (sameTerm(a, b)) return [];
  const said = settle(a, b);
  if (said !== undefined) return [said];
  if (!sameHead(a, b)) return undefined;
  const others = childrenOf(b);
  const inside = childrenOf(a).map((x, i) => differencesBetween(x, others[i]!, settle));
  return inside.every((places) => places !== undefined) ? inside.flat() : undefined;
}

/** How Bend prints the empty string. */
export const EMPTY_STRING = '""';

/** Base's defs on a Bool, by what each computes. Each matches its first argument. */
export const BOOL_DEFS: ReadonlyMap<string, (first: boolean, second: boolean) => boolean> = new Map([
  ["Bool.and", (first, second) => first && second],
  ["Bool.or", (first, second) => first || second],
  ["Bool.not", (first) => !first],
]);

/** Whether `x` calls a translated def. */
export const isTranslated = ({ fn }: Call): boolean => fn.startsWith(`${TRANSLATION_ALIASES.module}.`);

/** A def's parameters and result type. */
export type Signature = { readonly params: readonly Param[]; readonly ret: string };

/** One parameter of a printed type: `@events:List<&2, T.Event>`. */
const PRINTED_PARAM = /^@[+-]?(\w+):(.*)$/s;

/** What a printed type is cut at to find the arrows that are its own: each arrow and bracket, and whatever may hold or look like one. */
const PIECE = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)+'|<&>|<>|=>| -> |[([{<]|[)\]}>])/;
const OPENS: ReadonlySet<string> = new Set("([{<");
const CLOSES: ReadonlySet<string> = new Set(")]}>");

/** A def's or a law's signature from its type as Bend prints it, `@a:A -> @f:(@_:B -> C) -> D`; undefined for any other text. */
export const readSignature = oncePerText((type): Signature | undefined => {
  const parts = [""];
  let depth = 0;
  for (const piece of type.split(PIECE)) {
    depth += OPENS.has(piece) ? 1 : CLOSES.has(piece) ? -1 : 0;
    if (piece === " -> " && depth === 0) parts.push("");
    else parts.push(parts.pop() + piece);
  }
  const ret = parts.pop() ?? "";
  const params = parts.flatMap((part): Param[] => {
    const [, name, of] = PRINTED_PARAM.exec(part) ?? [];
    return name !== undefined && of !== undefined ? [{ name, type: of }] : [];
  });
  return params.length === parts.length ? { params, ret } : undefined;
});

/** The type of a def, a law or a term over the variables in `scope`, as Bend prints it; undefined when Bend prints none. */
export type PrintedType = (term: string, scope?: readonly Param[]) => Promise<string | undefined>;

/** The Bend type of what a call over the variables in `scope` gives, by its def's type; undefined for one short of arguments, which is a function. */
export async function resultOf(call: Call, scope: readonly Param[], printedType: PrintedType): Promise<string | undefined> {
  const { fn, args } = call;
  const signature = readSignature((await printedType(fn)) ?? "");
  if (signature?.params.length !== args.length) return undefined;
  const given = new Map(signature.params.map((p, i) => [p.name, args[i]]));
  // Base's defs name the types they are over as parameters: `List.get(&2, T.Job, xs, i)` gives a `Maybe<a, A>`.
  const gives = withValues(signature.ret, given);
  // The def that walks a declared type gives another type at each step, which Bend computes: `P.matches.out_condition(0n)` is `Bool`.
  return readTerm(gives)?.t === "call" ? ((await printedType(showTerm(call), scope)) ?? gives) : gives;
}
