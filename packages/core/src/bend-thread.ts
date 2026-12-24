/**
 * The thread that Bend's own checker runs in, on Node's worker threads.
 *
 * @module
 */
import { Worker } from "node:worker_threads";
import type { CheckerThread } from "./checker/loaded-checker.ts";
import type { Reply } from "./checker/worker.ts";

/**
 * What the thread may use. A proof about a large number recurses once for each unit of it, so the stack is far larger than the usual one, and a check that never ends fills memory.
 * Node holds a thread to both. Bun takes neither: there the time limit alone stops a check.
 */
const RESOURCES = { stackSizeMb: 64, maxOldGenerationSizeMb: 2048 };

/** The thread's file: TypeScript in this repo, JavaScript once built. */
const WORKER = new URL(import.meta.url.endsWith(".ts") ? "./checker/worker.ts" : "./checker/worker.js", import.meta.url);

/** Starts the worker whose code is `checker/worker.ts`. */
export const startWorker = (): Worker => new Worker(WORKER, { resourceLimits: RESOURCES });

/** What the loaded checker asks of `worker`. */
export function threadOf(worker: Worker): CheckerThread {
  let isDead = false;
  let hasAnswered = false;
  /** Set where the thread failed before its first answer. A broken install must say so: the installed Bend would hide it, and only be slow. */
  let broken: Error | undefined;
  let answer: ((reply: Reply | undefined) => void) | undefined;
  const settle = (reply: Reply | undefined): void => answer?.(reply);
  const die = (): void => {
    isDead = true;
    settle(undefined);
  };
  worker.on("message", (reply: Reply) => {
    hasAnswered = true;
    settle(reply);
  });
  worker.on("error", (error) => {
    const isFull = "code" in error && error.code === "ERR_WORKER_OUT_OF_MEMORY";
    if (!hasAnswered && !isFull) broken = new Error(`bend-bridge: the thread that runs Bend's checker could not start: ${error.message}`, { cause: error });
    die();
  });
  worker.on("exit", die);
  return {
    ask: (question, limit) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => settle(undefined), limit);
      answer = (reply) => {
        clearTimeout(timer);
        answer = undefined;
        if (broken) reject(broken);
        else resolve(reply);
      };
      if (isDead) die();
      else worker.postMessage(question);
    }),
    stop: async () => {
      await worker.terminate();
    },
  };
}

/** Starts a thread for the loaded checker. */
export const startThread = (): CheckerThread => threadOf(startWorker());
