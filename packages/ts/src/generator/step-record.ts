/**
 * Which steps of the last good build still stand: a step that ran Bend is done when its key is the one the lock has.
 *
 * @module
 */
import { bendStepKey, type Files } from "@bend-bridge/core";
import type { Lock } from "./lock.ts";
import type { Plan } from "./plan.ts";

/** The steps that run Bend on a file. */
type Step = "prove" | "compile";

export type StepRecord = {
  /** Whether `step` last ran on `entry` as it is now, with everything it imports, and passed. */
  readonly isDone: (step: Step, entry: string) => boolean;
  /** Note that `step` passed on `entry` as it is now. */
  readonly passed: (step: Step, entry: string) => void;
  /** The key of every step that passed or still stands, for the lock. */
  readonly keys: () => Lock["steps"];
};

/** The record of a build with `tools`: what a step's result depends on besides the Bend files. `last` has the last good build's keys; none, and every step runs. */
export function stepRecord(files: Files, { root, show }: Plan, tools: readonly (string | boolean)[], last: Lock["steps"]): StepRecord {
  const keys = new Map<string, string>();
  const nameOf = (step: Step, entry: string): string => `${step} ${show(entry)}`;
  const keyOf = (step: Step, entry: string): string => bendStepKey(files, entry, root, [step, ...tools]);
  return {
    isDone: (step, entry) => {
      const [name, key] = [nameOf(step, entry), keyOf(step, entry)];
      if (last[name] !== key) return false;
      keys.set(name, key);
      return true;
    },
    passed: (step, entry) => {
      keys.set(nameOf(step, entry), keyOf(step, entry));
    },
    keys: () => Object.fromEntries([...keys].sort(([a], [b]) => (a < b ? -1 : 1))),
  };
}
