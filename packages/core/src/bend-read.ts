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
import { printExpr } from "./bend-term.ts";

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

/** The mark for the rewritten place in a `%` step's goal. */
const HOLE: Term = { t: "var", name: "_" };

// --- reading -------------------------------------------------------------------

/** One token: a string, a character, `<n>n+`, a number, a quantity, a name, `<>`, `==`, or any other single character. */
const TOKEN = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)+'|\d+n\+|\d+n\b|\d+(?:\.\d+)?(?:e[+-]?\d+)?|&\d|[A-Za-z_]\w*(?:\.\w+)*|<>|==|\S/g;
/** A lone quote or `&` is a stray character, not the start of a literal. */
const LITERAL = /^(?:["'&].|\d)/s;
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
      const inner = this.term();
      return this.skip(")") ? inner : undefined;
    }
    if (this.skip("[")) return this.#list("]")?.reduceRight<Term>((tail, head) => ({ t: "cons", head, tail }), NIL);
    const token = this.#tokens[this.#at++]?.[0] ?? "";
    const n = SUCC.exec(token)?.[1];
    if (n !== undefined) {
      const rest = this.term();
      return rest && { t: "succ", n: Number(n), rest };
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

/** A term from Bend's text, or undefined when the text is something this reader doesn't cover: a lambda, a tuple, an operator, or a function type. */
export function readTerm(text: string): Term | undefined {
  const reader = new TermReader(text);
  const term = reader.term();
  return reader.rest.length === 0 ? term : undefined;
}

// --- writing -------------------------------------------------------------------

/** The items of a list that ends in `Nil`, or undefined when its end is another term. */
function itemsOf(x: Term): readonly Term[] | undefined {
  const items: Term[] = [];
  let tail = x;
  for (; tail.t === "cons"; tail = tail.tail) items.push(tail.head);
  return tail.t === "ctor" && tail.ctor === NIL.ctor && tail.args.length === 0 ? items : undefined;
}

/** A term as Bend text; `readTerm(showTerm(x))` gives `x` back. */
export function showTerm(x: Term): string {
  const items = itemsOf(x);
  if (items) return `[${items.map(showTerm).join(", ")}]`;
  switch (x.t) {
    case "succ": return `${x.n}n+${showTerm(x.rest)}`;
    case "cons": {
      const head = showTerm(x.head);
      const open = x.head.t === "succ" || (x.head.t === "cons" && !itemsOf(x.head));
      return `${open ? `(${head})` : head} <> ${showTerm(x.tail)}`;
    }
    case "call":
    case "ctor": return printExpr({ ...x, args: x.args.map((a) => ({ t: "lit", text: showTerm(a) })) });
    case "var":
    case "lit": return printExpr(x);
  }
}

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

/** `x` with each child put through `change`. */
function mapChildren(x: Term, change: (child: Term, index: number) => Term): Term {
  switch (x.t) {
    case "call":
    case "ctor": return { ...x, args: x.args.map(change) };
    case "succ": return plus(x.n, change(x.rest, 0));
    case "cons": return { t: "cons", head: change(x.head, 0), tail: change(x.tail, 1) };
    case "var":
    case "lit": return x;
  }
}

/** Terms read back from their text, so equal text is an equal term. */
const same = (a: Term, b: Term): boolean => showTerm(a) === showTerm(b);

/** `x` with a hole for every child: what is left is its own name, kind and number of children. */
const shellOf = (x: Term): Term => mapChildren(x, () => HOLE);

/** Whether `x` is `pattern` for some value of `params`; `bound` collects those values. */
function matches(pattern: Term, x: Term, params: ReadonlySet<string>, bound: Map<string, Term>): boolean {
  if (pattern.t === "var" && params.has(pattern.name)) {
    const value = bound.get(pattern.name);
    if (value) return same(value, x);
    bound.set(pattern.name, x);
    return true;
  }
  if (pattern.t === "succ") {
    const rest = minus(pattern.n, x);
    return rest !== undefined && matches(pattern.rest, rest, params, bound);
  }
  const children = childrenOf(x);
  return same(shellOf(pattern), shellOf(x)) && childrenOf(pattern).every((p, i) => matches(p, children[i]!, params, bound));
}

/** `x` with each bound variable replaced by its value. */
export const substitute = (x: Term, bound: ReadonlyMap<string, Term>): Term =>
  x.t === "var" ? (bound.get(x.name) ?? x) : mapChildren(x, (child) => substitute(child, bound));

/** `x` with `to` at every place `from` is. */
export const replaceTerm = (x: Term, from: Term, to: Term): Term => (same(x, from) ? to : mapChildren(x, (child) => replaceTerm(child, from, to)));

/** Bend type text with each bound variable replaced by its value. */
const substituteType = (type: string, bound: ReadonlyMap<string, Term>): string =>
  type.replace(/[A-Za-z_]\w*(?:\.\w+)*/g, (name) => {
    const value = bound.get(name);
    return value ? showTerm(value) : name;
  });

/** Every place in `x`, outermost first and left to right: the term there, and `x` with another term in its place. */
function* placesIn(x: Term): Generator<{ readonly at: Term; readonly put: (y: Term) => Term }> {
  yield { at: x, put: (y) => y };
  for (const [i, child] of childrenOf(x).entries()) {
    for (const { at, put } of placesIn(child)) yield { at, put: (y) => mapChildren(x, (c, j) => (j === i ? put(y) : c)) };
  }
}

/** An equality still to prove: `lhs` equals `rhs`, of Bend type `type`. */
export type Goal = { readonly lhs: Term; readonly rhs: Term; readonly type: string };

/** One side of a {@link Goal}. */
export type Side = "lhs" | "rhs";

/** A goal as the claim of a `%` step. */
const showGoal = (goal: Goal): string => `{${showTerm(goal.lhs)} == ${showTerm(goal.rhs)} : ${goal.type}}`;

/**
 * One rewrite of one `side` of `goal` with `lemma`, at the first place the lemma's left side occurs there: the proof line, and the goal after it.
 * Undefined when it occurs nowhere. A place the rewrite would leave as it is doesn't count, nor does a lemma whose left side
 * is a lone parameter or lacks one of its parameters: that fits anywhere, or says nothing of the missing value.
 */
export function rewriteWith(lemma: Lemma, goal: Goal, side: Side): { readonly line: string; readonly goal: Goal } | undefined {
  const params = new Set(lemma.params);
  if (lemma.lhs.t === "var" && params.has(lemma.lhs.name)) return undefined;
  for (const { at, put } of placesIn(goal[side])) {
    const bound = new Map<string, Term>();
    if (!matches(lemma.lhs, at, params, bound)) continue;
    if (bound.size < params.size) return undefined;
    const to = substitute(lemma.rhs, bound);
    if (same(at, to)) continue;
    // `%e : P` with `e : {a == b : T}` turns a goal `P[b]` into `P[a]`, so the lemma is used right to left.
    const fact = `${lemma.name}(${lemma.params.map((p) => showTerm(substitute({ t: "var", name: p }, bound))).join(", ")})`;
    const flipped = `Equal.sym(${substituteType(lemma.type, bound)}, ${showTerm(at)}, ${showTerm(to)}, ${fact})`;
    return { line: `%${flipped} : ${showGoal({ ...goal, [side]: put(HOLE) })}`, goal: { ...goal, [side]: put(to) } };
  }
  return undefined;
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

/**
 * The lemma `name` from its statement as Bend prints it, e.g. `@+a:Nat -> {Cmp.is_gt(Nat.cmp(a, a)) == False{} : Bool}`: its sides
 * are unfolded the way a printed goal is. Undefined when the statement isn't an equality over plain parameters.
 */
export function printedLemma(name: string, statement: string): Lemma | undefined {
  const params: string[] = [];
  let claim = statement;
  for (let param = FORALL.exec(claim); param; param = FORALL.exec(claim)) {
    params.push(param[1]!);
    claim = claim.slice(param[0].length);
  }
  const equality = readEquality(claim);
  return equality && { name, params, ...equality };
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
