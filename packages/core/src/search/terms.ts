/**
 * What Bend prints is made of: a goal's terms, where its two sides differ, the defs bend-bridge lifted out of a translated function, and a def's type.
 *
 * @module
 */
import { childrenOf, printedLemma, readTerm, sameHead, sameTerm, showTerm, withValues, type Term } from "../bend-read.ts";
import type { Param } from "../bend-term.ts";
import { TRANSLATION_ALIASES } from "../emit-translation.ts";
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

/** Base's defs on a Bool, by what each computes. Each matches its first argument. */
export const BOOL_DEFS: ReadonlyMap<string, (first: boolean, second: boolean) => boolean> = new Map([
  ["Bool.and", (first, second) => first && second],
  ["Bool.or", (first, second) => first || second],
  ["Bool.not", (first) => !first],
]);

/** Whether `x` calls a translated def. */
export const isTranslated = ({ fn }: Call): boolean => fn.startsWith(`${TRANSLATION_ALIASES.module}.`);

/** The name of a def lifted out of a translated function for one of `roles`, as `lowerFunctions` names it: `P.f.<role>_x`. */
export function helperDef(...roles: readonly string[]): RegExp {
  return new RegExp(`^${TRANSLATION_ALIASES.module}\\.\\w+(?:\\.\\w+)*\\.(?:${roles.join("|")})_\\w+$`);
}

/** A def's parameters and result type. */
export type Signature = { readonly params: readonly Param[]; readonly ret: string };

/** One parameter of a printed type: `@events:List<&2, T.Event>`. */
const PRINTED_PARAM = /^@[+-]?(\w+):(.*)$/s;

/** A def's or a law's signature from its type as Bend prints it, `@a:A -> @f:(@_:B -> C) -> D`; undefined for any other text. */
export const readSignature = oncePerText((type): Signature | undefined => {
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
});

/** The type of a def, or of a proof, as Bend prints it, once it has; undefined when Bend prints none. */
export type PrintedType = (fn: string) => Promise<string | undefined>;

/** What the type `type` computes to: Bend prints the two sides of an equality computed. `type` itself where Bend prints none, as when it has a variable of one arm. */
async function computedType(type: string, printedType: PrintedType): Promise<string> {
  const equal = printedLemma(type, (await printedType(`Equal.sym(Type, ${type}, ${type}, {==})`)) ?? "");
  return equal ? showTerm(equal.lhs) : type;
}

/** The Bend type of what a call gives, by its def's type; undefined for one short of arguments, which is a function. */
export async function resultOf({ fn, args }: Call, printedType: PrintedType): Promise<string | undefined> {
  const signature = readSignature((await printedType(fn)) ?? "");
  if (signature?.params.length !== args.length) return undefined;
  const given = new Map(signature.params.map((p, i) => [p.name, args[i]]));
  // Base's defs name the types they are over as parameters: `List.get(&2, T.Job, xs, i)` gives a `Maybe<a, A>`.
  const gives = withValues(signature.ret, given);
  // The def that walks a declared type gives another type at each step: `P.matches.out_condition(0n)` is `Bool`.
  return readTerm(gives)?.t === "call" ? computedType(gives, printedType) : gives;
}
