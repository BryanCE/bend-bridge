import type { Nat } from "@bend-bridge/ts";

export type Priority = "low" | "high";
export type Task = { id: string; title: string; done: boolean; priority: Priority; assignee?: string };

/** @bend-ts */
export function openTasks(tasks: Task[]): Task[] {
  return tasks.filter((t) => !t.done);
}

/** @bend-ts */
export function allDone(tasks: Task[]): boolean {
  return tasks.every((t) => t.done);
}

/** @bend-ts */
export function hasUrgent(tasks: Task[]): boolean {
  return tasks.some((t) => !t.done && t.priority === "high");
}

/** @bend-ts */
export function complete(task: Task): Task {
  return { ...task, done: true };
}

/** @bend-ts */
export function completeAll(tasks: Task[]): Task[] {
  return tasks.map((t) => complete(t));
}

/** @bend-ts */
export function assigneeOf(task: Task): string {
  return task.assignee ?? "nobody";
}

/** @bend-ts */
export function countOpen(tasks: Task[]): Nat {
  return openTasks(tasks).length;
}
