// The property runner: laws against the original, the original against its reading and its candidate, shrunk and seeded.
import { describe, expect, mock, test } from "bun:test";
import { hostToJson, lawAsFn, type Decl, type HostFn, type HostLaw, type K, type OpName, type Stmt, type Value } from "@bend-bridge/core";
import { BendRuntimeError, bind, eq, implies, int, law, NAT_MAX, type BendInt, type Int, type Nat } from "../src/runtime/index.ts";
import { caseRows, generator, LOOP_BOUND_MAX, type Drawn } from "../src/runtime/cases.ts";
import { runChecks } from "../src/runtime/check.ts";
import { same, sameOf } from "../src/runtime/equality.ts";
import { parseReport } from "../src/generator/checks.ts";

const NAT: K = { k: "num", bend: "Nat" };
const INT: K = { k: "num", bend: "Int" };
const STATE: K = { k: "ref", name: "S" };
/** A parameter that bounds no loop: any value of `k`. */
const any = (k: K): Drawn => ({ k, boundsLoop: false });
const decls: Decl[] = [{
  kind: "union", name: "S", bendName: "S", tsExpr: "App.S", tagKey: "status",
  cases: [{ tag: "open", ctor: "Open", fields: [] }, { tag: "paid", ctor: "Paid", fields: [{ ts: "cents", bend: "cents", type: NAT }] }],
}];
type S = { status: "open" } | { status: "paid"; cents: Nat };
const pay = (s: S, n: Nat): S => (s.status === "open" ? { status: "paid", cents: n } : s);

const at = "pay.ts:1";
const read = (name: string): Value => ({ v: "var", name, at });
/** The reading of a function `name` that returns `value`. */
const reads = (name: string, params: HostFn["params"], ret: K, value: Value): HostFn => ({ id: `pay.ts#${name}`, name, doc: [], params, ret, body: [{ s: "return", value, at }], at });
/** `pay` as bend-ts reads it. */
const payRead: HostFn = {
  ...reads("pay", [{ name: "s", k: STATE }, { name: "n", k: NAT }], STATE, read("s")),
  body: [
    { s: "branch", on: "s", arms: [{ tags: ["open"], body: [{ s: "return", value: { v: "make", type: STATE, tag: "paid", fields: new Map([["cents", read("n")]]), at }, at }] }], otherwise: [], at },
    { s: "return", value: read("s"), at },
  ],
};
const base = { decls, reading: hostToJson([payRead]), seed: 7, runs: 200 };

const tagged = (name: string, tags: readonly string[]): Decl => ({
  kind: "union", name, bendName: name, tsExpr: `App.${name}`, tagKey: "tag",
  cases: tags.map((tag) => ({ tag, ctor: tag.toUpperCase(), fields: [] })),
});
type Tagged = { tag: string };
const LEFT = ["a", "b", "c", "d"];
const RIGHT = ["x", "y", "z"];
const UNIONS = [tagged("L", LEFT), tagged("R", RIGHT)];
const PAIR: K[] = [{ k: "ref", name: "L" }, { k: "ref", name: "R" }];
/** The reading of a function of `PAIR` that always returns 0. */
const zero = reads("f", PAIR.map((k, i) => ({ name: `p${i}`, k })), NAT, { v: "lit", k: NAT, value: 0, at });

/** Compare two unions with a spy original: the entry, and the tag pairs the spy saw. */
const spyOnPairs = (runs: number) => {
  const seen: [string, string][] = [];
  const original = (l: Tagged, r: Tagged): number => { seen.push([l.tag, r.tag]); return 0; };
  const report = runChecks({ decls: UNIONS, reading: hostToJson([zero]), seed: 7, runs, laws: [], compare: [{ name: "f", fn: zero.id, canThrow: false, params: PAIR.map(any), original, candidate: () => 0 }] });
  return { entry: report.compared[0]!, seen };
};

