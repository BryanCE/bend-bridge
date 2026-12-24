// The proof step's own part: what the search calls false is false only when the installed Bend refuses the same proof in the same way.
import { expect, test } from "bun:test";
import type { BendLaw } from "../src/bend-term.ts";
import type { BendOutcome } from "../src/bend-failure.ts";
import type { CheckAnswer, ProofChecker, Refused } from "../src/proof-checker.ts";
import { searchProofs, type Searched } from "../src/search-proofs.ts";
import type { Files } from "../src/workspace.ts";

const LAW: BendLaw = { doc: [], name: "stays_pending", params: [], given: [], lhs: { t: "lit", text: "P.next()" }, rhs: { t: "lit", text: "T.Pending{}" }, type: "T.State" };

const mismatch = (expected: string, observed: string): Refused => {
  const outcome: BendOutcome = { kind: "mismatch", expected, observed, context: [], def: "L.stays_pending", line: 0 };
  return { kind: "refused", outcome, output: `expected: ${expected}\nobserved: ${observed}` };
};

/** A checker that gives every proof the same answer, and what it was asked about. */
const always = (answer: CheckAnswer): { readonly checker: ProofChecker; readonly asked: string[] } => {
  const asked: string[] = [];
  return {
    asked,
    checker: {
      check: (law, body) => {
        asked.push(`${law.name}\n${body.join("\n")}`);
        return Promise.resolve(answer);
      },
      goals: () => Promise.resolve(answer.kind === "accepted" ? { kind: "goals", goals: [] } : answer),
      typeOf: () => Promise.resolve(undefined),
      close: () => Promise.resolve(),
    },
  };
};

/** A disk with no file on it. */
const EMPTY: Files = { read: () => undefined, write: () => undefined, remove: () => undefined, identity: (path) => path, real: (path) => path, passing: (path) => path };

/** What the proof step says of {@link LAW}, which the search's own checker shows false. */
const searched = async (installed: ProofChecker): Promise<Searched> => {
  const { checker } = always(mismatch("T.Paid{}", "T.Pending{}"));
  return searchProofs({ files: EMPTY, found: "/app/found.bend", proofs: "/app/proofs.bend", laws: [LAW], defs: [], decls: new Map(), lemmas: [], checker, installed });
};

test("a law both refuse with the same two sides is false, and the installed Bend was asked about that very proof", async () => {
  const { checker, asked } = always(mismatch("T.Paid{}", "T.Pending{}"));
  const { refuted, open, doubted, found } = await searched(checker);
  expect(refuted).toMatchObject([{ law: LAW, when: [], left: "T.Paid{}", right: "T.Pending{}" }]);
  expect([open, doubted, found]).toEqual([[], [], []]);
  expect(asked).toEqual([`stays_pending\n${refuted[0]!.body.join("\n")}`]);
});

const DOUBTS: readonly (readonly [string, CheckAnswer, string])[] = [
  ["accepts the proof", { kind: "accepted" }, "ALL PROOFS CHECK"],
  ["runs out of time", { kind: "refused", outcome: { kind: "other", text: "ran out of time" }, output: "ran out of time" }, "ran out of time"],
  ["refuses it with other sides", mismatch("T.Failed{}", "T.Pending{}"), "expected: T.Failed{}\nobserved: T.Pending{}"],
];

test.each(DOUBTS)("a law is open, not false, where the installed Bend %s", async (_, answer, output) => {
  const { refuted, open, doubted } = await searched(always(answer).checker);
  expect(refuted).toEqual([]);
  expect(open).toEqual([{ law: LAW, output }]);
  expect(doubted).toEqual(["stays_pending"]);
});
