// Laws about loops: the helper laws the search states for a goal stuck in one, and when it needs none.
import { describe, expect, test } from "bun:test";
import { printExpr } from "../../src/bend-term.ts";
import { findProofs, type BendLaw, type Value } from "../../src/index.ts";
import { addEach, amountIsKept, at, BOOL, computed, COUNT, count, countFrom, decls, EVENT, EVENTS, fill, firstPayWins, gate, jobCount, JOBS, listLemmas, law, lawWithDefs, LIMIT, lit, lowered, madeUp, mismatch, NAT, natLemmas, NATS, NO_EARLIER, none, of, onlyPays, op, OPEN_TURNS, ownOf, PROVEN, reach, refundedIsFinal, rowCount, ROWS, search, some, stepsWith, T, tally, v } from "./fixtures.ts";

test.concurrent("a goal stuck in a loop's body gives helper laws about the loop, from the values beside it, at most three before its last round", async () => {
  const types = {
    "P.f.for_e": "@events:List<&2, T.PaymentEvent> -> @seen:T.PaymentState -> @n:Nat -> T.PaymentState",
    "P.f.if_e": "@if_e:Bool -> @seen:T.PaymentState -> @n:Nat -> @next:(@_:T.PaymentState -> Nat -> T.PaymentState) -> T.PaymentState",
  };
  const inBody = (seen: string): string => `P.f.if_e(Nat.is_gt(n, 5n), ${seen}, 0n, P.f.for_e(events))`;
  const goal = `P.pair(${["n", "T.Paid{n}", "T.Failed{}", "T.Pending{}", "T.Refunded{0n}"].map(inBody).join(", ")})`;
  const helpers = new Map<string, BendLaw>();
  const checker = madeUp((l) => {
    if (l.name !== "stuck") helpers.set(printExpr(l.lhs), l);
    return mismatch(goal, "T.Failed{}", { n: "Nat", events: "List<&2, T.PaymentEvent>" });
  }, types);
  const { found, open } = await findProofs({ laws: [{ ...firstPayWins, name: "stuck" }], decls, lemmas: [], earlier: NO_EARLIER, limit: 1, checker, roles: new Map([["P.f.for_e", "for"], ["P.f.if_e", "if"]]) });
  expect(found).toEqual([]);
  expect(open.map((o) => o.law.name)).toEqual(["stuck"]);
  expect([...helpers.keys()].slice(0, 3)).toEqual(["P.f.for_e(events, T.Paid{n}, n2)", "P.f.for_e(events, T.Failed{}, n)", "P.f.for_e(events, T.Pending{}, n)"]);
  expect(helpers.get("P.f.for_e(events, T.Paid{n}, n2)")).toEqual({
    doc: [], name: "stuck.helper1", given: [], type: "T.PaymentState", lhs: { t: "call", fn: "P.f.for_e", args: [{ t: "var", name: "events" }, { t: "lit", text: "T.Paid{n}" }, { t: "var", name: "n2" }] }, rhs: { t: "lit", text: "T.Paid{n}" },
    params: [{ name: "events", type: "List<&2, T.PaymentEvent>" }, { name: "n2", type: "Nat" }, { name: "n", type: "Nat" }],
  });
});

test.concurrent("a loop that names each item's position gives helper laws for every position, never for the one it is stuck at", async () => {
  const stated = new Set<string>();
  const checker = madeUp((l) => {
    if (l.name !== "stuck") stated.add(printExpr(l.lhs));
    return mismatch("P.f.forIndex_e(events, 1n, 7n, 3n)", "7n", { events: "List<&2, T.PaymentEvent>" });
  }, { "P.f.forIndex_e": "@events:List<&2, T.PaymentEvent> -> @i:Nat -> @last:Nat -> @step:Nat -> Nat" });
  await findProofs({ laws: [{ ...firstPayWins, name: "stuck" }], decls, lemmas: [], earlier: NO_EARLIER, limit: 1, checker, roles: new Map([["P.f.forIndex_e", "forIndex"]]) });
  // The last is of the last round: the goal for any start.
  expect([...stated].slice(0, 4)).toEqual(["P.f.forIndex_e(events, i, 7n, step)", "P.f.forIndex_e(events, i, last, 3n)", "P.f.forIndex_e(events, i, 7n, 3n)", "P.f.forIndex_e(events, i, last, step)"]);
  // Position 1 is a constant there too, and no law keeps it.
  for (const lhs of stated) expect(lhs).toStartWith("P.f.forIndex_e(events, i, ");
});

