/**
 * Bend terms read from text, and the rewrite of a goal with a known fact. Bend's checker decides
 * whether a rewrite holds; this module only finds where a fact applies and writes the step.
 *
 * Matching is by shape, and Bend prints a goal with its defs unfolded: `Nat.is_gt(a, a)` prints as
 * `Cmp.is_gt(Nat.cmp(a, a))`. A lemma applies to a printed goal when its sides are in that form too.
 *
 * Pure: the caller runs Bend and writes the files.
 *
 * @module
 */
import { scanBend } from "./bend-source.ts";
import { oncePer, oncePerText } from "./remember.ts";

/** A Bend term as the checker prints it. */
export type Term =
  | { readonly t: "var"; readonly name: string }
  | { readonly t: "call"; readonly fn: string; readonly args: readonly Term[] }
  /** The empty list is `Nil` with no arguments. */
  | { readonly t: "ctor"; readonly ctor: string; readonly args: readonly Term[] }
  /** A number, text or quantity (`&2`) literal, or a type with arguments (`List<&2, T.Job>`), as written. */
  | { readonly t: "lit"; readonly text: string }
  /** `<n>n+<rest>`: `rest` plus `n`. */
  | { readonly t: "succ"; readonly n: number; readonly rest: Term }
  /** `head <> tail`. */
  | { readonly t: "cons"; readonly head: Term; readonly tail: Term };

/** A fact usable as a rewrite: for every value of `params`, `lhs` equals `rhs` (of Bend type `type`). `name` is how a proof refers to it, e.g. `N.Nat.lemma.gt_self`. */
export type Lemma = { readonly name: string; readonly params: readonly string[]; readonly lhs: Term; readonly rhs: Term; readonly type: string };

const NIL = { t: "ctor", ctor: "Nil", args: [] } satisfies Term;

/** A pair; `(a, b, c)` is `a` and the pair `(b, c)`. */
const tuple = (first: Term, rest: Term): Term => ({ t: "ctor", ctor: "Tuple", args: [first, rest] });

/** The mark for a rewritten place in a `%` step's goal. */
export const HOLE: Term = { t: "var", name: "_" };

// --- reading -------------------------------------------------------------------

/** One token: a string, a character, `<n>n+`, a number, a quantity, a name, `<>`, `==`, or any other single character. Bend prints a sign only before an `F32`. */
const TOKEN = /-(?:inf\b|\d+\.\d+(?:e[+-]?\d+)?)|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)+'|\d+n\+|\d+n\b|\d+(?:\.\d+)?(?:e[+-]?\d+)?|&\d|[A-Za-z_]\w*(?:\.\w+)*|<>|==|\S/g;
/** A lone quote, `&` or `-` is a stray character, not the start of a literal. */
const LITERAL = /^(?:["'&-].|\d)/s;
const NAME = /^[A-Za-z_]/;
const SUCC = /^(\d+)n\+$/;

/** Reads terms off the front of a text, one after another. */
class TermReader {
  readonly #tokens: readonly RegExpExecArray[];
  #at = 0;

  constructor(text: string) {
    this.#tokens = [...text.matchAll(TOKEN)];
  }

  /** The tokens not read yet. */
  get rest(): readonly RegExpExecArray[] {
    return this.#tokens.slice(this.#at);
  }

  get isDone(): boolean {
    return this.#at === this.#tokens.length;
  }

  /** Step over the next token when it is `token`. */
  skip(token: string): boolean {
    const found = this.#tokens[this.#at]?.[0] === token;
    if (found) this.#at++;
    return found;
  }

  term(): Term | undefined {
    const head = this.#atom();
    if (!head || !this.skip("<>")) return head;
    const tail = this.term();
    return tail && { t: "cons", head, tail };
  }

  #atom(): Term | undefined {
    if (this.skip("(")) {
      const items = this.#list(")") ?? [];
      const last = items.at(-1);
      return last && items.slice(0, -1).reduceRight((rest, first) => tuple(first, rest), last);
    }
    if (this.skip("[")) return this.#list("]")?.reduceRight<Term>((tail, head) => ({ t: "cons", head, tail }), NIL);
    const token = this.#tokens[this.#at++]?.[0] ?? "";
    const n = SUCC.exec(token)?.[1];
    if (n !== undefined) {
      const rest = this.term();
      return rest && plus(Number(n), rest);
    }
    if (LITERAL.test(token)) return { t: "lit", text: token };
    return NAME.test(token) ? this.#named(token) : undefined;
  }

  /** What `name` starts: a call, a constructor, a type with arguments, or a variable. */
  #named(name: string): Term | undefined {
    if (this.skip("(")) {
      const args = this.#list(")");
      return args && { t: "call", fn: name, args };
    }
    if (this.skip("{")) {
      const args = this.#list("}");
      return args && { t: "ctor", ctor: name, args };
    }
    if (this.skip("<")) {
      const args = this.#list(">");
      return args && { t: "lit", text: `${name}<${args.map(showTerm).join(", ")}>` };
    }
    return { t: "var", name };
  }

  /** Comma-separated terms up to `close`. */
  #list(close: string): readonly Term[] | undefined {
    const terms: Term[] = [];
    if (this.skip(close)) return terms;
    do {
      const next = this.term();
      if (!next) return undefined;
      terms.push(next);
    } while (this.skip(","));
    return this.skip(close) ? terms : undefined;
  }
}

