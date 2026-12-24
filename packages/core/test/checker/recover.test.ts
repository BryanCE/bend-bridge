// What the loaded checker does where its thread has no answer: the installed Bend is asked, once, and the next check has a new thread.
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { startWorker, threadOf } from "../../src/bend-thread.ts";
import { openBendChecker, openLoadedChecker, type ProofChecker } from "../../src/index.ts";
import type { StartBend } from "../../src/host.ts";
import { inputFor, installed, moduleFolder } from "./checkers.ts";
import { lawOf } from "./recorded.ts";

const TIMEOUT = 600_000;
const FOLDER = moduleFolder("recover");

const RIGHT = lawOf("law L.right:\n  {P.up(2n, 0n) == 2n : Nat}");
const WRONG = lawOf("law L.wrong:\n  {P.up(2n, 0n) == 3n : Nat}");
/** Needs far more stack than any thread has. */
const DEEP = lawOf("law L.deep:\n  {P.up(1000000n, 0n) == 1000000n : Nat}");
/** Four thousand million steps. */
const ENDLESS = lawOf("law L.endless:\n  {P.count(4000000000n, 0n) == 0n : Nat}");
const BY_COMPUTATION = ["  {==}"];

const ACCEPTED = { kind: "accepted" } as const;
const MISMATCH = { kind: "refused", outcome: { kind: "mismatch" } } as const;

/** An installed Bend that accepts everything, so that an answer shows who gave it. */
const accepts: StartBend = () => Promise.resolve({ ok: true, out: "ALL PROOFS CHECK" });

const opened: ProofChecker[] = [];
afterEach(() => Promise.all(opened.splice(0).map((checker) => checker.close())));

/** A loaded checker, the threads it started, and how often it asked the installed Bend. */
function watched(bend: StartBend, limit?: number) {
  const threads: Worker[] = [];
  let asked = 0;
  const count: StartBend = (...run) => {
    asked++;
    return bend(...run);
  };
  const checker = openLoadedChecker(inputFor(FOLDER, count, limit), () => {
    const worker = startWorker();
    threads.push(worker);
    return threadOf(worker);
  });
  opened.push(checker);
  return { check: (law: typeof RIGHT) => checker.check(law, BY_COMPUTATION, []), close: checker.close, threads, asked: () => asked };
}

/** Long enough for the thread to be in the middle of a check that never ends. */
const underWay = () => new Promise((done) => { setTimeout(done, 500); });

test("a proof too deep for the thread gets the installed Bend's answer", async () => {
  const { check, threads, asked } = watched(installed);
  const real = await openBendChecker(inputFor(FOLDER)).check(DEEP, BY_COMPUTATION, []);
  expect(await check(DEEP)).toEqual(real);
  expect(asked()).toBe(1);
  expect(await check(RIGHT)).toEqual(ACCEPTED);
  expect(await check(WRONG)).toMatchObject(MISMATCH);
  expect({ asked: asked(), threads: threads.length }).toEqual({ asked: 1, threads: 2 });
}, TIMEOUT);

test("a check that never ends is stopped, and is neither accepted nor called false", async () => {
  const { check, threads, asked } = watched(installed, 3000);
  expect(await check(ENDLESS)).toEqual({ kind: "refused", outcome: { kind: "other", text: "ran out of time" }, output: "ran out of time" });
  expect(asked()).toBe(1);
  expect(await check(RIGHT)).toEqual(ACCEPTED);
  expect(await check(WRONG)).toMatchObject(MISMATCH);
  expect({ asked: asked(), threads: threads.length }).toEqual({ asked: 1, threads: 2 });
}, TIMEOUT);

test("a thread that dies in a check is replaced", async () => {
  const { check, threads, asked } = watched(accepts);
  expect(await check(WRONG)).toMatchObject(MISMATCH);
  const answer = check(ENDLESS);
  await underWay();
  await threads[0]!.terminate();
  expect(await answer).toEqual(ACCEPTED);
  expect(await check(WRONG)).toMatchObject(MISMATCH);
  expect({ asked: asked(), threads: threads.length }).toEqual({ asked: 1, threads: 2 });
}, TIMEOUT);

test("checks that wait while a thread dies are answered by the next one", async () => {
  const { check, threads, asked } = watched(accepts);
  await check(RIGHT);
  const answers = [ENDLESS, WRONG, WRONG].map(check);
  await underWay();
  await threads[0]!.terminate();
  const [endless, ...waited] = await Promise.all(answers);
  expect(endless).toEqual(ACCEPTED);
  for (const answer of waited) expect(answer).toMatchObject(MISMATCH);
  expect({ asked: asked(), threads: threads.length }).toEqual({ asked: 1, threads: 2 });
}, TIMEOUT);

test("a thread that dies between two checks is replaced", async () => {
  const { check, threads } = watched(accepts);
  await check(RIGHT);
  await threads[0]!.terminate();
  await check(RIGHT);
  expect(await check(WRONG)).toMatchObject(MISMATCH);
  expect(threads).toHaveLength(2);
}, TIMEOUT);

test("a thread whose code can't run is an error, not a slow build", async () => {
  const missing = pathToFileURL(join(FOLDER, "no-such-worker.js"));
  const checker = openLoadedChecker(inputFor(FOLDER, accepts), () => threadOf(new Worker(missing)));
  opened.push(checker);
  const failed = await checker.check(RIGHT, BY_COMPUTATION, []).then(() => undefined, String);
  expect(failed).toContain("the thread that runs Bend's checker could not start");
}, TIMEOUT);

test("closing ends the check under way, and later ones", async () => {
  const { check, close, asked } = watched(accepts);
  await check(RIGHT);
  const ended = check(ENDLESS).then(() => undefined, String);
  await underWay();
  await close();
  expect(await ended).toContain("this checker is closed");
  expect(await check(RIGHT).then(() => undefined, String)).toContain("this checker is closed");
  expect(asked()).toBe(0);
}, TIMEOUT);
