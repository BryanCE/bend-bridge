/**
 * Runs tasks side by side, at most so many at once. It knows nothing of what a task does.
 *
 * @module
 */

/** Runs `task` once a place is free, and gives what it gives. `place` is that place's number, from 0: no other running task has it. */
export type Limiter = <Result>(task: (place: number) => Promise<Result>) => Promise<Result>;

/** A {@link Limiter} with `places` places, at least one. Tasks that wait start in the order they were given. */
export function atMost(places: number): Limiter {
  const free = Array.from({ length: Math.max(1, Math.floor(places)) }, (_, i) => i).toReversed();
  const waiting: ((place: number) => void)[] = [];
  const leave = (place: number): void => {
    const next = waiting.shift();
    if (next) next(place);
    else free.push(place);
  };
  return async (task) => {
    const place = free.pop() ?? (await new Promise<number>((enter) => { waiting.push(enter); }));
    try {
      return await task(place);
    } finally {
      leave(place);
    }
  };
}
