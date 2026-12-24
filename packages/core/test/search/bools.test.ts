// Laws with nothing left to prove but `&&`, `||` and `!` over calls Bend can't compute: a helper law over Bools, proven by every case.
import { expect, test } from "bun:test";
import { printExpr } from "../../src/bend-term.ts";
import type { Value } from "../../src/index.ts";
import { BOOL, flip, gate, law, NAT, of, op, PROVEN, search, STRING, T, v } from "./fixtures.ts";

const texts = { x: STRING, y: STRING, z: STRING };
/** Three calls Bend can't compute, with no parameter a proof could split. */
const [a, b, c] = [op("string.eq", v("x"), v("y")), op("string.eq", v("y"), v("z")), op("string.eq", v("x"), v("z"))];
const or = (l: Value, r: Value): Value => op("bool.or", l, r);
const and = (l: Value, r: Value): Value => op("bool.and", l, r);

test.concurrent.each([
  { name: "`||` swapped", l: law("or_swaps", texts, or(a, b), or(b, a), [], BOOL), lhs: "Bool.or(p, q)", rhs: "Bool.or(q, p)", variables: 2 },
  { name: "`||` over `&&`", l: law("or_spreads", texts, or(and(a, b), c), and(or(a, c), or(b, c)), [], BOOL), lhs: "Bool.or(Bool.and(p, q), r)", rhs: "Bool.and(Bool.or(p, r), Bool.or(q, r))", variables: 3 },
  { name: "a call alone on the left, and one on the right the left lacks", l: law("or_absorbs", texts, a, or(a, and(a, b)), [], BOOL), lhs: "p", rhs: "Bool.or(p, Bool.and(p, q))", variables: 2 },
])("$name: found with a helper law over Bools, proven by a split on each", async ({ l, lhs, rhs, variables }) => {
  const { found, open } = await search([l]);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.map((f) => [f.law.name, f.helps?.name])).toEqual([[`${l.name}.helper1`, l.name], [l.name, undefined]]);
  const [helper, proof] = found;
  const names = ["p", "q", "r"].slice(0, variables);
  expect(helper!.law.params).toEqual(names.map((name) => ({ name, type: "Bool" })));
  expect([helper!.law.lhs, helper!.law.rhs].map(printExpr)).toEqual([lhs, rhs]);
  expect(helper!.how).toEqual({ method: "cases", on: names, uses: [] });
  expect(proof!.how).toEqual({ method: "computation", on: [], uses: [`L.${l.name}.helper1`] });
  expect(await gate([l], found)).toBe(PROVEN);
}, T);

test.concurrent("the place that differs may be inside a call", async () => {
  const l = law("flips_the_same", { n: NAT, ...texts }, of(flip, v("n"), or(a, b)), of(flip, v("n"), or(b, a)), [], BOOL);
  const { found, open } = await search([l]);
  expect(open.map((o) => o.output)).toEqual([]);
  expect(found.at(-1)!.law).toEqual(l);
  expect(printExpr(found[0]!.law.lhs)).toBe("Bool.or(p, q)");
  expect(await gate([l], found)).toBe(PROVEN);
}, T);

test.concurrent.each([
  { name: "different calls on the two sides", l: law("or_of_others", texts, or(a, b), or(a, c), [], BOOL) },
  { name: "the same calls, put together so they differ", l: law("or_is_and", texts, or(a, b), and(a, b), [], BOOL) },
])("$name: left open, with no helper law stated", async ({ l }) => {
  const { found, refuted, open, attempts } = await search([l]);
  expect(found).toEqual([]);
  expect(refuted).toEqual([]);
  expect(open.map((o) => o.law)).toEqual([l]);
  // `{==}` alone: there is nothing to split, and a helper law would be an attempt too.
  expect(attempts).toBe(1);
}, T);