describe("runChecks on every case", () => {
  test("every pair of two unions' cases runs when the pairs fit in the runs", () => {
    const { entry, seen } = spyOnPairs(200);
    expect(new Set(seen.map(String)).size).toBe(12);
    // There are no other inputs, so none comes twice.
    expect(seen).toHaveLength(12);
    expect(entry).toMatchObject({ ok: true, cases: 12, pairs: { covered: 12, of: 12 } });
  });

  test("when the pairs don't fit, every case of each parameter still runs", () => {
    const { entry, seen } = spyOnPairs(5);
    expect(new Set(seen.map(([l]) => l))).toEqual(new Set(LEFT));
    expect(new Set(seen.map(([, r]) => r))).toEqual(new Set(RIGHT));
    expect(entry.pairs.of).toBe(12);
    expect(entry.pairs.covered).toBeLessThan(12);
  });

  test("a Nat parameter always sees 0, 1 and the largest", () => {
    const id = reads("id", [{ name: "n", k: NAT }], NAT, read("n"));
    for (const [seed, runs] of [[1, 1], [2, 200], [3, 3]] as const) {
      const seen = new Set<number>();
      const original = (n: number): number => { seen.add(n); return n; };
      runChecks({ decls: [], reading: hostToJson([id]), seed, runs, laws: [], compare: [{ name: "id", fn: id.id, canThrow: false, params: [any(NAT)], original, candidate: (n: number) => n }] });
      expect([0, 1, NAT_MAX].filter((n) => seen.has(n))).toEqual([0, 1, NAT_MAX]);
    }
  });

  test("a candidate wrong on one pair of cases fails for every seed", () => {
    const original = (_l: Tagged, _r: Tagged): number => 0;
    const candidate = (l: Tagged, r: Tagged): number => (l.tag === "c" && r.tag === "y" ? 1 : 0);
    for (let seed = 1; seed <= 20; seed++) {
      const report = runChecks({ decls: UNIONS, reading: hostToJson([zero]), seed, runs: 12, laws: [], compare: [{ name: "f", fn: zero.id, canThrow: false, params: PAIR.map(any), original, candidate }] });
      expect(report.compared[0]).toMatchObject({ ok: false, args: '{ "tag": "c" }, { "tag": "y" }' });
    }
  });
});

describe("runChecks on a parameter that bounds a loop", () => {
  const bounding = (k: K): Drawn => ({ k, boundsLoop: true });

  test("a function with a counted loop is compared on all its inputs, each bound at most 64", () => {
    const seen: number[] = [];
    const twice = (n: number): number => {
      seen.push(n);
      let total = 0;
      for (let i = 0; i < n; i++) total += 2;
      return total;
    };
    const lit = (value: number): Value => ({ v: "lit", k: NAT, value, at });
    const twiceRead: HostFn = {
      ...reads("twice", [{ name: "n", k: NAT }], NAT, read("total")),
      body: [
        { s: "let", name: "total", k: NAT, value: lit(0), at },
        { s: "count", index: "i", from: lit(0), to: read("n"), body: [{ s: "set", name: "total", value: { v: "op", op: "nat.add", args: [read("total"), lit(2)], at }, at }], at },
        { s: "return", value: read("total"), at },
      ],
    };
    const report = runChecks({ ...base, reading: hostToJson([twiceRead]), laws: [], compare: [{ name: "twice", fn: twiceRead.id, canThrow: false, params: [bounding(NAT)], original: twice, candidate: (n: number) => n * 2 }] });
    expect(report.compared[0]).toEqual({ name: "twice", cases: 65, pairs: { covered: 3, of: 3 }, reading: 65, agreed: 65, beyondBend: 0, beyondExact: 0, ok: true });
    expect(seen).toEqual(Array.from({ length: LOOP_BOUND_MAX + 1 }, (_, n) => n));
  });

  test("a law's bound is drawn small, and its other parameters as before", () => {
    const seen: [number, number][] = [];
    const holds = law((n: Nat, other: Nat) => { seen.push([n, other]); return eq(n, n); });
    expect(runChecks({ ...base, compare: [], laws: [{ name: "l", params: [bounding(NAT), any(NAT)], law: holds }] }).laws[0]).toMatchObject({ ok: true, cases: 200 });
    expect(Math.max(...seen.map(([n]) => n))).toBe(LOOP_BOUND_MAX);
    expect(Math.max(...seen.map(([, other]) => other))).toBe(NAT_MAX);
  });

  test("every whole number inside it is small: in fields, items and optionals, an Int on both sides of 0", () => {
    const U32: K = { k: "num", bend: "U32" };
    const nested: Decl = { kind: "record", name: "R", bendName: "R", tsExpr: "App.R", ctor: "R", fields: [
      { ts: "tries", bend: "tries", type: { k: "maybe", inner: U32, style: "undefined" } },
      { ts: "deltas", bend: "deltas", type: { k: "array", item: INT } },
      { ts: "state", bend: "state", type: STATE },
    ] };
    const numbers: number[] = [];
    const collect = (x: unknown): void => {
      if (typeof x === "number") numbers.push(x);
      else if (typeof x === "object" && x !== null) Object.values(x).forEach(collect);
    };
    const holds = law((r: object) => { collect(r); return eq(0, 0); });
    runChecks({ ...base, decls: [...decls, nested], compare: [], laws: [{ name: "l", params: [bounding({ k: "ref", name: "R" })], law: holds }] });
    expect(numbers.length).toBeGreaterThan(200);
    expect(Math.max(...numbers)).toBeLessThanOrEqual(LOOP_BOUND_MAX);
    expect(Math.min(...numbers)).toBeLessThan(0);
    expect(Math.min(...numbers)).toBeGreaterThanOrEqual(-LOOP_BOUND_MAX);
  });
});

