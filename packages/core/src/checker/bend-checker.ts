/**
 * The installed Bend as a {@link ProofChecker}: one process a check, on an attempt file beside the translated module.
 *
 * @module
 */
import { basename, dirname, join } from "node:path";
import { atMost } from "../at-most.ts";
import { readBendOutcome } from "../bend-failure.ts";
import { freshName } from "../bend-names.ts";
import { checksAtOnce } from "../bend.ts";
import type { BendLaw } from "../bend-term.ts";
import type { FoundProof } from "../proof.ts";
import type { CheckAnswer, CheckerInput, GoalsAnswer, OpenGoal, ProofChecker, Refused } from "../proof-checker.ts";
import { ATTEMPT_FILE, fileOf, fromBody, layoutOf } from "./attempt.ts";

/** The answer where even the installed Bend had no time to give one. It says nothing of the proof, and no law is false for it. */
const RAN_OUT: Refused = { kind: "refused", outcome: { kind: "other", text: "ran out of time" }, output: "ran out of time" };

/** The hole that has Bend print a goal. Bend accepts one named `TODO` anywhere, and refuses any other with what it stands for. */
const ASKED = "?goal";
const HOLE = /\?TODO(?![\w.])/g;

/** The place Bend adds under a refusal, when it is in a file other than the attempt. */
const isElsewhere = (output: string): boolean => {
  const path = /\n--> (.*):\d+:\d+$/.exec(output)?.[1];
  return path !== undefined && !path.endsWith(ATTEMPT_FILE);
};

/** The sides and the type of an equality as Bend prints one, `{a == b : T}`; undefined for any other text. */
function sidesOf(equality: string): Pick<OpenGoal, "expected" | "observed" | "type"> | undefined {
  let depth = 0;
  let equals = -1;
  for (const { 0: mark, index } of equality.matchAll(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.[^']*)'|[([{]|[)\]}]| == | : /g)) {
    if ("([{".includes(mark)) depth++;
    else if (")]}".includes(mark)) depth--;
    else if (depth === 1 && mark === " == " && equals < 0) equals = index;
    else if (depth === 1 && mark === " : " && equals >= 0) {
      return { expected: equality.slice(1, equals), observed: equality.slice(equals + mark.length + 1, index), type: equality.slice(index + mark.length, -1) };
    }
  }
  return undefined;
}

/**
 * Types by what `check` says. Bend has no command for one, but prints the type of all that is in scope where it refuses a proof. So the term gets a name, in a proof of a law
 * that no proof holds for.
 */
export const typesBy = (check: ProofChecker["check"]): ProofChecker["typeOf"] => async (term, scope, proven) => {
  const local = freshName("term", new Set(scope.map((p) => p.name)));
  const law: BendLaw = {
    doc: [], name: freshName("type_of", new Set(proven.map((p) => p.law.name))), params: scope, given: [],
    lhs: { t: "lit", text: "0n" }, rhs: { t: "lit", text: "1n" }, type: "Nat",
  };
  // Without the `;` the `{` of the next line would go with a name at the end of this one.
  const answer = await check(law, [`  ${local} = ${term};`, "  {==}"], proven);
  return answer.kind === "refused" && answer.outcome.kind === "mismatch" ? answer.outcome.context.find(({ name }) => name === local)?.type : undefined;
};

/** Checks each attempt with the installed Bend, as many at once as the machine takes. */
export function openBendChecker(input: CheckerInput): ProofChecker {
  const { files, bend, folder, limit } = input;
  const layout = layoutOf(input);
  const inTurn = atMost(checksAtOnce());
  const check: ProofChecker["check"] = (law, body, proven) => inTurn(async (place): Promise<CheckAnswer> => {
    const attempt = layout.attempt(law, body, proven);
    const at = join(folder, ATTEMPT_FILE.replace(/(?=\.bend$)/, `-${place}`));
    try {
      files.write(at, fileOf(attempt));
      const run = await bend([basename(at), "--check-only"], dirname(at), limit);
      if (run.isStopped) return RAN_OUT;
      // Which place a check had is chance, so its answer doesn't say.
      const output = run.out.replaceAll(basename(at), ATTEMPT_FILE);
      const outcome = readBendOutcome(output);
      if (run.ok && outcome.kind === "checks") return { kind: "accepted" };
      return fromBody(attempt, { kind: "refused", outcome: outcome.kind === "checks" || isElsewhere(output) ? { kind: "other", text: output } : outcome, output });
    } finally {
      files.remove(at);
    }
  });
  /** The goal of the hole at `index` in the text of a body; undefined where Bend never comes to it, as in a case that can't be. `whole` is Bend's answer to the body as it is. */
  const goalOf = async (law: BendLaw, text: string, index: number, proven: readonly FoundProof[], whole: Refused): Promise<OpenGoal | Refused | undefined> => {
    const answer = await check(law, `${text.slice(0, index)}${ASKED}${text.slice(index + "?TODO".length)}`.split("\n"), proven);
    if (answer.kind === "accepted" || answer.outcome.kind === "todo") return undefined;
    if (answer.outcome.kind !== "wrong-proof" || answer.outcome.observed !== ASKED) return answer.output.includes(`\n- observed : ${ASKED}\n`) ? whole : answer;
    const { expected, context, line } = answer.outcome;
    const sides = sidesOf(expected);
    return sides ? { ...sides, context, line } : whole;
  };
  return {
    check,
    goals: async (law, body, proven): Promise<GoalsAnswer> => {
      const text = body.join("\n");
      const holes = [...text.matchAll(HOLE)].map(({ index }) => index);
      const whole = await check(law, body, proven);
      if (whole.kind === "accepted") return { kind: "goals", goals: [] };
      if (whole.outcome.kind !== "todo" || whole.outcome.count !== holes.length) return whole;
      const goals: OpenGoal[] = [];
      for (const goal of await Promise.all(holes.map((index) => goalOf(law, text, index, proven, whole)))) {
        if (goal && "kind" in goal) return goal;
        if (goal) goals.push(goal);
      }
      return { kind: "goals", goals };
    },
    typeOf: typesBy(check),
    close: () => Promise.resolve(),
  };
}
