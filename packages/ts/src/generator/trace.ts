/**
 * What a build asks of the disk, counted: how many files it reads, how often it asks how one stands, and how long it waits. Printed
 * when BEND_TS_TRACE is set. It counts bend-ts's own questions; those of TypeScript, of Bend and of loading modules aren't in it.
 *
 * @module
 */
import type { Disk, Files } from "@bend-bridge/core/host";

/** What is counted: a text read, a question of how a file stands or which file it is, a folder listed, a file written or removed. */
type Kind = "read" | "asked" | "listed" | "written";

export type Trace = {
  /** `files`, with every call counted. */
  readonly files: (files: Files) => Files;
  /** `disk`, with every question counted. */
  readonly disk: (disk: Disk) => Disk;
  /** What was counted so far, as a line. The wait is the time with at least one question open, so those asked side by side count once. */
  readonly line: () => string;
};

/** A trace that has counted nothing yet. `clock` gives milliseconds. */
export function traceOf(clock: () => number): Trace {
  const counts: Record<Kind, number> = { read: 0, asked: 0, listed: 0, written: 0 };
  const start = clock();
  let [open, since, waited] = [0, 0, 0];
  const enter = (kind: Kind): void => {
    counts[kind]++;
    if (open++ === 0) since = clock();
  };
  const leave = (): void => {
    if (--open === 0) waited += clock() - since;
  };
  const counted = <Given extends readonly unknown[], Got>(kind: Kind, ask: (...given: Given) => Got) => (...given: Given): Got => {
    enter(kind);
    try {
      return ask(...given);
    } finally {
      leave();
    }
  };
  const awaited = <Given extends readonly unknown[], Got>(kind: Kind, ask: (...given: Given) => Promise<Got>) => async (...given: Given): Promise<Got> => {
    enter(kind);
    try {
      return await ask(...given);
    } finally {
      leave();
    }
  };
  return {
    files: ({ read, write, remove, identity, real, passing }) => ({
      read: counted("read", read),
      write: counted("written", write),
      remove: counted("written", remove),
      identity: counted("asked", identity),
      real: counted("asked", real),
      passing,
    }),
    disk: ({ read, stateOf, list, named, realOf, changedAt }) => ({
      read: awaited("read", read),
      stateOf: awaited("asked", stateOf),
      list: awaited("listed", list),
      named: awaited("listed", named),
      realOf: awaited("asked", realOf),
      changedAt: awaited("asked", changedAt),
    }),
    line: () => `bend-ts trace: ${counts.read} text(s) read, ${counts.asked} question(s) of how a file stands, ${counts.listed} folder(s) listed, ${counts.written} file(s) written or removed; waited ${Math.round(waited)} ms for them, of ${Math.round(clock() - start)} ms`,
  };
}
