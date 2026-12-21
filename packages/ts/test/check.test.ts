// The property runner: laws against the original, the original against its candidate, shrunk and seeded.
import { describe, expect, test } from "bun:test";
import type { Decl, K } from "@bend-bridge/core";
import { BendRuntimeError, eq, law, NAT_MAX, type Nat } from "../src/runtime/index.ts";
import { generator, runChecks, same } from "../src/runtime/check.ts";
import { parseReport } from "../src/generator/checks.ts";

const NAT: K = { k: "num", bend: "Nat" };
const STATE: K = { k: "ref", name: "S" };
const decls: Decl[] = [{
  kind: "union", name: "S", bendName: "S", tsExpr: "App.S", tagKey: "status",
  cases: [{ tag: "open", ctor: "Open", fields: [] }, { tag: "paid", ctor: "Paid", fields: [{ ts: "cents", bend: "cents", type: NAT }] }],
}];
type S = { status: "open" } | { status: "paid"; cents: Nat };
const pay = (s: S, n: Nat): S => (s.status === "open" ? { status: "paid", cents: n } : s);
const base = { decls, seed: 7, runs: 200 };

const tagged = (name: string, tags: readonly string[]): Decl => ({
  kind: "union", name, bendName: name, tsExpr: `App.${name}`, tagKey: "tag",
  cases: tags.map((tag) => ({ tag, ctor: tag.toUpperCase(), fields: [] })),
});
type Tagged = { tag: string };
const LEFT = ["a", "b", "c", "d"];
const RIGHT = ["x", "y", "z"];
const UNIONS = [tagged("L", LEFT), tagged("R", RIGHT)];
const PAIR: K[] = [{ k: "ref", name: "L" }, { k: "ref", name: "R" }];

/** Compare two unions with a spy original: the entry, and the tag pairs the spy saw. */
const spyOnPairs = (runs: number) => {
  const seen: [string, string][] = [];
  const original = (l: Tagged, r: Tagged): number => { seen.push([l.tag, r.tag]); return 0; };
  const report = runChecks({ decls: UNIONS, seed: 7, runs, laws: [], compare: [{ name: "f", params: PAIR, original, candidate: () => 0 }] });
  return { entry: report.compared[0]!, seen };
};

describe("runChecks on every case", () => {
  test("every pair of two unions' cases runs when the pairs fit in the runs", () => {
    const { entry, seen } = spyOnPairs(200);
    expect(new Set(seen.map(String)).size).toBe(12);
    expect(entry).toMatchObject({ ok: true, cases: 200, pairs: { covered: 12, of: 12 } });
  });

  test("when the pairs don't fit, every case of each parameter still runs", () => {
    const { entry, seen } = spyOnPairs(5);
    expect(new Set(seen.map(([l]) => l))).toEqual(new Set(LEFT));
    expect(new Set(seen.map(([, r]) => r))).toEqual(new Set(RIGHT));
    expect(entry.pairs.of).toBe(12);
    expect(entry.pairs.covered).toBeLessThan(12);
  });

  test("a Nat parameter always sees 0, 1 and the largest", () => {
    for (const [seed, runs] of [[1, 1], [2, 200], [3, 3]] as const) {
      const seen = new Set<number>();
      const original = (n: number): number => { seen.add(n); return n; };
      runChecks({ decls: [], seed, runs, laws: [], compare: [{ name: "id", params: [NAT], original, candidate: (n: number) => n }] });
      expect([0, 1, NAT_MAX].filter((n) => seen.has(n))).toEqual([0, 1, NAT_MAX]);
    }
  });

  test("a candidate wrong on one pair of cases fails for every seed", () => {
    const original = (_l: Tagged, _r: Tagged): number => 0;
    const candidate = (l: Tagged, r: Tagged): number => (l.tag === "c" && r.tag === "y" ? 1 : 0);
    for (let seed = 1; seed <= 20; seed++) {
      const report = runChecks({ decls: UNIONS, seed, runs: 12, laws: [], compare: [{ name: "f", params: PAIR, original, candidate }] });
      expect(report.compared[0]).toMatchObject({ ok: false, args: '{ "tag": "c" }, { "tag": "y" }' });
    }
  });
});