/**
 * A term from Bend's text, or undefined when the text is something this reader doesn't cover: a lambda, an operator, or a function type.
 * The same text gives the same term object, so what is kept of a term is kept of a goal that is read again.
 */
export const readTerm = oncePerText((text): Term | undefined => {
  const reader = new TermReader(text);
  const term = reader.term();
  return reader.isDone ? term : undefined;
});

// --- writing -------------------------------------------------------------------

/** The items of a list that ends in `Nil`, or undefined when its end is another term. */
function itemsOf(x: Term): readonly Term[] | undefined {
  const items: Term[] = [];
  let tail = x;
  for (; tail.t === "cons"; tail = tail.tail) items.push(tail.head);
  return tail.t === "ctor" && tail.ctor === NIL.ctor && tail.args.length === 0 ? items : undefined;
}

/** The items of a tuple, whose last is no tuple itself; `x` alone where it is no tuple. */
function placesOf(x: Term): readonly Term[] {
  const [first, rest] = x.t === "ctor" && x.ctor === "Tuple" && x.args.length === 2 ? x.args : [];
  return first && rest ? [first, ...placesOf(rest)] : [x];
}

/** A term as Bend text; `readTerm(showTerm(x))` gives `x` back. */
export const showTerm = oncePer((x: Term): string => {
  const items = itemsOf(x);
  if (items) return `[${items.map(showTerm).join(", ")}]`;
  const places = placesOf(x);
  if (places.length > 1) return `(${places.map(showTerm).join(", ")})`;
  switch (x.t) {
    case "succ": return `${x.n}n+${showTerm(x.rest)}`;
    case "cons": {
      const head = showTerm(x.head);
      const open = x.head.t === "succ" || (x.head.t === "cons" && !itemsOf(x.head));
      return `${open ? `(${head})` : head} <> ${showTerm(x.tail)}`;
    }
    case "call": return `${x.fn}(${x.args.map(showTerm).join(", ")})`;
    case "ctor": return `${x.ctor}{${x.args.map(showTerm).join(", ")}}`;
    case "var": return x.name;
    case "lit": return x.text;
  }
});

// --- rewriting -----------------------------------------------------------------

/** The value of a `Nat` literal; undefined for any other term. */
export const natOf = (x: Term): number | undefined => (x.t === "lit" && /^\d+n$/.test(x.text) ? Number.parseInt(x.text, 10) : undefined);

