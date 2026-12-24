/**
 * Bend code a target translates host functions and laws into, and its printer. Language neutral:
 * a target lowers its own syntax to these terms; this module owns how they read as Bend.
 *
 * A `match` only takes a variable and only sits where a result is returned (a {@link Tail}), as
 * Bend requires, so an {@link Expr} never holds one.
 *
 * @module
 */

/** A Bend expression: a variable, a constructor, a call, or a literal written as Bend text. */
export type Expr =
  | { readonly t: "var"; readonly name: string }
  /** `ctor` is the qualified constructor, e.g. `T.Paid`; `args` follow the declared field order. */
  | { readonly t: "ctor"; readonly ctor: string; readonly args: readonly Expr[] }
  | { readonly t: "call"; readonly fn: string; readonly args: readonly Expr[] }
  /** Literal Bend text, such as `0n`, `"abc"` or `True{}`. */
  | { readonly t: "lit"; readonly text: string };

/** What a def body returns: an expression, or a match on a variable whose arms are tails. `rest`, when given, is the `_` arm: every constructor no arm lists. */
export type Tail = Expr | { readonly t: "match"; readonly on: string; readonly arms: readonly Arm[]; readonly rest?: Tail };

/** One match arm: the constructor, the names bound to its fields in order, and its result. */
export type Arm = { readonly ctor: string; readonly binds: readonly string[]; readonly body: Tail };

/** A typed name: a def parameter or a law's `for` variable. `type` is Bend type text. */
export type Param = { readonly name: string; readonly type: string };

/**
 * Why a def is lifted out of a host function. It names the def, after what the def is on: `f.on_x`, `f.if_a_b`, `f.for_x`. A def's name can end in a number that
 * keeps it apart from another, and a developer's names go into it, so what a def is for is read from {@link BendDef.role}, never from the name.
 */
export type LiftedRole =
  | "on" | "after" | "let" | "if" | "pick" | "when" | "cases" | "is"
  | "for" | "forIndex" | "times" | "body" | "end"
  | "some" | "every" | "filter" | "find" | "findIndex" | "map" | "series" | "sort" | "insert" | "each"
  | "of" | "pass" | "down" | "step" | "zero";

/** What a def is for: a host function itself, a side or condition of a law, the recursive def `walk` of a function that calls itself in a loop and the type `out` of what that returns, or one lifted out of any of them. */
export type DefRole = "function" | "side" | "walk" | "out" | LiftedRole;

/**
 * A def: its doc lines (printed as `#` comments), what it is for, name, parameters, result type and body. The compiler also says which parameter it matches first, `matches`, where
 * it starts with a `match` on one, and for a def that runs itself which parameters are different from one round to the next, `changes`, in order.
 */
export type BendDef = {
  readonly doc: readonly string[]; readonly role: DefRole; readonly name: string; readonly params: readonly Param[]; readonly ret: string; readonly body: Tail;
  readonly matches?: string; readonly changes?: readonly string[];
};

/** A law: `lhs == rhs` of Bend type `type`, for every value of its parameters that makes each `Bool` in `given` true. No parameter has a name in {@link hypothesesOf}. */
export type BendLaw = { readonly doc: readonly string[]; readonly name: string; readonly params: readonly Param[]; readonly given: readonly Expr[]; readonly lhs: Expr; readonly rhs: Expr; readonly type: string };

const exprUses = (e: Expr, name: string): number =>
  e.t === "var" ? (e.name === name ? 1 : 0) : e.t === "lit" ? 0 : e.args.reduce((n, a) => n + exprUses(a, name), 0);

/** How many times one path through `x` uses `name`: arms are separate paths, and an arm that rebinds the name hides it. */
export const usesOf = (x: Tail, name: string): number =>
  x.t === "match" ? (x.on === name ? 1 : 0) + Math.max(0, ...x.arms.map((a) => (a.binds.includes(name) ? 0 : usesOf(a.body, name))), x.rest ? usesOf(x.rest, name) : 0) : exprUses(x, name);

/** `name`, marked `+` (reusable) when one path uses it more than once; Bend is affine. */
const binder = (name: string, uses: number): string => (uses > 1 ? `+${name}` : name);

/** The characters a Bend string literal has an escape of their own for. */
const ESCAPES: ReadonlyMap<string, string> = new Map([["\0", "\\0"], ["\t", "\\t"], ["\n", "\\n"], ["\r", "\\r"], ['"', '\\"'], ["\\", "\\\\"]]);