describe("about real loops", () => {
  test.concurrent("the lowered loops have the shapes these laws are about", () => {
    const loops = lowered.defs.map((d) => d.name).filter((name) => /\.(?:for|body)_/.test(name));
    expect(loops).toEqual(["replay.for_e", "countFrom.body_e", "countFrom.for_e", "onlyPays.body_e", "onlyPays.for_e", "addEach.for_e", "reach.body_x", "reach.for_x", "tally.body_row", "tally.for_row", "fill.for_job"]);
  });

  test.concurrent("a loop that only steps: found by induction on its list, with no helper law", async () => {
    const { found, open, attempts } = await search([refundedIsFinal]);
    expect(open).toEqual([]);
    expect(found.map((f) => f.helps)).toEqual([undefined]);
    expect(found[0]!.how).toEqual({ method: "induction", on: ["events"], uses: [] });
    expect(found.map((f) => f.body)).toEqual([["  match events:", "    case Nil{}: {==}", "    case Con{events_head, events_tail}: L.refunded_is_final(events_tail, n)"]]);
    // `{==}`, the goals of a split on `n`, those of one on the list, the law on the rest, and the whole proof.
    expect(attempts).toBe(5);
  }, T);

  test.concurrent("a law that needs to know the loop keeps a payment's state is found with that as a helper law", async () => {
    const { found, open } = await search([amountIsKept]);
    expect(open).toEqual([]);
    expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([["amount_is_kept.helper1", "amount_is_kept"], ["amount_is_kept", undefined]]);
    expect(found[0]!.law.params).toEqual([{ name: "events", type: "List<&2, T.PaymentEvent>" }, { name: "n", type: "Nat" }]);
    expect(printExpr(found[0]!.law.lhs)).toBe("P.replay.for_e(events, T.Refunded{n})");
    expect(await gate([amountIsKept], found)).toBe(PROVEN);
  }, T);

  test.concurrent("a law that fixes a value the loop only reads needs no helper law: with no index, the law on the rest of the list is the goal", async () => {
    const zero = lit(NAT, 0);
    const addsNothing = law("adds_nothing", { events: EVENTS }, of(addEach, v("events"), zero), zero, [], NAT);
    const { found, open } = await search([addsNothing], undefined, undefined, natLemmas);
    expect(open).toEqual([]);
    expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([["adds_nothing", undefined]]);
    expect(found[0]!.how).toEqual({ method: "induction", on: ["events"], uses: [] });
    expect(await gate([addsNothing], found)).toBe(PROVEN);
  }, T);

  describe("with a computed `if` in its body", () => {
    const noneOfNothing = law("none_of_nothing", {}, of(count, { v: "list", k: EVENT, items: [], at }), none, [], COUNT);
    // An empty list has only matching items too, and gives none: `onlyPays` is false for it.
    const paysGiveSome = law("pays_give_some", { events: EVENTS }, of(count, v("events")), some, [of(onlyPays, v("events"))], COUNT);
    const someStays = law("some_stays", { events: EVENTS }, of(countFrom, v("events"), some), some, [], COUNT);

    test.concurrent("an empty list gives none, by computation", async () => {
      expect(await search([noneOfNothing])).toEqual({ found: [{ law: noneOfNothing, body: ["  {==}"], how: computed }], reused: 0, refuted: [], open: [], attempts: 1, printed: [] });
    }, T);

    test.concurrent("only matching items never give none: found with a helper law, what the loop does once it has seen one", async () => {
      const { found, open } = await search([paysGiveSome], 40);
      expect(open).toEqual([]);
      expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([["pays_give_some.helper1", "pays_give_some"], ["pays_give_some", undefined]]);
      expect(printExpr(found[0]!.law.lhs)).toBe("P.countFrom.for_e(events, T.CountSome{})");
      expect(printExpr(found[0]!.law.rhs)).toBe("T.CountSome{}");
      expect(stepsWith(found[1]!.body, "L.pays_give_some.helper1")).toBe(1);
      expect(found[1]!.how.uses).toEqual(["L.pays_give_some.helper1"]);
      expect(await gate([paysGiveSome], found)).toBe(PROVEN);
    }, T);

    test.concurrent("a false law about the loop stays open, inside the limit of its own turns and its helper laws'", async () => {
      const paysGiveNone = law("pays_give_none", { events: EVENTS }, of(count, v("events")), none, [of(onlyPays, v("events"))], COUNT);
      const { found, refuted, open, attempts } = await search([paysGiveNone], 40);
      expect(ownOf(found)).toEqual([]);
      expect(refuted).toEqual([]);
      expect(open.map((o) => o.law)).toEqual([paysGiveNone]);
      // A turn for the law and each of its helper laws, and one more for the law after each helper law that is found.
      expect(attempts).toBeLessThanOrEqual(40 * (2 * OPEN_TURNS - 1));
    }, T);

    test.concurrent("no helper law is stated when one of the developer's laws says it", async () => {
      const laws = [paysGiveSome, noneOfNothing, someStays];
      const { found, open } = await search(laws, 40);
      expect(open).toEqual([]);
      expect(found.map((f) => f.law.name)).toEqual(["none_of_nothing", "some_stays", "pays_give_some"]);
      expect(stepsWith(found[2]!.body, "L.some_stays")).toBe(1);
      expect(await gate(laws, found)).toBe(PROVEN);
    }, T);
  });
});