/** `x` plus `n`, as one literal or one `succ`. */
function plus(n: number, x: Term): Term {
  if (x.t === "succ") return plus(n + x.n, x.rest);
  const nat = natOf(x);
  if (nat !== undefined) return { t: "lit", text: `${nat + n}n` };
  return n === 0 ? x : { t: "succ", n, rest: x };
}

/** `x` less `n`, or undefined when `x` isn't known to be that large. */
function minus(n: number, x: Term): Term | undefined {
  if (n === 0) return x;
  if (x.t === "succ") return x.n > n ? plus(x.n - n, x.rest) : minus(n - x.n, x.rest);
  const nat = natOf(x);
  return nat !== undefined && nat >= n ? { t: "lit", text: `${nat - n}n` } : undefined;
}

/** The terms right inside `x`, left to right. */
export function childrenOf(x: Term): readonly Term[] {
  switch (x.t) {
    case "call":
    case "ctor": return x.args;
    case "succ": return [x.rest];
    case "cons": return [x.head, x.tail];
    case "var":
    case "lit": return [];
  }
}

/** `x` with `children` in place of its own, which there are as many of. */
function withChildren(x: Term, children: readonly Term[]): Term {
  const [first, second] = children;
  switch (x.t) {
    case "call":
    case "ctor": return { ...x, args: children };
    case "succ": return plus(x.n, first ?? x.rest);
    case "cons": return { t: "cons", head: first ?? x.head, tail: second ?? x.tail };
    case "var":
    case "lit": return x;
  }
}

/** `x` with each child put through `change`; `x` itself where that changes none. */
function mapChildren(x: Term, change: (child: Term) => Term): Term {
  const before = childrenOf(x);
  let after: Term[] | undefined;
  for (const [i, child] of before.entries()) {
    const changed = change(child);
    if (changed !== child) (after ??= [...before])[i] = changed;
  }
  return after ? withChildren(x, after) : x;
}

// --- comparing -----------------------------------------------------------------

/** Whether `a` and `b` have the same name, kind and number of children, whatever those are. */
export function sameHead(a: Term, b: Term): boolean {
  switch (a.t) {
    case "call": return b.t === "call" && a.fn === b.fn && a.args.length === b.args.length;
    case "ctor": return b.t === "ctor" && a.ctor === b.ctor && a.args.length === b.args.length;
    case "succ": return b.t === "succ" && a.n === b.n;
    case "cons": return b.t === "cons";
    case "var": return b.t === "var" && a.name === b.name;
    case "lit": return b.t === "lit" && a.text === b.text;
  }
}

/** `hash` with `text` mixed in (FNV-1a). */
function mixText(hash: number, text: string): number {
  let mixed = hash;
  for (let i = 0; i < text.length; i++) mixed = Math.imul(mixed ^ text.charCodeAt(i), 0x01000193);
  return mixed;
}

/** A number that is equal for heads {@link sameHead} says are the same. */
function hashOfHead(x: Term): number {
  switch (x.t) {
    case "call": return mixText(x.args.length + 1, x.fn);
    case "ctor": return mixText(x.args.length + 101, x.ctor);
    case "succ": return Math.imul(x.n + 201, 0x9e3779b1);
    case "cons": return 0x3c6ef372;
    case "var": return mixText(301, x.name);
    case "lit": return mixText(401, x.text);
  }
}

/** The bit a head has in a set of heads. Two heads may share one, so a set says for sure only that a head isn't there. */
const bitOf = (hash: number): number => 1 << (((hash >>> 16) ^ hash) & 31);

/** What tells terms apart without a walk of them: a number that is equal for equal terms, and the set of the heads in one, as {@link bitOf} has them. */
const printOf = oncePer((x: Term): { readonly hash: number; readonly heads: number } => {
  let hash = hashOfHead(x);
  let heads = bitOf(hash);
  for (const child of childrenOf(x)) {
    const inside = printOf(child);
    hash = Math.imul(hash ^ inside.hash, 0x01000193) + 0x1b873593;
    heads |= inside.heads;
  }
  return { hash, heads };
});

