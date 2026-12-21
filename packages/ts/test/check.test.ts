// The property runner: laws against the original, the original against its candidate, shrunk and seeded.
import { describe, expect, test } from "bun:test";
import type { Decl, K } from "@bend-bridge/core";
import { BendRuntimeError, eq, law, type Nat } from "../src/runtime/index.ts";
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

describe("runChecks", () => {
  test("a law that holds passes; one that doesn't fails on a shrunk case", () => {
    const r = runChecks({
      ...base, compare: [],
      laws: [
        { name: "holds", params: [NAT], law: law((n: Nat) => eq(pay(pay({ status: "open" }, n), 1), { status: "paid", cents: n })) },
        { name: "wrong", params: [NAT], law: law((n: Nat) => eq(pay({ status: "open" }, n), { status: "paid", cents: 0 })) },
      ],
    });
    expect(r.laws[0]).toEqual({ name: "holds", cases: 200, ok: true });
    expect(r.laws[1]).toEqual({ name: "wrong", cases: 200, ok: false, args: "1", why: 'left side { "status": "paid", "cents": 1 } isn\'t the right side { "status": "paid", "cents": 0 }' });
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
  });
});
