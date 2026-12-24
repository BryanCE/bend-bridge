/**
 * The thread Bend's checker runs in: it answers one question at a time, in order. `loaded-checker.ts` starts it, and stops it where an answer takes too long.
 *
 * @module
 */
import { parentPort } from "node:worker_threads";
import type { CheckAnswer, GoalsAnswer } from "../proof-checker.ts";
import { loadBook, type AttemptText, type LoadedBook } from "./loaded-book.ts";
import type { Sources } from "./sources.ts";

/** What the thread is asked. `open` comes first, once. */
export type Question =
  | { readonly kind: "open"; readonly sources: Sources }
  | { readonly kind: "check"; readonly attempt: AttemptText }
  | { readonly kind: "goals"; readonly attempt: AttemptText; readonly name: string }
  | { readonly kind: "typeOf"; readonly attempt: Omit<AttemptText, "tried">; readonly name: string };

/** What it answers: to `open` that it is ready, or why Bend refuses the imports, and so every attempt. `lost` says nothing of what was asked: the checker itself failed, as where its stack was too small. */
export type Reply =
  | { readonly kind: "ready" }
  | { readonly kind: "type"; readonly type: string | undefined }
  | { readonly kind: "lost"; readonly why: string }
  | CheckAnswer
  | GoalsAnswer;

/** Answers the questions of one thread. */
function answerer(): (question: Question) => Reply {
  let book: LoadedBook | undefined;
  return (question) => {
    if (question.kind === "open") {
      const loaded = loadBook(question.sources);
      if ("kind" in loaded) return loaded;
      book = loaded;
      return { kind: "ready" };
    }
    if (!book) return { kind: "lost", why: "nothing is open" };
    switch (question.kind) {
      case "check": return book.check(question.attempt);
      case "goals": return book.goals(question.attempt, question.name);
      case "typeOf": return { kind: "type", type: book.typeOf(question.name, question.attempt) };
    }
  };
}

const answer = answerer();
const port = parentPort;
port?.on("message", (question: Question) => {
  let reply: Reply;
  try {
    reply = answer(question);
  } catch (error) {
    reply = { kind: "lost", why: String(error) };
  }
  port.postMessage(reply);
});
