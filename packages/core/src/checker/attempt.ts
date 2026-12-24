/**
 * The file a proof is checked in, as both checkers lay it out, and where in it an answer points.
 *
 * @module
 */
import { join } from "node:path";
import { TRANSLATION_ALIASES } from "../bend-libraries.ts";
import type { BendLaw } from "../bend-term.ts";
import { emitAttempt } from "../emit-translation.ts";
import type { FoundProof } from "../proof.ts";
import type { CheckAnswer, CheckerInput, GoalsAnswer } from "../proof-checker.ts";
import type { AttemptText } from "./loaded-book.ts";

/** The file an attempt goes by in what Bend prints. */
export const ATTEMPT_FILE = ".bend-ts-attempt.bend";

/** An attempt file: its import lines, and what comes under them. */
export type Attempt = AttemptText & { readonly imports: string; readonly name: string };

/** How attempts to prove laws of one translated module are laid out. */
export type Layout = {
  readonly entry: string;
  /** What every attempt starts with. */
  readonly imports: string;
  readonly attempt: (law: BendLaw, body: readonly string[], proven: readonly FoundProof[]) => Attempt;
  /** The text of each proven law with its proof. */
  readonly proven: (proven: readonly FoundProof[]) => Omit<AttemptText, "tried">;
};

const linesOf = (text: string): number => text.split("\n").length - 1;

/** The layout for the module `input` names. */
export function layoutOf({ folder, module, imports }: Pick<CheckerInput, "folder" | "module" | "imports">): Layout {
  /** The attempt file of one law alone, cut after its import lines, which end with an empty one. */
  const parts = (law: BendLaw, body: readonly string[]): readonly [head: string, law: string] => {
    const text = emitAttempt(law, body, module, imports);
    const cut = text.indexOf("\n\n") + 2;
    return [text.slice(0, cut), text.slice(cut)];
  };
  const [head] = parts({ doc: [], name: "", params: [], given: [], lhs: { t: "lit", text: "" }, rhs: { t: "lit", text: "" }, type: "" }, []);
  const printed = new WeakMap<FoundProof, string>();
  const provenText = (proof: FoundProof): string => {
    // An empty line comes before the next law.
    const text = printed.get(proof) ?? `${parts(proof.law, proof.body)[1]}\n`;
    printed.set(proof, text);
    return text;
  };
  const proven: Layout["proven"] = (laws) => ({ head: linesOf(head), proven: laws.map(provenText) });
  return {
    entry: join(folder, ATTEMPT_FILE),
    imports: head,
    proven,
    attempt: (law, body, laws) => {
      const [own, tried] = parts(law, body);
      return { ...proven(laws), imports: own, tried, name: `${TRANSLATION_ALIASES.laws}.${law.name}` };
    },
  };
}

/** `attempt` as one Bend file. */
export const fileOf = ({ imports, proven, tried }: Attempt): string => imports + proven.join("") + tried;

/** The line each law's proof starts on, its first line under the `def`, in the order the file has them. */
function bodiesOf({ head, proven, tried }: AttemptText): readonly { readonly from: number; readonly body: number }[] {
  let line = head + 1;
  return [...proven, tried].map((text) => {
    const from = line;
    const def = text.split("\n").findIndex((l) => l.startsWith("def "));
    line += linesOf(text);
    return { from, body: from + def + 1 };
  });
}

/** `answer`, whose lines are those of the file of `attempt`, with each counted from the first line of the proof it is in. */
export function fromBody(attempt: AttemptText, answer: CheckAnswer): CheckAnswer;
export function fromBody(attempt: AttemptText, answer: GoalsAnswer): GoalsAnswer;
export function fromBody(attempt: AttemptText, answer: CheckAnswer | GoalsAnswer): CheckAnswer | GoalsAnswer {
  const bodies = bodiesOf(attempt);
  const within = (line: number): number => line - (bodies.findLast(({ from }) => from <= line)?.body ?? 0);
  if (answer.kind === "goals") return { ...answer, goals: answer.goals.map((goal) => ({ ...goal, line: within(goal.line) })) };
  if (answer.kind !== "refused" || !("line" in answer.outcome)) return answer;
  return { ...answer, outcome: { ...answer.outcome, line: within(answer.outcome.line) } };
}