/** Whether `a` and `b` are the same term. */
export function sameTerm(a: Term, b: Term): boolean {
  if (a === b) return true;
  if (printOf(a).hash !== printOf(b).hash || !sameHead(a, b)) return false;
  const others = childrenOf(b);
  return childrenOf(a).every((child, i) => sameTerm(child, others[i]!));
}

/** Whether `x` may have every head of `heads` in it; false only where it lacks one. */
const mayHave = (x: Term, heads: number): boolean => (printOf(x).heads & heads) === heads;

/** The heads a term has wherever `pattern` fits a place in it, as a set: all but its parameters, and `<n>n+`, which fits a larger number too. */
function headsNeeded(pattern: Term, params: ReadonlySet<string>): number {
  if (pattern.t === "var" && params.has(pattern.name)) return 0;
  const own = pattern.t === "succ" ? 0 : bitOf(hashOfHead(pattern));
  return childrenOf(pattern).reduce((heads, child) => heads | headsNeeded(child, params), own);
}

/** Whether `x` is `pattern` for some value of `params`; `bound` collects those values. */
function matches(pattern: Term, x: Term, params: ReadonlySet<string>, bound: Map<string, Term>): boolean {
  if (pattern.t === "var" && params.has(pattern.name)) {
    const value = bound.get(pattern.name);
    if (value) return sameTerm(value, x);
    bound.set(pattern.name, x);
    return true;
  }
  if (pattern.t === "succ") {
    const rest = minus(pattern.n, x);
    return rest !== undefined && matches(pattern.rest, rest, params, bound);
  }
  if (!sameHead(pattern, x)) return false;
  const children = childrenOf(x);
  return childrenOf(pattern).every((p, i) => matches(p, children[i]!, params, bound));
}

/** The values `names` have where `x` is `pattern`, with those `known` has; undefined where `x` isn't it for any such values. */
export function fitted(pattern: Term, x: Term, names: ReadonlySet<string>, known: ReadonlyMap<string, Term>): ReadonlyMap<string, Term> | undefined {
  const values = new Map(known);
  return matches(pattern, x, names, values) ? values : undefined;
}

/** `x` with each bound variable replaced by its value. */
export const substitute = (x: Term, bound: ReadonlyMap<string, Term>): Term =>
  x.t === "var" ? (bound.get(x.name) ?? x) : mapChildren(x, (child) => substitute(child, bound));

/** `x` with `to` at every place `from` is; `x` itself where that is nowhere. */
export function replaceTerm(x: Term, from: Term, to: Term): Term {
  if (!mayHave(x, printOf(from).heads)) return x;
  return sameTerm(x, from) ? to : mapChildren(x, (child) => replaceTerm(child, from, to));
}

/** Bend type text with the value of each name in `values` in its place. */
export const withValues = (type: string, values: ReadonlyMap<string, Term | undefined>): string =>
  type.replace(/[A-Za-z_]\w*(?:\.\w+)*/g, (name) => {
    const value = values.get(name);
    return value ? showTerm(value) : name;
  });

/** An equality still to prove: `lhs` equals `rhs`, of Bend type `type`. */
export type Goal = { readonly lhs: Term; readonly rhs: Term; readonly type: string };

/** One side of a {@link Goal}. */
export type Side = "lhs" | "rhs";

/** What a rewrite looks for: a left side, over parameters. */
type Pattern = Pick<Lemma, "params" | "lhs">;

/**
 * What there is to know of a pattern before it is looked for. `isUsable` is false for one whose left side is a lone parameter or lacks one of its parameters:
 * that fits anywhere, or says nothing of the missing value.
 */
const factsOf = oncePer(({ params, lhs }: Pattern) => {
  const names = new Set(params);
  const bound = new Map<string, Term>();
  // A pattern fits itself, and that binds each parameter it has.
  matches(lhs, lhs, names, bound);
  return { names, heads: headsNeeded(lhs, names), isUsable: !(lhs.t === "var" && names.has(lhs.name)) && bound.size === names.size };
});

