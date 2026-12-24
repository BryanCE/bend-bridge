/**
 * Bend's own checker as a {@link ProofChecker}: loaded once, in a thread of its own, with what the attempts import read once. The installed Bend answers what it can't.
 *
 * @module
 */
import { atMost } from "../at-most.ts";
import type { CheckerInput, ProofChecker } from "../proof-checker.ts";
import { fromBody, layoutOf } from "./attempt.ts";
import { openBendChecker, typesBy } from "./bend-checker.ts";
import { sourcesOf } from "./sources.ts";
import type { Question, Reply } from "./worker.ts";

/** The longest the thread may take to start and to read the imports, in milliseconds: far longer than any do. */
const OPENING = 60_000;

const CLOSED = "bend-bridge: this checker is closed";

/** A running thread that holds Bend's checker. `ask` gives undefined where it has no answer in time, or died, and throws where the thread's own code can't run. Only one question may be open. */
export type CheckerThread = { readonly ask: (question: Question, limit: number) => Promise<Reply | undefined>; readonly stop: () => Promise<void> };

/**
 * Checks each attempt with the checker this package ships (`vendor/bend`), one at a time. Where that has no answer (its stack was too small, it took longer than the limit, its
 * thread died) a new thread is started for the next one, and the installed Bend is asked, once. `start` starts each thread.
 */
export function openLoadedChecker(input: CheckerInput, start: () => CheckerThread): ProofChecker {
  const { files, limit } = input;
  const layout = layoutOf(input);
  const installed = openBendChecker(input);
  const inTurn = atMost(1);
  let isClosed = false;
  /** What the attempts import, read when the first question comes. Undefined when only the installed Bend can read it. */
  let sources: ReturnType<typeof sourcesOf>;
  let isRead = false;
  let thread: CheckerThread | undefined;
  /** The thread's answer to the imports, once it has read them. */
  let opened: Reply | undefined;

  const stop = async (): Promise<void> => {
    const stopped = thread;
    thread = undefined;
    opened = undefined;
    await stopped?.stop();
  };

  /** Asks the thread, which is stopped where it has no answer. Throws once the checker is closed, as a closed one has none either. */
  const answerOf = async (running: CheckerThread, question: Question, within: number): Promise<Reply | undefined> => {
    const reply = await running.ask(question, within);
    if (isClosed) throw new Error(CLOSED);
    if (reply && reply.kind !== "lost") return reply;
    // After one overflow a hot thread overflows on proofs it took before, so it isn't used again.
    await stop();
    return undefined;
  };

  /** The loaded checker's answer; undefined where it has none. */
  const ask = (question: Question): Promise<Reply | undefined> => inTurn(async () => {
    if (isClosed) throw new Error(CLOSED);
    if (!isRead) sources = sourcesOf(files, layout.entry, layout.imports);
    isRead = true;
    if (!sources) return undefined;
    thread ??= start();
    opened ??= await answerOf(thread, { kind: "open", sources }, Math.max(limit, OPENING));
    // Imports it had no answer for once would stop every thread.
    if (!opened) sources = undefined;
    return opened?.kind === "ready" ? answerOf(thread, question, limit) : opened;
  });

  const check: ProofChecker["check"] = async (law, body, proven) => {
    const attempt = layout.attempt(law, body, proven);
    const reply = await ask({ kind: "check", attempt });
    return reply?.kind === "accepted" || reply?.kind === "refused" ? fromBody(attempt, reply) : installed.check(law, body, proven);
  };
  return {
    check,
    goals: async (law, body, proven) => {
      const attempt = layout.attempt(law, body, proven);
      const reply = await ask({ kind: "goals", attempt, name: attempt.name });
      return reply?.kind === "goals" || reply?.kind === "refused" ? fromBody(attempt, reply) : installed.goals(law, body, proven);
    },
    typeOf: typesBy(check),
    close: async () => {
      isClosed = true;
      await stop();
      await installed.close();
    },
  };
}