/**
 * The host string `s` as a Bend string literal, each character as Bend itself prints it, so a literal in a goal reads the same as the one written here.
 * `lone` is a half of a surrogate pair without its other half: that is no character, and no Bend string has it. The one writer of string literals.
 */
export const stringInBend = (s: string): { readonly literal: string } | { readonly lone: string } => {
  const lone = /\p{Surrogate}/u.exec(s)?.[0];
  if (lone !== undefined) return { lone };
  return { literal: `"${s.replace(/[^ -~\x80-\u{10FFFF}]|["\\]/gu, (c) => ESCAPES.get(c) ?? `\\u{${c.charCodeAt(0).toString(16)}}`)}"` };
};

/** An expression as Bend text. */
export const printExpr = (e: Expr): string => {
  switch (e.t) {
    case "var": return e.name;
    case "lit": return e.text;
    case "ctor": return `${e.ctor}{${e.args.map(printExpr).join(", ")}}`;
    case "call": return `${e.fn}(${e.args.map(printExpr).join(", ")})`;
  }
};

/** What a def returns, as Bend source lines at `indent`. */
export const printTail = (x: Tail, indent: string): string[] => {
  if (x.t !== "match") return [`${indent}${printExpr(x)}`];
  const arm = (pattern: string, body: Tail): string[] => {
    const head = `${indent}  case ${pattern}:`;
    return body.t === "match" ? [head, ...printTail(body, `${indent}    `)] : [`${head} ${printExpr(body)}`];
  };
  return [
    `${indent}match ${x.on}:`,
    ...x.arms.flatMap((a) => arm(`${a.ctor}{${a.binds.map((b) => binder(b, usesOf(a.body, b))).join(", ")}}`, a.body)),
    ...(x.rest ? arm("_", x.rest) : []),
  ];
};

/** User text inside a Bend line comment: a line break would end the comment, so it is written escaped. The one writer of comment text. */
export const oneLine = (s: string): string => s.replace(/\r\n|[\r\n\u2028\u2029]/g, (c) => JSON.stringify(c).slice(1, -1));

const comments = (doc: readonly string[]): string[] => doc.map((l) => `# ${oneLine(l)}`.trimEnd());

/** A def as Bend source lines. */
export const printDef = (d: BendDef): string[] => [
  ...comments(d.doc),
  `def ${d.name}(${d.params.map((p) => `${binder(p.name, usesOf(d.body, p.name))}: ${p.type}`).join(", ")}) -> ${d.ret}:`,
  ...printTail(d.body, "  "),
];

/** The names a law's proof has for its conditions, in order: `h1`, `h2`, ... */
export const hypothesesOf = (given: readonly unknown[]): readonly string[] => given.map((_, i) => `h${i + 1}`);

/**
 * Whether a parameter is a function, as `@+at:Nat -> {...}` is: a proof for every value of `at`. Bend refuses `+` on one: only data can be used many times, and a function isn't data.
 * An equality is data, whatever its sides hold, so an arrow after its `{` doesn't count.
 */
const isFunction = ({ type }: Param): boolean => /^[^{]* -> /.test(type);

/**
 * A law as Bend source lines, open: its proof is a def headed by {@link proofHead}.
 * Every variable but a function is reusable (`+`): the proof, not the statement, decides how often it is used.
 * Each condition is a hypothesis: a value the proof takes, which says the condition is true.
 */
export const printLaw = (l: BendLaw): string[] => {
  const hypotheses = hypothesesOf(l.given);
  return [
    ...comments(l.doc),
    `law ${l.name}:`,
    ...l.params.map((p) => `  for ${isFunction(p) ? "" : "+"}${p.name}: ${p.type}`),
    ...l.given.map((when, i) => `  for ${hypotheses[i]}: {${printExpr(when)} == True{} : Bool}`),
    `  {${printExpr(l.lhs)} == ${printExpr(l.rhs)} : ${l.type}}`,
  ];
};

/** The first line of a law's proof. `alias` is what the proof's file imports the statements as; undefined when the law is in the same file. */
export const proofHead = (l: BendLaw, alias: string | undefined): string => `def ${alias === undefined ? "" : `${alias}.`}${l.name}(${[...l.params.map((p) => p.name), ...hypothesesOf(l.given)].join(", ")}):`;

/** The stub of a law's proof: the def a developer writes in their proofs file, which imports the statements as `alias`. */
export const proofStub = (l: BendLaw, alias: string): string[] => [proofHead(l, alias), "  {==}"];