test.concurrent("a loop with a `break` that only raises a number gives at least the first: the helper law about the `break` is told what the law says of the rest from any number", async () => {
  const l = law("reach_is_no_less", { xs: NATS, start: NAT }, op("nat.ge", of(reach, v("xs"), v("start")), v("start")), lit(BOOL, true), [], BOOL);
  const { found, open } = await search([l], LIMIT, undefined, natLemmas);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => [f.law.name, f.how.method])).toEqual([[`${l.name}.helper1`, "cases"], [l.name, "induction"]]);
  expect(found[0]!.law.params.at(-1)?.type).toBe("@+start2:Nat -> {Cmp.is_ge(Nat.cmp(P.reach.for_x(xs_tail, start2), start2)) == True{} : Bool}");
  for (const lemma of ["le_trans", "le_max_left"]) expect(found[0]!.how.uses).toContain(`N.Nat.lemma.${lemma}`);
  expect(await gate([l], found)).toBe(PROVEN);
}, T);

test.concurrent("a law that reads none of the counters a loop carries is stated for every value of both", async () => {
  const { l, module } = lawWithDefs("tally_starts_at_the_length", { rows: ROWS }, { v: "field", of: of(tally, v("rows")), field: "start", at }, rowCount(v("rows")), [], NAT);
  const { found, open } = await search([l], 40, module, natLemmas);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => [f.law.name, f.how.method])).toEqual([[`${l.name}.helper1`, "induction"], [l.name, "computation"]]);
  expect(found[0]!.law.params.map((p) => p.type)).toEqual(["List<&2, T.Flags>", "Nat", "Nat", "List<&2, T.Flags>"]);
  expect(await gate([l], found, module)).toBe(PROVEN);
}, T);

describe("about a loop that carries a record", () => {
  const filled = (field: string): Value => ({ v: "field", of: of(fill, v("jobs")), field, at });
  const isAny = (field: string): Value => op("nat.gt", jobCount(filled(field)), lit(NAT, 0));
  const searchFill = ({ l, module }: ReturnType<typeof lawWithDefs>) => search([l], 40, module, [...natLemmas, ...listLemmas]);

  test.concurrent.each([
    // What the next round changes is any value; the field it leaves alone stays empty.
    { name: "a field it never fills stays empty", ...lawWithDefs("filling_runs_none", { jobs: JOBS }, isAny("running"), lit(BOOL, false), [], BOOL) },
    // A loop from any record adds as many as there are jobs to what that has.
    { name: "a field it adds each item to is as long as the list", ...lawWithDefs("filling_queues_each", { jobs: JOBS }, jobCount(filled("waiting")), jobCount(v("jobs")), [], NAT) },
  ])("$name: found with a helper law about the loop from any record", async (one) => {
    const { found, open } = await searchFill(one);
    expect(open.map((x) => x.output)).toEqual([]);
    expect(found.at(-1)?.law).toEqual(one.l);
    expect(found.length).toBeGreaterThan(1);
    expect(await gate([one.l], found, one.module)).toBe(PROVEN);
  }, T);

  test.concurrent.each([
    { name: "says a field it fills stays empty", ...lawWithDefs("filling_queues_none", { jobs: JOBS }, isAny("waiting"), lit(BOOL, false), [], BOOL) },
    { name: "counts none of what it adds", ...lawWithDefs("filling_counts_none", { jobs: JOBS }, jobCount(filled("waiting")), lit(NAT, 0), [], NAT) },
  ])("a law true of no items and false of any other, which $name, isn't found", async (one) => {
    const { found, open, refuted } = await searchFill(one);
    expect(ownOf(found)).toEqual([]);
    expect([...open, ...refuted].map((x) => x.law)).toEqual([one.l]);
  }, T);
});
