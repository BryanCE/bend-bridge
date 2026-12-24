/**
 * Bend's own checker as a {@link ProofChecker}: loaded once, in a thread of its own, with what the attempts import read once. The installed Bend answers what it can't.
 *
 * @module
 */
import { Worker } from "node:worker_threads";
import { atMost } from "../at-most.ts";
import type { CheckerInput, ProofChecker } from "../proof-checker.ts";
import { fromBody, layoutOf } from "./attempt.ts";
import { openBendChecker } from "./bend-checker.ts";
import { sourcesOf } from "./sources.ts";
import type { Question, Reply } from "./worker.ts";

/**
 * What the thread may use. A proof about a large number recurses once for each unit of it, so the stack is far larger than the usual one, and a check that never ends fills memory.
 * Node holds a thread to both. Bun takes neither: there the time limit alone stops a check.
 */
const RESOURCES = { stackSizeMb: 64, maxOldGenerationSizeMb: 2048 };

/** The longest the thread may take to start and to read the imports, in milliseconds: far longer than any do. */
const OPENING = 60_000;

const CLOSED = "bend-bridge: this checker is closed";

/** The thread's file: TypeScript in this repo, JavaScript once built. */
const WORKER = new URL(import.meta.url.endsWith(".ts") ? "./worker.ts" : "./worker.js", import.meta.url);

/** A running thread. `ask` gives undefined where it has no answer in time, or died. Only one question may be open. */
type Thread = { readonly ask: (question: Question, limit: number) => Promise<Reply | undefined>; readonly stop: () => Promise<void> };

function startThread(): Thread {
  const worker = new Worker(WORKER, { resourceLimits: RESOURCES });
  let isDead = false;
  let answer: ((reply: Reply | undefined) => void) | undefined;
  const settle = (reply: Reply | undefined): void => answer?.(reply);
  const die = (): void => {
    isDead = true;
    settle(undefined);
  };
  worker.on("message", settle);
  worker.on("error", die);
  worker.on("exit", die);
  return {
    ask: (question, limit) => new Promise((resolve) => {
      const timer = setTimeout(() => settle(undefined), limit);
      answer = (reply) => {
        clearTimeout(timer);
        answer = undefined;
        resolve(reply);
      };
      if (isDead) die();
      else worker.postMessage(question);
    }),
    stop: async () => {
      await worker.terminate();
    },
  };
}

/**
 * Checks each attempt with the checker this package ships (`vendor/bend`), one at a time. Where that has no answer (its stack was too small, it took longer than the limit, its
 * thread died) a new thread is started for the next one, and the installed Bend is asked, once.
 */
export function openLoadedChecker(input: CheckerInput): ProofChecker {
  const { files, limit } = input;
  const layout = layoutOf(input);
  const installed = openBendChecker(input);
  const inTurn = atMost(1);
  let isClosed = false;
  /** What the attempts import, read when the first question comes. Undefined when only the installed Bend can read it. */
  let sources: ReturnType<typeof sourcesOf>;
  let isRead = false;
  let thread: Thread | undefined;
  /** The thread's answer to the imports, once it has read them. */
  let opened: Reply | undefined;

  const stop = async (): Promise<void> => {
    const stopped = thread;
    thread = undefined;
    opened = undefined;
    await stopped?.stop();
  };

  /** Asks the thread, which is stopped where it has no answer. Throws once the checker is closed, as a closed one has none either. */
  const answerOf = async (running: Thread, question: Question, within: number): Promise<Reply | undefined> => {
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
    thread ??= startThread();
    opened ??= await answerOf(thread, { kind: "open", sources }, Math.max(limit, OPENING));
    // Imports it had no answer for once would stop every thread.
    if (!opened) sources = undefined;
    return opened?.kind === "ready" ? answerOf(thread, question, limit) : opened;
  });

  return {
    check: async (law, body, proven) => {
      const attempt = layout.attempt(law, body, proven);
      const reply = await ask({ kind: "check", attempt });
      return reply?.kind === "accepted" || reply?.kind === "refused" ? fromBody(attempt, reply) : installed.check(law, body, proven);
    },
    goals: async (law, body, proven) => {
      const attempt = layout.attempt(law, body, proven);
      const reply = await ask({ kind: "goals", attempt, name: attempt.name });
      return reply?.kind === "goals" || reply?.kind === "refused" ? fromBody(attempt, reply) : installed.goals(law, body, proven);
    },
    typeOf: async (name, proven) => {
      const reply = await ask({ kind: "typeOf", name, attempt: layout.proven(proven) });
      if (reply?.kind === "refused") return undefined;
      return reply?.kind === "type" ? reply.type : installed.typeOf(name, proven);
    },
    close: async () => {
      isClosed = true;
      await stop();
      await installed.close();
    },
  };
}
