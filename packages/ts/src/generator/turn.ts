/**
 * One build of a config at a time: two would write the same files. A build that does its work holds a file with its process in it, and
 * another waits until that file is gone. A build that was killed holds nothing: its process isn't there any more.
 *
 * @module
 */
import type { Files } from "@bend-bridge/core/host";
import { BuildError } from "./build-error.ts";

/** What a build holds while it does its work. */
export type Turn = { readonly hasWaited: boolean; readonly end: () => void };

/** What taking a turn needs. `path` is the file held, `id` this process. `create` makes a file and is false when one is there. */
export type TurnTools = {
  readonly path: string;
  readonly id: number;
  readonly create: (path: string, text: string) => boolean;
  readonly files: Pick<Files, "read" | "remove">;
  readonly isRunning: (id: number) => boolean;
  readonly sleep: (ms: number) => Promise<void>;
};

/** How long a build waits before it looks again, in milliseconds. */
const STEP = 100;
/** How long a file may be there without its process in it: one is written right after it is made. */
const UNSAID = 1000;
/** How long a build waits for others in all: longer than any should take. */
const LIMIT = 60 * 60_000;

/** Wait for this build's turn. `onWait` is told which process has it, once. Throws {@link BuildError} when that one never ends. */
export async function takeTurn({ path, id, create, files, isRunning, sleep }: TurnTools, onWait: (id: number) => void): Promise<Turn> {
  let waited = 0;
  while (!create(path, String(id))) {
    const held = files.read(path);
    if (held === undefined) continue;
    if (held === "" ? waited >= UNSAID : !isRunning(Number(held))) {
      if (files.read(path) === held) files.remove(path);
      continue;
    }
    if (waited === 0) onWait(Number(held));
    if (waited >= LIMIT) throw new BuildError(`process ${held} has been building this project for over an hour; if that is no build, remove ${path} and build again (nothing was written)`);
    await sleep(STEP);
    waited += STEP;
  }
  return { hasWaited: waited > 0, end: () => { if (files.read(path) === String(id)) files.remove(path); } };
}
