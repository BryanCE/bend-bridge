// What the turns of a search share: what Bend said before, the names of helper laws, and how many tries a law with many cases has.
import { describe, expect, test } from "bun:test";
import { readTerm, type Term } from "../../src/bend-read.ts";
import { printExpr } from "../../src/bend-term.ts";
import { emitFoundProofs, findProofs, readFoundProofs, type BendLaw, type CheckAnswer, type FoundProof, type GoalsAnswer, type SearchInput } from "../../src/index.ts";
import { nothingLearned, proofOf, type Budget } from "../../src/search/attempts.ts";
import { contextOf } from "../../src/search/context.ts";
import type { Rewrites } from "../../src/search/endings.ts";
import { givenTo, NO_USES } from "../../src/search/in-hand.ts";
import { BOOL, computed, decls, firstPayWins, law, madeUp, mismatch, NO_EARLIER, o, pending, ref, refundReturns } from "./fixtures.ts";

const LAWS = [firstPayWins, refundReturns];
const inputOf = (checker: SearchInput["checker"], laws: readonly BendLaw[] = LAWS): SearchInput => ({ laws, decls, lemmas: [], earlier: NO_EARLIER, checker, roles: new Map([["P.f.for_e", "for"]]), limit: 1 });

describe("what Bend said of a proof", () => {
  const proven = (l: BendLaw): FoundProof => ({ law: l, body: ["  {==}"], how: computed });

  test("is asked for once, until a law the proof names is proven or says something else", async () => {
    let asked = 0;
    const counting = madeUp(() => {
      asked++;
      return { kind: "other", text: "no" };
    });
    const context = contextOf(inputOf(counting));
    const body = [`  L.${refundReturns.name}(a)`];
    expect((await context.check(firstPayWins, body)).isNew).toBe(true);
    expect((await context.check({ ...firstPayWins, doc: ["Another doc."] }, body)).isNew).toBe(false);
    // The proof doesn't name this law, so it says nothing new.
    context.keep(proven({ ...refundReturns, name: "another" }));
    expect((await context.check(firstPayWins, body)).isNew).toBe(false);
    context.keep(proven(refundReturns));
    expect((await context.check(firstPayWins, body)).isNew).toBe(true);
    expect((await context.check(firstPayWins, body)).isNew).toBe(false);
    expect((await context.check({ ...firstPayWins, type: "T.Other" }, body)).isNew).toBe(true);
    expect(asked).toBe(3);
  });
});

describe("helper laws", () => {
  const stuck: BendLaw = { ...firstPayWins, name: "foo" };
  const types = { "P.f.for_e": "@events:List<&2, T.PaymentEvent> -> @seen:T.PaymentState -> T.PaymentState" };
  const stuckFrom = (start: string) => mismatch(`P.f.for_e(events, ${start})`, "P.g(events)", { events: "List<&2, T.PaymentEvent>" });
  const goal = stuckFrom("T.Failed{}");

  test("a helper law never takes the name of a law the developer has, though that one is still open", async () => {
    const names = new Set<string>();
    const checker = madeUp((l) => {
      names.add(l.name);
      // Another goal than the first law's: a helper law is stated once, for whichever law needs it first.
      return l.name.startsWith("foo.helper1") ? stuckFrom("T.Pending{}") : goal;
    }, types);
    const { open } = await findProofs(inputOf(checker, [stuck, { ...refundReturns, name: "foo.helper1" }]));
    expect(open.map((x) => x.law.name)).toEqual(["foo", "foo.helper1"]);
    expect(names).toContain("foo.helper2");
    expect([...names].filter((name) => name.startsWith("foo.helper1."))).toEqual(["foo.helper1.helper1"]);
  });

  test("one proven for a law that stays open is returned, and the next search starts from it", async () => {
    const asked: BendLaw[] = [];
    // Only the helper law is ever proven.
    const checker = madeUp((l, body) => {
      asked.push(l);
      return l.name === "foo.helper1" && body.join("") === "  {==}" ? undefined : goal;
    }, types);
    const first = await findProofs(inputOf(checker, [stuck]));
    expect(first.open.map((x) => x.law)).toEqual([stuck]);
    expect(first.found.map((f) => [f.law.name, f.helps?.name])).toEqual([["foo.helper1", "foo"]]);

    asked.length = 0;
    const earlier = readFoundProofs(emitFoundProofs(first.found, "./foo-laws.bend", "./foo.bend", o));
    const next = await findProofs({ ...inputOf(checker, [stuck]), earlier });
    expect(next.found.map(({ law: { name }, helps }) => [name, helps])).toEqual([["foo.helper1", stuck]]);
    // Checked once, and never stated again under another name.
    const [helper] = first.found;
    expect(asked.filter((l) => printExpr(l.lhs) === printExpr(helper!.law.lhs)).map((l) => l.name)).toEqual(["foo.helper1"]);
  });
});

