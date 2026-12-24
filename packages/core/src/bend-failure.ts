/**
 * What Bend's output says: the one reader of its text, for the build's report and the proof search.
 *
 * @module
 */
import { childrenOf, natOf, readTerm, type Term } from "./bend-read.ts";

/** What Bend wanted and what it got, the variables a proof can name there, and where: the def, and the line of the file. */
export type Refusal = { readonly expected: string; readonly observed: string; readonly context: readonly { readonly name: string; readonly type: string }[]; readonly def: string; readonly line: number };

/** What Bend said about a file. */
export type BendOutcome =
  | { readonly kind: "checks" }
  /** Laws left without a proof. */
  | { readonly kind: "todo"; readonly count: number }
  /** A `{==}` that doesn't hold: `expected` and `observed` are the two sides Bend could not make equal. */
  | ({ readonly kind: "mismatch" } & Refusal)
  /** A proof of something else, such as a call of a law: `expected` is the equality to prove, `observed` the statement the proof has. */
  | ({ readonly kind: "wrong-proof" } & Refusal)
  /** `--verdict`'s kernel used up its steps on `def` before it could confirm it, which shows no mistake in it. `file` is the one that holds it, from the folder of the file Bend was given; undefined for that file itself. The kernel stops at the first such def. */
  | { readonly kind: "out-of-steps"; readonly def: string; readonly file: string | undefined }
  /** Anything else Bend printed (a parse error, an unknown name), kept whole. */
  | { readonly kind: "other"; readonly text: string };

const TODOS = /^SOME PROOFS FAIL\nError: (\d+) TODOs? found\./;

/** What the kernel prints when it runs out of steps: the def, as {@link kernelName} reads it. */
const OUT_OF_STEPS = /^SOME PROOFS FAIL\nIn (\S+):\nout of fuel$/m;

/** Whether a failed `--verdict` failed in the kernel. Bend's own checker accepted the file then, and prints none of its `Error:` sections. */
export const isKernelRefusal = (output: string): boolean => /^SOME PROOFS FAIL\r?\n(?!Error)/.test(output);

/** The def a name in the kernel's output stands for. Bend writes `<file>:<def>` there, the file without its `.bend`, with `_` as `__` and any other character a name can't have as its code in hex between two `_`. */
function kernelName(name: string): { readonly def: string; readonly file: string | undefined } {
  const plain = name.replace(/_([0-9a-f]*)_/g, (_, code: string) => (code ? String.fromCodePoint(parseInt(code, 16)) : "_"));
  const colon = plain.lastIndexOf(":");
  return { def: plain.slice(colon + 1), file: colon < 0 ? undefined : `${plain.slice(0, colon)}.bend` };
}

/** A refusal, cut into its sections. A parse error names no def after `Location:`. */
const REFUSED = /^SOME PROOFS FAIL\nError:\n(?<error>.*?)\n(?:Context:\n(?<context>.*?)\n)?Location: (?<def>\S+)\n(?<source>.*)/s;

/** The closing line that says `expected` and `observed` are the two sides of an equality. */
const SIDES = /^Note: the left side of the equality is the expected/m;

/** The source line Bend points at. */
const MARKED_LINE = /^ *(\d+)>\|/m;

/** The `- name : said` entries of a section. A line that starts no entry continues the one above it. */
function entriesOf(section: string): (readonly [name: string, said: string])[] {
  return section.split(/^- /m).slice(1).flatMap((entry) => {
    const whole = entry.split("\n").map((line) => line.trim()).filter(Boolean).join(" ");
    const colon = whole.indexOf(" : ");
    return colon < 0 ? [] : [[whole.slice(0, colon).trim(), whole.slice(colon + 3)] as const];
  });
}

/** What Bend adds to the type of a variable that a later one of the same name hides. */
const SHADOWED = " (shadowed)";

/** The variables in a `Context:` section, each name once: a proof can't name a shadowed one, and what is known of it isn't known of the variable that has its name. */
const scopeIn = (section: string): Refusal["context"] => entriesOf(section).flatMap(([name, type]) => (type.endsWith(SHADOWED) ? [] : [{ name, type }]));