describe("runChecks", () => {
  test("a law that holds passes; one that doesn't fails on a shrunk case", () => {
    const r = runChecks({
      ...base, compare: [],
      laws: [
        { name: "holds", params: [any(NAT)], law: law((n: Nat) => eq(pay(pay({ status: "open" }, n), 1), { status: "paid", cents: n })) },
        { name: "wrong", params: [any(NAT)], law: law((n: Nat) => eq(pay({ status: "open" }, n), { status: "paid", cents: 0 })) },
      ],
    });
    expect(r.laws[0]).toEqual({ name: "holds", cases: 200, applied: 200, beyondExact: 0, pairs: { covered: 3, of: 3 }, ok: true });
    expect(r.laws[1]).toEqual({ name: "wrong", cases: 200, applied: 2, beyondExact: 0, pairs: { covered: 2, of: 3 }, ok: false, args: "1", why: 'left side { "status": "paid", "cents": 1 } isn\'t the right side { "status": "paid", "cents": 0 }' });
  });

  /** One law over a Nat, run: its report entry. */
  const runLaw = (holds: Parameters<typeof law<[Nat]>>[0]) => runChecks({ ...base, compare: [], laws: [{ name: "l", params: [any(NAT)], law: law(holds) }] }).laws[0]!;

  test("a law with a condition counts the cases the condition held on", () => {
    const entry = runLaw((a) => implies(a > 5, () => eq(pay({ status: "open" }, a), { status: "paid", cents: a })));
    expect(entry.ok).toBe(true);
    expect(entry.applied).toBeGreaterThan(0);
    expect(entry.applied).toBeLessThan(entry.cases);
  });

  test("a law whose condition never holds fails: nothing was tested", () => {
    expect(runLaw((a) => implies(a < 0, () => eq(a, 0)))).toMatchObject({ ok: false, applied: 0, args: "(every case)", why: "the law's condition held on none of the 200 generated inputs, so nothing was tested" });
  });

  test("a claim false where its condition holds fails, shrunk to an input that meets the condition", () => {
    expect(runLaw((a) => implies(a > 5, () => eq(a, 0)))).toMatchObject({ ok: false, args: "6", why: "left side 6 isn't the right side 0" });
  });

  test("the claim runs only when the condition holds", () => {
    const claim = mock(() => eq(0, 0));
    const entry = runLaw((a) => implies(a === 1, claim));
    expect(entry.ok).toBe(true);
    expect(entry.applied).toBeGreaterThan(0);
    expect(claim).toHaveBeenCalledTimes(entry.applied);
  });

  test("a condition inside a condition: both must hold", () => {
    const entry = runLaw((a) => implies(a > 5, () => implies(a < 100, () => eq(a, 0))));
    expect(entry).toMatchObject({ ok: false, args: "6" });
  });

  /** `pay` compared with its reading and `candidate`: its report entry. */
  const comparePay = (candidate: (s: S, n: Nat) => S, original = pay, read = payRead) =>
    runChecks({ ...base, reading: hostToJson([read]), laws: [], compare: [{ name: "pay", fn: read.id, canThrow: false, params: [any(STATE), any(NAT)], original, candidate }] }).compared[0]!;

  test("a translation that differs from a reading that agrees is the translator's mistake, shrunk to the smallest disagreement", () => {
    const wrong = (s: S, n: Nat): S => (s.status === "open" ? { status: "paid", cents: n > 10 ? n - 1 : n } : s);
    expect(comparePay(wrong)).toMatchObject({
      name: "pay", ok: false, args: '{ "status": "open" }, 11',
      why: 'the Bend translation of pay differs from bend-ts\'s reading of it: the reading returned { "status": "paid", "cents": 11 }, the translation returned { "status": "paid", "cents": 10 }; this is a bug in bend-ts\'s translator, please report it',
    });
  });

  /** A TS function `payRead` misreads: on every `n` above 1000 it pays one less. */
  const paysLess = (s: S, n: Nat): S => (n > 1000 ? pay(s, n - 1) : pay(s, n));
  const MISREAD = {
    ok: false, args: '{ "status": "open" }, 1001',
    why: 'bend-ts read pay differently from your TypeScript: your TypeScript returned { "status": "paid", "cents": 1000 }, the reading returned { "status": "paid", "cents": 1001 }; this is a bug in bend-ts\'s TypeScript reader, please report it',
  };

  test("a reading that differs from the original is the reader's mistake, whatever the translation gives", () => {
    const entry = comparePay(pay, paysLess);
    expect(entry).toMatchObject(MISREAD);
    expect(entry.reading).toBeLessThan(entry.cases);
    expect(comparePay(paysLess, paysLess)).toMatchObject(MISREAD);
  });

  test("a reading with no value where the original has one, or the other way round, differs", () => {
    const stuck: HostFn = { ...payRead, body: [] };
    const noValue = comparePay(pay, pay, stuck);
    expect(noValue.ok === false && noValue.why).toStartWith('bend-ts read pay differently from your TypeScript: your TypeScript returned { "status": "paid", "cents": 0 }, the reading stopped (pay reaches its end without returning');
    const throws = (): S => { throw new Error("no"); };
    const onlyRead = comparePay(pay, throws);
    expect(onlyRead.ok === false && onlyRead.why).toStartWith('bend-ts read pay differently from your TypeScript: your TypeScript threw (no), the reading returned { "status": "paid", "cents": 0 }');
  });

  test("a throw in the original matches a reading that stops, and nothing is asked of the translation there", () => {
    const openOnly = (s: S, n: Nat): S => { if (s.status !== "open") throw new Error("already paid"); return pay(s, n); };
    const entry = comparePay(pay, openOnly, { ...payRead, body: payRead.body.slice(0, 1) });
    expect(entry).toMatchObject({ ok: true, cases: 200, reading: 200, beyondBend: 0 });
    expect(entry.agreed).toBeGreaterThan(0);
    expect(entry.agreed).toBeLessThan(200);
  });

  const NAT_LIMIT = "bend: a Nat past the largest immediate 2^48-1";

  /** A translation of `pay` that stops with `reason` on every `n` above `above`. */
  const stopping = (reason: string, above: number) => (s: S, n: Nat): S => { if (n > above) throw new BendRuntimeError("pay", reason, n); return pay(s, n); };

  test("a Bend stop where the TS returned is a disagreement, never agreement", () => {
    const entry = comparePay(stopping("bend: stack overflow", 1000));
    expect(entry).toMatchObject({ ok: false, args: '{ "status": "open" }, 1001', beyondBend: 0 });
    expect(entry.ok === false && entry.why).toContain('the reading returned { "status": "paid", "cents": 1001 }, the translation stopped (');
  });

  test("an input past compiled Bend's Nat limit is compared with the reading, and counted apart from the translation's", () => {
    const entry = comparePay(stopping(NAT_LIMIT, 1000));
    expect(entry).toMatchObject({ ok: true, cases: 200, reading: 200 });
    expect(entry.beyondBend).toBeGreaterThan(0);
    expect(entry.agreed + entry.beyondBend).toBe(200);
    expect(comparePay(stopping(NAT_LIMIT, 1000), paysLess)).toMatchObject(MISREAD);
  });

  test("a function with every input past the limit passes when the reading agreed on all of them", () => {
    expect(comparePay(stopping(NAT_LIMIT, -1))).toEqual({ name: "pay", cases: 200, pairs: { covered: 6, of: 6 }, reading: 200, agreed: 0, beyondBend: 200, beyondExact: 0, ok: true });
  });

  /** An `Int` function of one parameter, compared with its reading (`value`) and `candidate`: its report entry. */
  const compareInt = (name: string, value: Value, original: (a: Int) => Int, candidate: (a: Int) => Int) => {
    const read = reads(name, [{ name: "a", k: INT }], INT, value);
    return runChecks({ ...base, reading: hostToJson([read]), laws: [], compare: [{ name, fn: read.id, canThrow: false, params: [any(INT)], original, candidate }] }).compared[0]!;
  };
  const prev = (a: Int): Int => a - 1;
  const prevRead: Value = { v: "op", op: "int.sub", args: [read("a"), { v: "lit", k: INT, value: 1, at }], at };

  test("an Int result or argument past compiled Bend's limit is counted apart, as a Nat's is", () => {
    // Int.sub(-(2^48-1), 1) in Bend returns IntNeg{2^48-1}, which the codec refuses.
    const sub = bind("prev", (a: BendInt): BendInt => (a.$ === "IntNeg" ? { $: "IntNeg", n: a.n + 1 } : a.n === 0 ? { $: "IntNeg", n: 0 } : { $: "IntPos", n: a.n - 1 }), [int()], int());
    const result = compareInt("prev", prevRead, prev, sub);
    expect(result).toMatchObject({ ok: true, cases: 200, reading: 200 });
    expect(result.beyondBend).toBeGreaterThan(0);
    expect(result.agreed + result.beyondBend).toBe(200);
    const same = bind("same", (a: BendInt): BendInt => a, [int()], int());
    const argument = compareInt("prev", prevRead, prev, (a) => same(a - 1));
    expect(argument).toEqual(result);
  });

  test("-0 is 0 to the comparison and to a law, as === says", () => {
    const negate = (a: number): Int => -a;
    const translated = (a: Int): Int => 0 - a;
    expect(Object.is(negate(0), translated(0))).toBe(false);
    expect(compareInt("negate", { v: "op", op: "int.neg", args: [read("a")], at }, negate, translated)).toMatchObject({ ok: true, reading: 200, agreed: 200 });
    const zero = law((a: Int) => implies(a === 0, () => eq(negate(a), 0)));
    expect(runChecks({ ...base, compare: [], laws: [{ name: "zero", params: [any(INT)], law: zero }] }).laws[0]).toMatchObject({ ok: true });
  });

  test("the same seed gives the same cases", () => {
    const g = generator(new Map(decls.map((d) => [d.name, d])), false);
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
    expect(same({ a: -0 }, { a: 0 })).toBe(true);
    expect(same(NaN, NaN)).toBe(true);
    expect(same(NaN, 0)).toBe(false);
  });

  test("equality looks inside every kind of data, and calls nothing equal that it can't look inside", () => {
    const nested = (n: number) => new Map([["a", new Map([["b", [new Set([{ n }])]]])]]);
    expect([same(nested(1), nested(1)), same(nested(1), nested(2)), same(nested(-0), nested(0))]).toEqual([true, false, true]);
    expect([same(new Set([1, 2]), new Set([2, 1])), same(new Set([1]), new Set([2])), same(new Set([{ a: 1 }, { a: 1 }]), new Set([{ a: 1 }, { a: 2 }]))]).toEqual([true, false, false]);
    expect([same(new Set(), {}), same(new Map(), {}), same([], {}), same(new Date(0), {})]).toEqual([false, false, false, false]);
    expect([same(/a/, /b/), same(new Date(NaN), new Date(NaN)), same(new Date(NaN), new Date(0))]).toEqual([false, true, false]);
    // A hole is an item that is undefined, not one that is passed over.
    const hole: unknown[] = [];
    hole[1] = 1;
    expect([same(hole, [2, 1]), same([2, 1], hole), same(hole, [undefined, 1])]).toEqual([false, false, true]);
    // An own field named as one that every object inherits.
    expect([same({ toString: undefined }, {}), same({ constructor: 1 }, {})]).toEqual([true, false]);
    // An app class's instance is the data in its fields.
    class Money { constructor(readonly cents: number) {} }
    expect([same(new Money(1), { cents: 1 }), same(new Money(1), new Money(2))]).toEqual([true, false]);
  });

  test("a key an object map holds nothing at isn't a key it lacks, and a field that is undefined is", () => {
    const LIMITS: K = { k: "map", style: "record", helper: "map_from1", value: { k: "maybe", inner: NAT, style: "undefined" } };
    const box: Decl = { kind: "record", name: "Box", bendName: "Box", tsExpr: "App.Box", ctor: "Box", fields: [{ ts: "limits", bend: "limits", type: LIMITS }, { ts: "note", bend: "note", type: { k: "maybe", inner: NAT, style: "undefined" }, optional: true }] };
    const isSame = sameOf({ k: "array", item: { k: "ref", name: "Box" } }, new Map([["Box", box]]));
    expect(isSame([{ limits: { a: undefined } }], [{ limits: {} }])).toBe(false);
    expect(isSame([{ limits: { a: undefined }, note: undefined }], [{ limits: { a: undefined } }])).toBe(true);
    // A translation that drops such keys is wrong: how many keys the map has shows it.
    const kept = reads("kept", [{ name: "m", k: LIMITS }], LIMITS, read("m"));
    const drops = (m: Record<string, number | undefined>) => Object.fromEntries(Object.entries(m).filter(([, x]) => x !== undefined));
    const compare = (candidate: (m: Record<string, number | undefined>) => unknown) => runChecks({ ...base, reading: hostToJson([kept]), laws: [], compare: [{ name: "kept", fn: kept.id, canThrow: false, params: [any(LIMITS)], original: (m: unknown) => m, candidate }] }).compared[0]!;
    expect(compare((m) => ({ ...m }))).toMatchObject({ ok: true });
    expect(compare(drops)).toMatchObject({ ok: false });
  });

  test("the report is parsed at the boundary: app output around it is ignored, a bad report is refused", () => {
    const paidOnce = law((n: Nat) => implies(n > 0, () => eq(pay({ status: "open" }, n), { status: "paid", cents: n })));
    const r = runChecks({ ...base, laws: [{ name: "paidOnce", params: [any(NAT)], law: paidOnce }], compare: [{ name: "pay", fn: payRead.id, canThrow: false, params: [any(STATE), any(NAT)], original: pay, candidate: pay }] });
    expect(parseReport(`app log line\nbend-ts-report ${JSON.stringify(r)}\nmore output`)).toEqual(r);
    expect(parseReport("no report here")).toBe("the property runner printed no report");
    expect(parseReport('bend-ts-report {"seed":1,"laws":[{"name":1}],"compared":[]}')).toBe("a law in the report has the wrong shape");
    expect(parseReport('bend-ts-report {"seed":1,"laws":[],"compared":[{"name":"pay","cases":1,"pairs":{"covered":1,"of":1},"agreed":1,"beyondBend":0,"beyondExact":0,"ok":true}]}')).toBe("a comparison in the report has the wrong shape");
  });
});

