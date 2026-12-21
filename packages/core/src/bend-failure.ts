/**
 * What Bend's output says: the one reader of its text, for the build's report and the proof search.
 *
 * @module
 */

/** What Bend said about a file. */
export type BendOutcome =
  | { readonly kind: "checks" }
  /** Laws left without a proof. */
  | { readonly kind: "todo"; readonly count: number }
  /** A proof that doesn't hold: the two sides Bend could not make equal, the variables in scope, and where. */
  | { readonly kind: "mismatch"; readonly expected: string; readonly observed: string; readonly context: readonly { readonly name: string; readonly type: string }[]; readonly def: string; readonly line: number }
  /** Anything else Bend printed (a parse error, an unknown name), kept whole. */
  | { readonly kind: "other"; readonly text: string };

const TODOS = /^SOME PROOFS FAIL\nError: (\d+) TODOs? found\./;

/**
 * A failed equality, cut into its sections. A type error or an unknown name prints `expected` and
 * `observed` too: only the closing `Note:` says they are the two sides of an equality. A parse
 * error names no def after `Location:`.
 */
const MISMATCH = /^SOME PROOFS FAIL\nError:\n(?<error>.*?)\n(?:Context:\n(?<context>.*?)\n)?Location: (?<def>\S+)\n(?<source>.*?)\nNote: the left side of the equality is the expected/s;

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

function readMismatch(output: string): BendOutcome | undefined {
  const sections = MISMATCH.exec(output)?.groups;
  if (!sections) return undefined;
  const { error = "", context = "", def = "", source = "" } = sections;
  const sides = new Map(entriesOf(error));
  const expected = sides.get("expected");
  const observed = sides.get("observed");
  const line = MARKED_LINE.exec(source)?.[1];
  if (expected === undefined || observed === undefined || line === undefined) return undefined;
  return { kind: "mismatch", expected, observed, context: entriesOf(context).map(([name, type]) => ({ name, type })), def, line: Number(line) };
}

/** Read what Bend printed for one file. Text of no known shape is `other`. */
export function readBendOutcome(output: string): BendOutcome {
  const text = output.replaceAll("\r\n", "\n");
  if (text.split("\n", 1)[0] === "ALL PROOFS CHECK") return { kind: "checks" };
  const todos = TODOS.exec(text)?.[1];
  if (todos !== undefined) return { kind: "todo", count: Number(todos) };
  return readMismatch(text) ?? { kind: "other", text: output };
}