/**
 * A refused proof. A type error or an unknown name prints `expected` and `observed` too: it is
 * neither the two sides of an equality nor a place where an equality had to be proven.
 */
function readRefusal(output: string): BendOutcome | undefined {
  const sections = REFUSED.exec(output)?.groups;
  if (!sections) return undefined;
  const { error = "", context = "", def = "", source = "" } = sections;
  const sides = new Map(entriesOf(error));
  const expected = sides.get("expected");
  const observed = sides.get("observed");
  const line = MARKED_LINE.exec(source)?.[1];
  if (expected === undefined || observed === undefined || line === undefined) return undefined;
  const kind = SIDES.test(source) ? "mismatch" : expected.startsWith("{") ? "wrong-proof" : undefined;
  return kind && { kind, expected, observed, context: scopeIn(context), def, line: Number(line) };
}

/** Read what Bend printed for one file. Text of no known shape is `other`. */
export function readBendOutcome(output: string): BendOutcome {
  const text = output.replaceAll("\r\n", "\n");
  if (text.split("\n", 1)[0] === "ALL PROOFS CHECK") return { kind: "checks" };
  const todos = TODOS.exec(text)?.[1];
  if (todos !== undefined) return { kind: "todo", count: Number(todos) };
  const spent = OUT_OF_STEPS.exec(text)?.[1];
  if (spent !== undefined) return { kind: "out-of-steps", ...kernelName(spent) };
  return readRefusal(text) ?? { kind: "other", text: output };
}

// --- values that can't be equal --------------------------------------------------

/** Whether Bend finished computing `x`: no call is left in it. */
const isFinished = (x: Term): boolean => x.t !== "call" && childrenOf(x).every(isFinished);

/** The least a `Nat` can be, and whether it is exactly that; undefined for a term that doesn't show it is a `Nat`. */
function boundOf(x: Term): { readonly least: number; readonly exact: boolean } | undefined {
  if (x.t === "succ") {
    const { least, exact } = boundOf(x.rest) ?? { least: 0, exact: false };
    return { least: least + x.n, exact };
  }
  const nat = natOf(x);
  return nat === undefined ? undefined : { least: nat, exact: true };
}

/** The constructor a value starts with; undefined for a variable, a call and a literal. */
const headOf = (x: Term): string | undefined => (x.t === "ctor" ? x.ctor : x.t === "cons" ? "Con" : undefined);

/** Whether a literal's text is a type, such as `List<&2, A>`, which may have a variable in it. */
const isType = (text: string): boolean => /^[A-Za-z_]/.test(text);

/** Whether two finished terms differ at a place where both have a constructor or a literal. */
function differ(a: Term, b: Term): boolean {
  const [m, n] = [boundOf(a), boundOf(b)];
  if (m && n) return (m.exact && m.least < n.least) || (n.exact && n.least < m.least);
  // Bend prints one value one way, so literals that read differently are different values.
  if (a.t === "lit" && b.t === "lit") return a.text !== b.text && !isType(a.text) && !isType(b.text);
  const [head, other] = [headOf(a), headOf(b)];
  if (head === undefined || other === undefined) return false;
  const others = childrenOf(b);
  return head !== other || childrenOf(a).some((x, i) => {
    const y = others[i];
    return y !== undefined && differ(x, y);
  });
}

/**
 * Whether the two sides of a refused `{==}`, as Bend prints them, are unequal for every value of their variables, which disproves
 * the equality. `T.Paid{a}` and `T.Refunded{a}` are; `T.Paid{a}` and `T.Paid{b}` aren't, as `a` may be `b`. False when a call is
 * left in either side, or when a side is text {@link readTerm} doesn't cover: neither says what the value is.
 */
export function neverEqual(expected: string, observed: string): boolean {
  const [a, b] = [readTerm(expected), readTerm(observed)];
  return a !== undefined && b !== undefined && isFinished(a) && isFinished(b) && differ(a, b);
}