describe("inputs where JavaScript rounds a whole number", () => {
  const TOP = 2 ** 53 - 1;
  const sum = (a: Value, b: Value): Value => ({ v: "op", op: "nat.add", args: [a, b], at });
  const lit = (value: number): Value => ({ v: "lit", k: NAT, value, at });
  /** Adds enough to a Nat to pass {@link TOP} for the largest of them alone. */
  const ROOM = TOP - NAT_MAX + 1;
  const raised = reads("raised", [{ name: "n", k: NAT }], NAT, sum(read("n"), lit(ROOM)));
  const raise = (n: number): number => n + ROOM;

  test("are left out of the comparison, and counted", () => {
    const entry = runChecks({ ...base, reading: hostToJson([raised]), laws: [], compare: [{ name: "raised", fn: raised.id, canThrow: false, params: [any(NAT)], original: raise, candidate: raise }] }).compared[0]!;
    expect(entry).toMatchObject({ ok: true, cases: 200, pairs: { covered: 2, of: 3 } });
    expect(entry.beyondExact).toBeGreaterThan(0);
    expect(entry.reading).toBe(200 - entry.beyondExact);
    expect(entry.agreed).toBe(200 - entry.beyondExact);
  });

  test("are left out of a law's run, where the law may be false of them", () => {
    const grows: HostLaw = { name: "grows", doc: [], params: [{ name: "n", k: NAT }], given: [], lhs: sum({ v: "call", fn: raised.id, args: [read("n")], at }, lit(1)), rhs: lit(0), k: NAT, at };
    // `x + 1 > x` is false in JavaScript at 2 ** 53, and true of every number it holds exactly.
    const holds = law((n: Nat) => eq(raise(n) + 1 > raise(n), true));
    const run = (reading: readonly HostFn[]) => runChecks({ ...base, reading: hostToJson(reading), compare: [], laws: [{ name: "grows", params: [any(NAT)], law: holds }] }).laws[0]!;
    const entry = run([raised, lawAsFn(grows)]);
    expect(entry).toMatchObject({ ok: true, cases: 200 });
    expect(entry.beyondExact).toBeGreaterThan(0);
    expect(entry.applied).toBe(200 - entry.beyondExact);
    expect(run([raised])).toMatchObject({ ok: false, args: String(NAT_MAX) });
  });

  test("fail a function when they are all it was given", () => {
    const far = reads("far", [{ name: "n", k: NAT }], NAT, sum(sum(read("n"), lit(TOP)), lit(1)));
    const entry = runChecks({ ...base, reading: hostToJson([far]), laws: [], compare: [{ name: "far", fn: far.id, canThrow: false, params: [any(NAT)], original: (n: number) => n + TOP + 1, candidate: () => 0 }] }).compared[0]!;
    expect(entry).toMatchObject({ ok: false, beyondExact: 200, why: "every one of the 200 generated inputs is past the whole numbers JavaScript holds exactly (2^53 - 1), so nothing was compared" });
  });
});