/** A place in a term a pattern fits: the values its parameters have there, what is said of it, and the whole term with another in its place. */
type Place<Said> = { readonly values: ReadonlyMap<string, Term>; readonly said: Said; readonly put: (y: Term) => Term };

/** The first place in `x` that `pattern` fits and `say` says something of, outermost first and left to right. */
function placeOf<Said>(pattern: Pattern, x: Term, say: (at: Term, values: ReadonlyMap<string, Term>) => Said | undefined): Place<Said> | undefined {
  const { names, heads, isUsable } = factsOf(pattern);
  const { lhs } = pattern;
  const inside = (at: Term): Place<Said> | undefined => {
    if (!mayHave(at, heads)) return undefined;
    if (lhs.t === "succ" || sameHead(lhs, at)) {
      const values = new Map<string, Term>();
      const said = matches(lhs, at, names, values) ? say(at, values) : undefined;
      if (said !== undefined) return { values, said, put: (y) => y };
    }
    const children = childrenOf(at);
    for (const [i, child] of children.entries()) {
      const place = inside(child);
      if (place) return { ...place, put: (y) => withChildren(at, children.with(i, place.put(y))) };
    }
    return undefined;
  };
  return isUsable ? inside(x) : undefined;
}

/** The value each parameter of `pattern` has at the first place in `x` it fits, in the order of the parameters; undefined where it fits nowhere. */
export function valuesAt(pattern: Pattern, x: Term): ReadonlyMap<string, Term> | undefined {
  const values = placeOf(pattern, x, () => true)?.values;
  return values && new Map(pattern.params.map((name) => [name, values.get(name)!]));
}

/** The heads each of a list of lemmas needs a term to have. */
const headsOfEach = oncePer((lemmas: readonly Lemma[]) => lemmas.map((lemma) => factsOf(lemma).heads));

/** Those of `lemmas` that may rewrite one of `sides` of `goal`, in order: every head of the left side is there. The one place to ask before trying each. */
export function lemmasFor(lemmas: readonly Lemma[], goal: Goal, sides: readonly Side[]): readonly Lemma[] {
  const needed = headsOfEach(lemmas);
  const there = sides.map((side) => goal[side]);
  return lemmas.filter((_, i) => there.some((x) => mayHave(x, needed[i]!)));
}

/** Where a lemma rewrites a term, by the lemma and then the term: the first place its left side is that the rewrite would change, with the terms there before and after. */
const rewritesBy = oncePer((lemma: Lemma) => oncePer((x: Term) => placeOf(lemma, x, (at, values) => {
  const to = substitute(lemma.rhs, values);
  return sameTerm(at, to) ? undefined : { at, to };
})));

/** A goal after one rewrite, and the proof line that makes it, written when it is read. */
export type Rewrite = { readonly line: string; readonly goal: Goal };

/**
 * One rewrite of one `side` of `goal` with `lemma`, at the first place the lemma's left side occurs there.
 * Undefined when it occurs nowhere. A place the rewrite would leave as it is doesn't count, nor does a lemma whose left side
 * is a lone parameter or lacks one of its parameters.
 */
export function rewriteWith(lemma: Lemma, goal: Goal, side: Side): Rewrite | undefined {
  const place = rewritesBy(lemma)(goal[side]);
  if (!place) return undefined;
  const { values, said: { at, to }, put } = place;
  const written = (): string => {
      // `%e : P` with `e : {a == b : T}` turns a goal `P[b]` into `P[a]`, so the lemma is used right to left.
      const fact = `${lemma.name}(${lemma.params.map((name) => showTerm(values.get(name)!)).join(", ")})`;
      const { lhs, rhs, type }: Goal = { ...goal, [side]: put(HOLE) };
      return `%Equal.sym(${withValues(lemma.type, values)}, ${showTerm(at)}, ${showTerm(to)}, ${fact}) : {${showTerm(lhs)} == ${showTerm(rhs)} : ${type}}`;
  };
  let line: string | undefined;
  return { goal: { ...goal, [side]: put(to) }, get line() { return (line ??= written()); } };
}

