// Laws about counted loops: what computes, and the helper law about a loop, proven by induction on the rounds left.
import { describe, expect, test } from "bun:test";
import { printExpr } from "../../src/bend-term.ts";
import { BOOL, computed, flip, gate, latch, law, lit, lowered, NAT, natLemmas, of, PROVEN, repeat, search, T, v } from "./fixtures.ts";

describe("about counted loops", () => {
  const zero = lit(NAT, 0);
  const yes = lit(BOOL, true);

  test.concurrent("the lowered loops have the shapes these laws are about", () => {
    const loops = lowered.defs.filter((d) => d.name.includes(".times_"));
    expect(loops.map((d) => [d.name, d.params.map((p) => p.name)])).toEqual([
      ["repeat.times_i", ["left", "i", "x", "out"]],
      ["flip.times_i", ["left", "i", "up"]],
      ["latch.times_i", ["left", "i", "up"]],
    ]);
  });

  test.concurrent("no rounds give what the loop starts from, by computation", async () => {
    const laws = [
      law("repeat_no_times", { x: NAT }, of(repeat, zero, v("x")), zero, [], NAT),
      law("flip_no_times", { start: BOOL }, of(flip, zero, v("start")), v("start"), [], BOOL),
    ];
    const { found, open, attempts } = await search(laws);
    expect(open).toEqual([]);
    expect(found).toEqual(laws.map((l) => ({ law: l, body: ["  {==}"], how: computed })));
    expect(attempts).toBe(2);
    expect(await gate(laws, found)).toBe(PROVEN);
  }, T);

  test.concurrent("a law about any number of rounds is found with a helper law, whose proof goes on with the next index", async () => {
    const staysUp = law("stays_up", { n: NAT }, of(latch, v("n"), yes), yes, [], BOOL);
    const { found, open } = await search([staysUp], undefined, undefined, natLemmas);
    expect(open).toEqual([]);
    expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([["stays_up.helper1", "stays_up"], ["stays_up", undefined]]);
    const [helper, own] = found;
    expect(helper!.law.params).toEqual([{ name: "left", type: "Nat" }, { name: "i", type: "Nat" }]);
    expect(printExpr(helper!.law.lhs)).toBe("P.latch.times_i(left, i, True{})");
    expect(helper!.how).toEqual({ method: "induction", on: ["left"], uses: [] });
    expect(helper!.body.at(-1)).toContain("L.stays_up.helper1(left_pred, 1n+i)");
    expect(own!.how.uses).toEqual(["L.stays_up.helper1"]);
    expect(await gate([staysUp], found)).toBe(PROVEN);
  }, T);

  test.concurrent("a law that fixes a value the loop only reads is found with a helper law that keeps it and what the loop starts from", async () => {
    const addsNothing = law("adds_nothing", { n: NAT }, of(repeat, v("n"), zero), zero, [], NAT);
    const { found, open } = await search([addsNothing], undefined, undefined, natLemmas);
    expect(open).toEqual([]);
    expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([["adds_nothing.helper1", "adds_nothing"], ["adds_nothing", undefined]]);
    const [helper, own] = found;
    expect(helper!.law.params).toEqual([{ name: "left", type: "Nat" }, { name: "i", type: "Nat" }]);
    expect(printExpr(helper!.law.lhs)).toBe("P.repeat.times_i(left, i, 0n, 0n)");
    expect(helper!.how).toEqual({ method: "induction", on: ["left"], uses: [] });
    expect(own!.how.uses).toEqual(["L.adds_nothing.helper1"]);
    expect(await gate([addsNothing], found)).toBe(PROVEN);
  }, T);
});