describe("runChecks", () => {
  test("a law that holds passes; one that doesn't fails on a shrunk case", () => {
    const r = runChecks({
      ...base, compare: [],
      laws: [
        { name: "holds", params: [NAT], law: law((n: Nat) => eq(pay(pay({ status: "open" }, n), 1), { status: "paid", cents: n })) },
        { name: "wrong", params: [NAT], law: law((n: Nat) => eq(pay({ status: "open" }, n), { status: "paid", cents: 0 })) },
      ],
    });
    expect(r.laws[0]).toEqual({ name: "holds", cases: 200, pairs: { covered: 3, of: 3 }, ok: true });
    expect(r.laws[1]).toEqual({ name: "wrong", cases: 200, pairs: { covered: 2, of: 3 }, ok: false, args: "1", why: 'left side { "status": "paid", "cents": 1 } isn\'t the right side { "status": "paid", "cents": 0 }' });
  });

  test("a candidate that disagrees with the original is caught, shrunk to the smallest disagreement", () => {
    const wrong = (s: S, n: Nat): S => (s.status === "open" ? { status: "paid", cents: n > 10 ? n - 1 : n } : s);
    const r = runChecks({ ...base, laws: [], compare: [{ name: "pay", params: [STATE, NAT], original: pay, candidate: wrong }] });
    expect(r.compared[0]).toMatchObject({ name: "pay", ok: false, args: '{ "status": "open" }, 11', why: 'your TS returned { "status": "paid", "cents": 11 }, the translation { "status": "paid", "cents": 10 }' });
  });

  test("a Bend stop where the TS returned is a disagreement, never agreement", () => {
    const stops = (s: S, n: Nat): S => { if (n > 1000) throw new BendRuntimeError("pay", "bend: a Nat past the largest immediate 2^48-1", n); return pay(s, n); };
    const r = runChecks({ ...base, laws: [], compare: [{ name: "pay", params: [STATE, NAT], original: pay, candidate: stops }] });
    expect(r.compared[0]).toMatchObject({ ok: false, args: '{ "status": "open" }, 1001' });
    expect(r.compared[0]!.ok === false && r.compared[0]!.why).toStartWith("the translation stopped where your TS returned");
  });

  test("the same seed gives the same cases", () => {
    const g = generator(new Map(decls.map((d) => [d.name, d])));
    let a = 1, b = 1;
    const ra = () => ((a = (a * 16807) % 2147483647) / 2147483647);
    const rb = () => ((b = (b * 16807) % 2147483647) / 2147483647);
    expect(Array.from({ length: 50 }, () => g.value(STATE, ra))).toEqual(Array.from({ length: 50 }, () => g.value(STATE, rb)));
  });

  test("equality is structural: Dates by time, Maps by entries, an absent field equals undefined", () => {
    expect(same({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(same(new Date(5), new Date(5))).toBe(true);
    expect(same(new Map([["k", [1]]]), new Map([["k", [1]]]))).toBe(true);
    expect(same([1, 2], [1, 2, 3])).toBe(false);
    expect(same({ a: 1 }, { a: "1" })).toBe(false);
  });

  test("the report is parsed at the boundary: app output around it is ignored, a bad report is refused", () => {
    const r = runChecks({ ...base, laws: [], compare: [{ name: "pay", params: [STATE, NAT], original: pay, candidate: pay }] });
    expect(parseReport(`app log line\nbend-ts-report ${JSON.stringify(r)}\nmore output`)).toEqual(r);
    expect(parseReport("no report here")).toBe("the property runner printed no report");
    expect(parseReport('bend-ts-report {"seed":1,"laws":[{"name":1}],"compared":[]}')).toBe("a law in the report has the wrong shape");
    expect(parseReport('bend-ts-report {"seed":1,"laws":[],"compared":[{"name":"pay","cases":1,"agreed":1,"ok":true}]}')).toBe("a comparison in the report has the wrong shape");
  });
});