// --- lemmas --------------------------------------------------------------------

/** One `for` line of a law, at the start of what is left of its body. `where` makes the variable a pair, so it isn't one. */
const FOR = /^\s*for[ \t]+[+-]?([A-Za-z_]\w*)[ \t]*:(?![^\n]*\bwhere\b)[^\n]*\n/;

/** `{lhs == rhs : type}` and nothing after it, or undefined. */
function readEquality(claim: string): Pick<Lemma, "lhs" | "rhs" | "type"> | undefined {
  const reader = new TermReader(claim);
  const lhs = reader.skip("{") ? reader.term() : undefined;
  const rhs = reader.skip("==") ? reader.term() : undefined;
  if (!lhs || !rhs || !reader.skip(":")) return undefined;
  const { rest } = reader;
  let depth = 1;
  const close = rest.findIndex(([token]) => (depth += "([{".includes(token) ? 1 : ")]}".includes(token) ? -1 : 0) === 0);
  if (close < 1 || close !== rest.length - 1) return undefined;
  return { lhs, rhs, type: claim.slice(rest[0]!.index, rest[close]!.index).trim().replace(/\s*\n\s*/g, " ") };
}

/** One `@a:Nat -> ` of a printed statement: a parameter and its type. */
const FORALL = /^@[+-]?([A-Za-z_]\w*):[^{}@]*? -> (?=[@{])/;

/** The parameters of a printed statement, and the equality it is of them; undefined when it is another thing. */
const readStatement = oncePerText((statement): Omit<Lemma, "name"> | undefined => {
  const params: string[] = [];
  let claim = statement;
  for (let param = FORALL.exec(claim); param; param = FORALL.exec(claim)) {
    params.push(param[1]!);
    claim = claim.slice(param[0].length);
  }
  const equality = readEquality(claim);
  return equality && { params, ...equality };
});

/** The lemmas {@link printedLemma} has read of each statement, by name: the same one each time, so what is kept of a lemma is kept. */
const lemmasSaying = oncePer((_statement: Omit<Lemma, "name">) => new Map<string, Lemma>());

/**
 * The lemma `name` from its statement as Bend prints it, e.g. `@+a:Nat -> {Cmp.is_gt(Nat.cmp(a, a)) == False{} : Bool}`: its sides
 * are unfolded the way a printed goal is. Undefined when the statement isn't an equality over plain parameters.
 */
export function printedLemma(name: string, statement: string): Lemma | undefined {
  const read = readStatement(statement);
  if (!read) return undefined;
  const lemmas = lemmasSaying(read);
  const lemma = lemmas.get(name) ?? { name, ...read };
  lemmas.set(name, lemma);
  return lemma;
}

/** What the name of a law meant as a rewrite holds, as in `Nat.lemma.gt_self`. A lemma file's other laws are steps for its own proofs. */
const LEMMA_PART = ".lemma.";

/**
 * The lemmas of a Bend file: its laws with a `.lemma.` part in their name, each named `<alias>.<law name>`. One that isn't an equality
 * over `for` variables is left out. The sides are as the file writes them, its own import aliases included.
 */
export function lemmasOf(source: string, alias: string): readonly Lemma[] {
  return scanBend(source).flatMap((item): Lemma[] => {
    if (item.kind !== "law" || !item.name.includes(LEMMA_PART)) return [];
    const params: string[] = [];
    let claim = item.body;
    for (let line = FOR.exec(claim); line; line = FOR.exec(claim)) {
      params.push(line[1]!);
      claim = claim.slice(line[0].length);
    }
    const equality = readEquality(claim);
    return equality ? [{ name: `${alias}.${item.name}`, params, ...equality }] : [];
  });
}
