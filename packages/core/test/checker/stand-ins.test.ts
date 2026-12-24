// The two checkers over a disk, a Bend and a thread held in memory: how many checks run at once, and who answers what.
import { expect, test } from "bun:test";
import { openBendChecker, openLoadedChecker, type CheckerInput, type CheckerThread } from "../../src/index.ts";
import type { Files, StartBend } from "../../src/host.ts";
import { lawOf } from "./recorded.ts";

const LAW = lawOf("law L.right:\n  {P.up(2n, 0n) == 2n : Nat}");
const BODY = ["  {==}"];
const ACCEPTED = { kind: "accepted" } as const;

/** Files that are only these, by path, and Bend's own library, empty. */
function inMemory(held: Map<string, string>): Files {
  let named = 0;
  return {
    read: (path) => held.get(path) ?? (path.endsWith("/base.bend") ? "" : undefined),
    write: (path, text) => { held.set(path, text); },
    remove: (path) => { held.delete(path); },
    identity: (path) => path,
    real: (path) => path,
    passing: (path) => `${path}.${++named}`,
  };
}

const MODULE = new Map([["/app/proven-ts.bend", "import Base\n"], ["/app/types.bend", "import Base\n"], ["/app/nat.bend", ""], ["/app/string.bend", ""], ["/app/list.bend", ""]]);

const inputWith = (bend: StartBend, atOnce: number): CheckerInput => ({
  files: inMemory(new Map(MODULE)),
  bend,
  folder: "/app",
  module: "./proven-ts.bend",
  imports: { types: "./types.bend", int: undefined, lemmas: "./nat.bend", strings: "./string.bend", lists: "./list.bend" },
  limit: 1000,
  atOnce,
});

test.each([1, 3])("the installed Bend runs %i check(s) at once, and no more", async (atOnce) => {
  let running = 0;
  let most = 0;
  const bend: StartBend = async () => {
    most = Math.max(most, ++running);
    await Promise.resolve();
    running--;
    return { ok: true, out: "ALL PROOFS CHECK" };
  };
  const checker = openBendChecker(inputWith(bend, atOnce));
  expect(await Promise.all(Array.from({ length: 8 }, () => checker.check(LAW, BODY, [])))).toEqual(Array.from({ length: 8 }, () => ACCEPTED));
  expect(most).toBe(atOnce);
});

/** A loaded checker whose threads give `answers`, one after the other, once each is open; with what it asked and stopped. */
function loadedWith(answers: Awaited<ReturnType<CheckerThread["ask"]>>[]) {
  const seen = { started: 0, stopped: 0, installed: 0 };
  const bend: StartBend = () => {
    seen.installed++;
    return Promise.resolve({ ok: true, out: "ALL PROOFS CHECK" });
  };
  const checker = openLoadedChecker(inputWith(bend, 1), () => {
    seen.started++;
    return {
      ask: (question) => Promise.resolve(question.kind === "open" ? { kind: "ready" } : answers.shift()),
      stop: () => {
        seen.stopped++;
        return Promise.resolve();
      },
    };
  });
  return { checker, seen };
}

test("what the thread answers is not asked of the installed Bend, and closing stops the thread", async () => {
  const { checker, seen } = loadedWith([ACCEPTED, ACCEPTED]);
  expect(await checker.check(LAW, BODY, [])).toEqual(ACCEPTED);
  expect(await checker.check(LAW, BODY, [])).toEqual(ACCEPTED);
  await checker.close();
  expect(seen).toEqual({ started: 1, stopped: 1, installed: 0 });
});

test("where the thread has no answer the installed Bend gives it, and the next check has a new thread", async () => {
  const { checker, seen } = loadedWith([undefined, ACCEPTED]);
  expect(await checker.check(LAW, BODY, [])).toEqual(ACCEPTED);
  expect(await checker.check(LAW, BODY, [])).toEqual(ACCEPTED);
  expect(seen).toEqual({ started: 2, stopped: 1, installed: 1 });
  await checker.close();
});