describe("a function that can throw", () => {
  const MAYBE: K = { k: "maybe", inner: NAT, style: "null" };
  const OUT: K = { k: "ref", name: "NatOutcome" };
  const outcome: Decl = { kind: "union", name: "NatOutcome", bendName: "NatOutcome", tsExpr: "$inPlace X", tagKey: "outcome", cases: [{ tag: "threw", ctor: "NatOutcomeThrew", fields: [] }, { tag: "returned", ctor: "NatOutcomeReturned", fields: [{ ts: "value", bend: "value", type: NAT }] }] };
  const gives = (tag: string, ...fields: [string, Value][]): Stmt => ({ s: "return", value: { v: "make", type: OUT, tag, fields: new Map(fields), at }, at });
  const needed: HostFn = { id: "need", name: "need", doc: [], params: [{ name: "n", k: MAYBE }], ret: OUT, at, body: [{ s: "branch", on: "n", arms: [{ tags: ["none"], body: [gives("threw")] }], otherwise: [gives("returned", ["value", read("n")])], at }] };
  const need = (n: number | null): number => { if (n === null) throw new Error("missing"); return n; };
  const translated = (n: number | null) => (n === null ? { outcome: "threw" } : { outcome: "returned", value: n });
  const input = { ...base, decls: [...base.decls, outcome], laws: [], compare: [] };
  const comparing = (original: (n: number | null) => number, candidate: (n: number | null) => unknown) =>
    runChecks({ ...input, reading: hostToJson([needed]), compare: [{ name: "need", fn: "need", canThrow: true, params: [any(MAYBE)], original, candidate }] }).compared[0]!;

  test("agrees where the original throws and both others say that it threw", () => {
    expect(comparing(need, translated)).toMatchObject({ ok: true, reading: 200, agreed: 200 });
  });

  test("differs where only one of them throws", () => {
    expect(comparing((n) => n ?? 0, translated)).toMatchObject({ ok: false, args: "null" });
    expect(comparing(need, (n) => ({ outcome: "returned", value: n ?? 0 }))).toMatchObject({ ok: false, args: "null" });
  });

  test("makes a law hold where both of its sides throw, and fail where one does", () => {
    const call: Value = { v: "call", fn: "need", args: [read("n")], at };
    const zero: Value = { v: "make", type: OUT, tag: "returned", fields: new Map([["value", { v: "lit", k: NAT, value: 0, at }]]), at };
    const run = (rhs: Value, holds: unknown) =>
      runChecks({ ...input, reading: hostToJson([needed, lawAsFn({ name: "says", doc: [], params: [{ name: "n", k: MAYBE }], given: [], lhs: call, rhs, k: OUT, at })]), laws: [{ name: "says", params: [any(MAYBE)], law: holds }] }).laws[0]!;
    expect(run(call, law((n: number | null) => eq(need(n), need(n))))).toMatchObject({ ok: true, applied: 200 });
    expect(run(zero, law((n: number | null) => eq(need(n), n ?? 0)))).toMatchObject({ ok: false, args: "null", why: "the law threw: missing" });
  });
});

