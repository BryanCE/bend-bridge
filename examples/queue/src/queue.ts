import type { Nat } from "@bend-bridge/ts";

export type Priority = "low" | "normal" | "urgent";
export type Job = { id: string; priority: Priority; attempts: Nat; payload: string };
export type Queue = { waiting: Job[]; running: Job[]; failed: Job[]; maxRunning: Nat; maxAttempts: Nat };
export type Outcome = { ok: true } | { ok: false; retry: boolean };

/** @bend-ts */
export function weight(priority: Priority): Nat {
  if (priority === "urgent") return 2;
  if (priority === "normal") return 1;
  return 0;
}

/** @bend-ts */
export function enqueue(queue: Queue, job: Job): Queue {
  return { ...queue, waiting: [...queue.waiting, job] };
}

/** @bend-ts */
export function hasRoom(queue: Queue): boolean {
  return queue.running.length < queue.maxRunning;
}

/** @bend-ts */
export function start(queue: Queue): Queue {
  const [next, ...rest] = queue.waiting;
  if (next === undefined || !hasRoom(queue)) return queue;
  return { ...queue, waiting: rest, running: [...queue.running, next] };
}

/** @bend-ts */
export function finish(queue: Queue, id: string, outcome: Outcome): Queue {
  const job = queue.running.find((j) => j.id === id);
  if (job === undefined) return queue;
  const running = queue.running.filter((j) => j.id !== id);
  if (outcome.ok) return { ...queue, running };
  const tried = { ...job, attempts: job.attempts < queue.maxAttempts ? job.attempts + 1 : job.attempts };
  if (outcome.retry && tried.attempts < queue.maxAttempts) return { ...queue, running, waiting: [...queue.waiting, tried] };
  return { ...queue, running, failed: [...queue.failed, tried] };
}

/** @bend-ts */
export function size(queue: Queue): Nat {
  return queue.waiting.length + queue.running.length + queue.failed.length;
}

/** @bend-ts */
export function urgentFirst(jobs: Job[]): Job[] {
  return jobs.toSorted((a, b) => weight(b.priority) - weight(a.priority));
}

/** @bend-ts */
export function ids(jobs: Job[]): string[] {
  return jobs.map((job) => job.id);
}