test("a law with nine cases has as many tries for each as one with two", async () => {
  /** What is left of a budget of 20 where Bend takes the sixth rewrite of every arm, and nothing before it. */
  const leftAfter = async (l: BendLaw): Promise<number> => {
    const refused = { kind: "refused", outcome: mismatch("P.f(x)", "x"), output: "" } as const;
    const isClosed = (body: readonly string[]): boolean => body.some((line) => line.includes("%5"));
    const checker: SearchInput["checker"] = {
      check: (_, body): Promise<CheckAnswer> => Promise.resolve(isClosed(body) ? { kind: "accepted" } : refused),
      goals: (_, body): Promise<GoalsAnswer> => {
        const goals = body.flatMap((text, line) => (text.endsWith("?TODO") ? [{ expected: "P.f(x)", observed: "x", type: "T.Size", context: [], line }] : []));
        return Promise.resolve(isClosed(body) || !body.some((line) => line.includes("{==}")) ? { kind: "goals", goals } : refused);
      },
      typeOf: () => Promise.resolve(undefined),
    };
    const context = contextOf(inputOf(checker, [l]));
    const rewrites: Rewrites = async function* () {
      for (let i = 0; i < 6; i++) yield await Promise.resolve([{ line: `%${i}`, ...NO_USES }]);
    };
    const patterns = context.ways.cases(l.params[0]?.type ?? "") ?? [];
    const budget: Budget = { left: 20 };
    const made = await proofOf(context, l, [[{ on: "x", patterns }]], [{ rewrites }], nothingLearned(), budget);
    expect(made).toMatchObject({ how: { method: "cases", on: ["x"] } });
    return budget.left;
  };
  const two = await leftAfter(law("two_cases", { x: BOOL }, pending, pending));
  // `{==}` alone, the goals of the split, and five rewrites Bend refuses in each arm.
  expect(two).toBeCloseTo(20 - 1 - 1 - 5);
  expect(await leftAfter(law("nine_cases", { x: ref("Nine") }, pending, pending))).toBeCloseTo(two);
});

test("what a call carries is read through any number of constructors, and only where the other call has the same ones", () => {
  const read = (text: string): Term => {
    const term = readTerm(text);
    if (!term) throw new Error(`not read: ${text}`);
    return term;
  };
  const by = read("P.loop(xs, T.H{p, Some{d <> ds}, []})");
  if (by.t !== "call") throw new Error("not a call");
  const given = (x: string): Readonly<Record<string, Term>> => Object.fromEntries(givenTo(by, read(x), new Set(["xs", "p", "d", "ds"])) ?? []);
  expect(given("P.loop(rest, T.H{[a], Some{P.next(d) <> ds}, []})")).toEqual({ xs: read("rest"), p: read("[a]"), d: read("P.next(d)"), ds: read("ds") });
  expect(given("P.loop(rest, T.H{p, None{}, []})")).toEqual({ xs: read("rest"), p: read("p") });
  expect(given("P.loop(rest, h)")).toEqual({ xs: read("rest") });
  expect(givenTo(by, read("P.other(rest, h)"), new Set(["xs"]))).toBeUndefined();
});