describe("the inputs reach every case of the code they are for", () => {
  const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
  const op = (name: OpName, ...args: Value[]): Value => ({ v: "op", op: name, args, at });
  const lit = (value: number | string, k: K = typeof value === "number" ? NAT : { k: "string" }): Value => ({ v: "lit", k, value, at });
  const BOOL: K = { k: "bool" };
  const TEXT: K = { k: "string" };
  const ORDER: K = { k: "ref", name: "Order" };
  const order: Decl = { kind: "record", name: "Order", bendName: "Order", tsExpr: "App.Order", ctor: "Order", fields: [{ ts: "code", bend: "code", type: TEXT }, { ts: "items", bend: "items", type: { k: "array", item: { k: "ref", name: "Line" } } }] };
  const line: Decl = { kind: "record", name: "Line", bendName: "Line", tsExpr: "App.Line", ctor: "Line", fields: [{ ts: "cents", bend: "cents", type: NAT }] };
  type Order = { code: string; items: { cents: number }[] };

  /** The seeds of {@link SEEDS} for which `candidate`, a wrong translation of what `f` reads and `original` does, passes. */
  const missed = <const A extends unknown[]>(f: HostFn, original: (...args: A) => unknown, candidate: (...args: A) => unknown): readonly number[] =>
    SEEDS.filter((seed) => {
      const check = (translation: (...args: A) => unknown) => runChecks({ decls: [order, line], reading: hostToJson([f]), seed, runs: 200, laws: [], compare: [{ name: f.name, fn: f.id, canThrow: false, params: f.params.map((p) => any(p.k)), original, candidate: translation }] }).compared[0]!;
      expect(check(original)).toMatchObject({ ok: true });
      return check(candidate).ok;
    });

  test("a translation wrong only at a number the function compares with is caught by every seed", () => {
    const free = reads("free", [{ name: "cents", k: NAT }, { name: "member", k: BOOL }], BOOL, op("bool.or", read("member"), op("nat.ge", read("cents"), lit(12_345))));
    expect(missed(free, (cents: number, member: boolean) => member || cents >= 12_345, (cents: number, member: boolean) => member || cents > 12_345)).toEqual([]);
    const over = reads("over", [{ name: "cents", k: NAT }], BOOL, op("nat.gt", read("cents"), lit(12_345)));
    expect(missed(over, (cents: number) => cents > 12_345, (cents: number) => cents > 12_346)).toEqual([]);
  });

  test("so is one wrong at a number inside a list inside a record", () => {
    const large = reads("large", [{ name: "order", k: ORDER }], BOOL, { v: "over", how: "some", list: { v: "field", of: read("order"), field: "items", at }, item: "x", k: { k: "ref", name: "Line" }, body: op("nat.eq", { v: "field", of: read("x"), field: "cents", at }, lit(98_765)), at });
    expect(missed(large, (o: Order) => o.items.some((x) => x.cents === 98_765), () => false)).toEqual([]);
  });

  test("so is one wrong at a string the function is written with, or for a list of a length it is written with", () => {
    const domain = reads("domain", [{ name: "email", k: TEXT }], NAT, { v: "over", how: "count", list: op("string.split", read("email"), lit("@")), k: TEXT, at });
    expect(missed(domain, (email: string) => email.split("@").length, () => 1)).toEqual([]);
    const vip = reads("vip", [{ name: "order", k: ORDER }], BOOL, op("string.eq", { v: "field", of: read("order"), field: "code", at }, lit("VIP-2026")));
    expect(missed(vip, (o: Order) => o.code === "VIP-2026", () => false)).toEqual([]);
    const full = reads("full", [{ name: "order", k: ORDER }], BOOL, op("nat.ge", { v: "over", how: "count", list: { v: "field", of: read("order"), field: "items", at }, k: { k: "ref", name: "Line" }, at }, lit(20)));
    expect(missed(full, (o: Order) => o.items.length >= 20, (o: Order) => o.items.length > 20)).toEqual([]);
  });

  test("so is one wrong only where a list has two equal items, or two parameters are equal", () => {
    const NATS: K = { k: "array", item: NAT };
    const first = reads("first", [{ name: "xs", k: NATS }, { name: "y", k: NAT }], NATS, { v: "over", how: "filter", list: read("xs"), item: "x", k: NAT, body: op("nat.ne", read("x"), read("y")), at });
    const dropsOne = (xs: number[], y: number): number[] => (xs.includes(y) ? xs.toSpliced(xs.indexOf(y), 1) : xs);
    expect(missed(first, (xs: number[], y: number) => xs.filter((x) => x !== y), dropsOne)).toEqual([]);
  });

  test("a law false only at a number its function is written with is refused by every seed", () => {
    const fee = reads("fee", [{ name: "cents", k: NAT }], NAT, { v: "pick", cond: op("nat.lt", read("cents"), lit(50_000)), yes: lit(500), no: lit(0), at });
    const feeOf = (cents: number): number => (cents < 50_000 ? 500 : 0);
    // True on either side of 50,000 and not at it.
    const says: HostLaw = { name: "says", doc: [], params: [{ name: "n", k: NAT }], given: [], lhs: { v: "call", fn: fee.id, args: [read("n")], at }, rhs: lit(0), k: NAT, at };
    const holds = law((n: Nat) => eq(feeOf(n), n <= 50_000 ? 500 : 0));
    for (const seed of SEEDS) expect(runChecks({ decls: [], reading: hostToJson([fee, lawAsFn(says)]), seed, runs: 200, laws: [{ name: "says", params: [any(NAT)], law: holds }], compare: [] }).laws[0]).toMatchObject({ ok: false, args: "50000" });
  });

  test("every pair of two parameters' cases runs where not every combination of all of them can", () => {
    const eight = Array.from({ length: 8 }, (_, i) => `t${i}`);
    const from = tagged("From", eight);
    const to = tagged("To", eight);
    const params = [{ k: "ref", name: "From" }, { k: "ref", name: "To" }, NAT, BOOL] satisfies K[];
    for (const seed of SEEDS) {
      const rows = caseRows(new Map([from, to].map((d) => [d.name, d])), params.map(any), seed, 200, []);
      expect(new Set(rows.map(([a, b]) => JSON.stringify([a, b]))).size).toBe(64);
    }
  });

  test("no row comes twice, and parameters with few values are run on every one", () => {
    const way = { kind: "enum", name: "Way", bendName: "Way", tsExpr: "App.Way", values: [{ value: "up", ctor: "Up" }, { value: "down", ctor: "Down" }] } satisfies Decl;
    const step: Decl = { kind: "union", name: "Step", bendName: "Step", tsExpr: "App.Step", tagKey: "tag", cases: [{ tag: "stay", ctor: "Stay", fields: [] }, { tag: "go", ctor: "Go", fields: [{ ts: "way", bend: "way", type: { k: "ref", name: "Way" } }, { ts: "fast", bend: "fast", type: { k: "maybe", inner: BOOL, style: "undefined" }, optional: true }] }] };
    const known = new Map<string, Decl>([way, step].map((d) => [d.name, d]));
    const rows = (...ks: K[]) => caseRows(known, ks.map(any), 7, 200, []).map((row) => JSON.stringify(row));
    expect(rows({ k: "ref", name: "Step" })).toEqual(['[{"tag":"stay"}]', '[{"tag":"go","way":"up"}]', '[{"tag":"go","way":"up","fast":false}]', '[{"tag":"go","way":"up","fast":true}]', '[{"tag":"go","way":"down"}]', '[{"tag":"go","way":"down","fast":false}]', '[{"tag":"go","way":"down","fast":true}]']);
    expect(rows()).toEqual(["[]"]);
    for (const ks of [[NAT], [NAT, { k: "ref", name: "Step" }], [{ k: "array", item: TEXT }], [ORDER_LIKE]] satisfies K[][]) {
      const made = rows(...ks);
      expect(made).toHaveLength(200);
      expect(new Set(made).size).toBe(200);
    }
  });

  const ORDER_LIKE: K = { k: "map", style: "record", helper: "map_from1", value: NAT };
});
