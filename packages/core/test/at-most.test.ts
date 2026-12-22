// The limiter: how many tasks run at once, which place each has, and that one that fails gives its place back.
import { expect, test } from "bun:test";
import { atMost } from "../src/index.ts";

/** Resolves on a later turn of the event loop. */
const later = (): Promise<void> => new Promise((done) => { setTimeout(done, 1); });

test("no more tasks run at once than there are places, and no two running ones share a place", async () => {
  const inTurn = atMost(3);
  const running = new Set<number>();
  let most = 0;
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => inTurn(async (place) => {
    expect(running.has(place)).toBe(false);
    running.add(place);
    most = Math.max(most, running.size);
    await later();
    running.delete(place);
    return i;
  })));
  expect(results).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect(most).toBe(3);
});

test("tasks that wait start in the order they were given, and one that fails gives its place back", async () => {
  const inTurn = atMost(0);
  const started: number[] = [];
  const tasks = [0, 1, 2].map((i) => inTurn(async () => {
    started.push(i);
    await later();
    if (i === 0) throw new Error("no");
    return i;
  }));
  expect(await Promise.allSettled(tasks)).toMatchObject([{ status: "rejected" }, { status: "fulfilled", value: 1 }, { status: "fulfilled", value: 2 }]);
  expect(started).toEqual([0, 1, 2]);
});
